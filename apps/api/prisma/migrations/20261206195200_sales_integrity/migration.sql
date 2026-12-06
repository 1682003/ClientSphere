CREATE UNIQUE INDEX IF NOT EXISTS "Pipeline_one_default_per_organization"
ON "Pipeline" ("organizationId")
WHERE "isDefault" = TRUE;

ALTER TABLE "PipelineStage"
ADD CONSTRAINT "PipelineStage_probability_range"
CHECK ("probability" >= 0 AND "probability" <= 100);

ALTER TABLE "PipelineStage"
ADD CONSTRAINT "PipelineStage_position_nonnegative"
CHECK ("position" >= 0);

CREATE OR REPLACE FUNCTION enforce_opportunity_integrity()
RETURNS TRIGGER AS $$
DECLARE
  pipeline_org UUID;
  stage_pipeline UUID;
  owner_org UUID;
BEGIN
  SELECT "organizationId" INTO pipeline_org
  FROM "Pipeline" WHERE "id" = NEW."pipelineId";

  IF pipeline_org IS NULL OR pipeline_org <> NEW."organizationId" THEN
    RAISE EXCEPTION 'Opportunity pipeline must belong to its organization'
      USING ERRCODE = '23514',
      CONSTRAINT = 'opportunity_pipeline_same_organization';
  END IF;

  SELECT "pipelineId" INTO stage_pipeline
  FROM "PipelineStage" WHERE "id" = NEW."stageId";

  IF stage_pipeline IS NULL OR stage_pipeline <> NEW."pipelineId" THEN
    RAISE EXCEPTION 'Opportunity stage must belong to its selected pipeline'
      USING ERRCODE = '23514',
      CONSTRAINT = 'opportunity_stage_matches_pipeline';
  END IF;

  IF NEW."ownerId" IS NOT NULL THEN
    SELECT "organizationId" INTO owner_org
    FROM "User" WHERE "id" = NEW."ownerId" AND "isActive" = TRUE;

    IF owner_org IS NULL OR owner_org <> NEW."organizationId" THEN
      RAISE EXCEPTION 'Opportunity owner must be active in its organization'
        USING ERRCODE = '23514',
        CONSTRAINT = 'opportunity_owner_same_organization';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS opportunity_integrity_trigger ON "Opportunity";

CREATE TRIGGER opportunity_integrity_trigger
BEFORE INSERT OR UPDATE OF "organizationId", "pipelineId", "stageId", "ownerId"
ON "Opportunity"
FOR EACH ROW EXECUTE FUNCTION enforce_opportunity_integrity();

CREATE OR REPLACE FUNCTION enforce_opportunity_team_integrity()
RETURNS TRIGGER AS $$
DECLARE
  opportunity_org UUID;
  user_org UUID;
  user_active BOOLEAN;
BEGIN
  SELECT "organizationId" INTO opportunity_org
  FROM "Opportunity" WHERE "id" = NEW."opportunityId";

  SELECT "organizationId", "isActive"
  INTO user_org, user_active
  FROM "User" WHERE "id" = NEW."userId";

  IF opportunity_org IS NULL OR user_org IS NULL
     OR opportunity_org <> user_org OR user_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Opportunity team member must be active in the same organization'
      USING ERRCODE = '23514',
      CONSTRAINT = 'opportunity_team_same_organization';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS opportunity_team_integrity_trigger ON "OpportunityTeamMember";

CREATE TRIGGER opportunity_team_integrity_trigger
BEFORE INSERT OR UPDATE OF "opportunityId", "userId"
ON "OpportunityTeamMember"
FOR EACH ROW EXECUTE FUNCTION enforce_opportunity_team_integrity();

CREATE OR REPLACE FUNCTION prevent_pipeline_org_mismatch()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."organizationId" <> OLD."organizationId"
     AND EXISTS (
       SELECT 1 FROM "Opportunity"
       WHERE "pipelineId" = OLD."id"
     ) THEN
    RAISE EXCEPTION 'Cannot move pipeline with opportunities to another organization'
      USING ERRCODE = '23514',
      CONSTRAINT = 'pipeline_organization_immutable_with_opportunities';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pipeline_org_integrity_trigger ON "Pipeline";

CREATE TRIGGER pipeline_org_integrity_trigger
BEFORE UPDATE OF "organizationId"
ON "Pipeline"
FOR EACH ROW EXECUTE FUNCTION prevent_pipeline_org_mismatch();

CREATE OR REPLACE FUNCTION prevent_stage_pipeline_mismatch()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."pipelineId" <> OLD."pipelineId"
     AND EXISTS (
       SELECT 1 FROM "Opportunity"
       WHERE "stageId" = OLD."id"
     ) THEN
    RAISE EXCEPTION 'Cannot move a stage with existing opportunities'
      USING ERRCODE = '23514',
      CONSTRAINT = 'stage_pipeline_immutable_with_opportunities';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS stage_pipeline_integrity_trigger ON "PipelineStage";

CREATE TRIGGER stage_pipeline_integrity_trigger
BEFORE UPDATE OF "pipelineId"
ON "PipelineStage"
FOR EACH ROW EXECUTE FUNCTION prevent_stage_pipeline_mismatch();

CREATE INDEX IF NOT EXISTS "Opportunity_org_pipeline_stage_updated"
ON "Opportunity" ("organizationId", "pipelineId", "stageId", "updatedAt");

CREATE INDEX IF NOT EXISTS "OpportunityTeamMember_user_opportunity"
ON "OpportunityTeamMember" ("userId", "opportunityId");