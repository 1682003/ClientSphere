CREATE OR REPLACE FUNCTION enforce_team_member_integrity()
RETURNS TRIGGER AS $$
DECLARE
  team_org UUID;
  user_org UUID;
  user_active BOOLEAN;
BEGIN
  SELECT "organizationId"
  INTO team_org
  FROM "Team"
  WHERE "id" = NEW."teamId";

  SELECT "organizationId", "isActive"
  INTO user_org, user_active
  FROM "User"
  WHERE "id" = NEW."userId";

  IF team_org IS NULL OR user_org IS NULL THEN
    RAISE EXCEPTION 'Team or user does not exist'
      USING ERRCODE = '23503';
  END IF;

  IF team_org <> user_org THEN
    RAISE EXCEPTION 'Team and user must belong to the same organization'
      USING ERRCODE = '23514',
      CONSTRAINT = 'team_member_organization_mismatch';
  END IF;

  IF user_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Inactive users cannot be assigned to teams'
      USING ERRCODE = '23514',
      CONSTRAINT = 'team_member_user_inactive';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS team_member_integrity_trigger ON "TeamMember";

CREATE TRIGGER team_member_integrity_trigger
BEFORE INSERT OR UPDATE OF "teamId", "userId"
ON "TeamMember"
FOR EACH ROW
EXECUTE FUNCTION enforce_team_member_integrity();


CREATE OR REPLACE FUNCTION prevent_invalid_team_member_user_update()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW."organizationId" <> OLD."organizationId"
      OR NEW."isActive" = FALSE)
     AND EXISTS (
       SELECT 1
       FROM "TeamMember" tm
       JOIN "Team" t ON t."id" = tm."teamId"
       WHERE tm."userId" = NEW."id"
         AND (
           t."organizationId" <> NEW."organizationId"
           OR NEW."isActive" = FALSE
         )
     )
  THEN
    RAISE EXCEPTION 'Cannot move or deactivate a user with existing team memberships'
      USING ERRCODE = '23514',
      CONSTRAINT = 'user_team_membership_integrity';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_invalid_team_member_user_update_trigger ON "User";

CREATE TRIGGER prevent_invalid_team_member_user_update_trigger
BEFORE UPDATE OF "organizationId", "isActive"
ON "User"
FOR EACH ROW
EXECUTE FUNCTION prevent_invalid_team_member_user_update();


CREATE OR REPLACE FUNCTION prevent_invalid_team_org_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."organizationId" <> OLD."organizationId"
     AND EXISTS (
       SELECT 1
       FROM "TeamMember" tm
       JOIN "User" u ON u."id" = tm."userId"
       WHERE tm."teamId" = OLD."id"
         AND u."organizationId" <> NEW."organizationId"
     )
  THEN
    RAISE EXCEPTION 'Cannot move a team with members to another organization'
      USING ERRCODE = '23514',
      CONSTRAINT = 'team_member_organization_integrity';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_invalid_team_org_update_trigger ON "Team";

CREATE TRIGGER prevent_invalid_team_org_update_trigger
BEFORE UPDATE OF "organizationId"
ON "Team"
FOR EACH ROW
EXECUTE FUNCTION prevent_invalid_team_org_update();
