-- A contact can have at most one primary company.
CREATE UNIQUE INDEX "ContactCompany_one_primary_per_contact"
ON "ContactCompany" ("contactId")
WHERE "isPrimary" = TRUE;

-- Enforce that a contact and its linked company belong
-- to the same organization.
CREATE OR REPLACE FUNCTION enforce_contact_company_org()
RETURNS TRIGGER AS $$
DECLARE
    contact_org UUID;
    company_org UUID;
BEGIN
    SELECT "organizationId"
    INTO contact_org
    FROM "Contact"
    WHERE "id" = NEW."contactId";

    SELECT "organizationId"
    INTO company_org
    FROM "Company"
    WHERE "id" = NEW."companyId";

    IF contact_org IS NULL OR company_org IS NULL THEN
        RAISE EXCEPTION 'Contact or company does not exist'
        USING ERRCODE = '23503';
    END IF;

    IF contact_org <> company_org THEN
        RAISE EXCEPTION 'Contact and company must belong to the same organization'
        USING ERRCODE = '23514',
        CONSTRAINT = 'contact_company_same_organization';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ContactCompany_enforce_org"
BEFORE INSERT OR UPDATE OF "contactId", "companyId"
ON "ContactCompany"
FOR EACH ROW
EXECUTE FUNCTION enforce_contact_company_org();

-- Prevent changing a contact's organization if its linked
-- companies would become cross-organization relationships.
CREATE OR REPLACE FUNCTION prevent_contact_org_mismatch()
RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "ContactCompany" cc
        JOIN "Company" co ON co."id" = cc."companyId"
        WHERE cc."contactId" = NEW."id"
          AND co."organizationId" <> NEW."organizationId"
    ) THEN
        RAISE EXCEPTION 'Cannot change contact organization while linked companies belong to another organization'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Contact_prevent_org_mismatch"
BEFORE UPDATE OF "organizationId"
ON "Contact"
FOR EACH ROW
EXECUTE FUNCTION prevent_contact_org_mismatch();

-- Prevent changing a company's organization if its linked
-- contacts would become cross-organization relationships.
CREATE OR REPLACE FUNCTION prevent_company_org_mismatch()
RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "ContactCompany" cc
        JOIN "Contact" c ON c."id" = cc."contactId"
        WHERE cc."companyId" = NEW."id"
          AND c."organizationId" <> NEW."organizationId"
    ) THEN
        RAISE EXCEPTION 'Cannot change company organization while linked contacts belong to another organization'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Company_prevent_org_mismatch"
BEFORE UPDATE OF "organizationId"
ON "Company"
FOR EACH ROW
EXECUTE FUNCTION prevent_company_org_mismatch();
