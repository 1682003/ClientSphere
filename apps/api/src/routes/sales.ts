import { Router, type Request, type Response } from "express";
import {
  Prisma,
  OpportunityStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { dispatchWorkflowTrigger } from "../lib/workflow-trigger";
import { dispatchWebhookEvent } from "../lib/webhook-dispatch";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

type AuthContext = {
  userId: string;
  organizationId: string;
  role: string;
};

function auth(res: Response): AuthContext {
  return res.locals.auth as AuthContext;
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

const uuid = z.string().uuid();

const writeRoles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
] as const;

const readRoles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
  "SUPPORT_USER",
] as const;

const pipelineSchema = z.object({
  name: z.string().trim().min(2).max(120),
  isDefault: z.boolean().optional(),
});

const stageSchema = z.object({
  name: z.string().trim().min(1).max(100),
  position: z.number().int().min(0),
  probability: z.number().int().min(0).max(100).default(0),
  isClosed: z.boolean().default(false),
});

const opportunitySchema = z.object({
  name: z.string().trim().min(2).max(200),
  pipelineId: uuid,
  stageId: uuid,
  amount: z.number().min(0).max(999999999999),
  currency: z.string().trim().length(3).default("INR"),
  ownerId: uuid.nullable().optional(),
  expectedClose: z.string().datetime().nullable().optional(),
  status: z.enum(["OPEN", "WON", "LOST"]).optional(),
  teamMembers: z.array(z.object({
    userId: uuid,
    role: z.string().trim().min(2).max(50).default("CONTRIBUTOR"),
  })).max(50).optional(),
});

const updateOpportunitySchema = opportunitySchema.partial();

function opportunityVisibility(a: AuthContext): Prisma.OpportunityWhereInput {
  if (a.role !== "SALES_REP") return {};

  return {
    OR: [
      { ownerId: a.userId },
      { teamMembers: { some: { userId: a.userId } } },
    ],
  };
}

async function validOwner(ownerId: string | null | undefined, a: AuthContext) {
  if (!ownerId) return true;

  const user = await prisma.user.findFirst({
    where: {
      id: ownerId,
      organizationId: a.organizationId,
      isActive: true,
    },
    select: { id: true },
  });

  return Boolean(user);
}

async function validTeamMembers(
  members: { userId: string; role: string }[],
  a: AuthContext,
) {
  if (!members.length) return true;

  const ids = [...new Set(members.map((m) => m.userId))];

  if (ids.length !== members.length) return false;

  const count = await prisma.user.count({
    where: {
      id: { in: ids },
      organizationId: a.organizationId,
      isActive: true,
    },
  });

  return count === ids.length;
}

async function writeAudit(
  tx: Prisma.TransactionClient,
  a: AuthContext,
  action: "CREATE" | "UPDATE" | "DELETE" | "ASSIGN",
  entityType: string,
  entityId: string,
  changes: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: {
      organizationId: a.organizationId,
      userId: a.userId,
      action,
      entityType,
      entityId,
      changes,
    },
  });
}

// ==========================================
// PIPELINES
// ==========================================

// Create pipeline with default stages.
router.post(
  "/pipelines",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const parsed = pipelineSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid pipeline.");
    }

    const duplicate = await prisma.pipeline.findFirst({
      where: {
        organizationId: a.organizationId,
        name: { equals: parsed.data.name, mode: "insensitive" },
      },
    });

    if (duplicate) return fail(res, 409, "DUPLICATE_PIPELINE", "A pipeline with this name already exists.");

    const pipeline = await prisma.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.pipeline.updateMany({
          where: { organizationId: a.organizationId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const created = await tx.pipeline.create({
        data: {
          organizationId: a.organizationId,
          name: parsed.data.name,
          isDefault: parsed.data.isDefault ?? false,
          stages: {
            create: [
              { name: "Qualification", position: 0, probability: 10 },
              { name: "Needs Analysis", position: 1, probability: 25 },
              { name: "Proposal", position: 2, probability: 50 },
              { name: "Negotiation", position: 3, probability: 75 },
              { name: "Closed Won", position: 4, probability: 100, isClosed: true },
            ],
          },
        },
        include: { stages: { orderBy: { position: "asc" } } },
      });

      await writeAudit(tx, a, "CREATE", "Pipeline", created.id, {
        name: created.name,
        isDefault: created.isDefault,
      });

      return created;
    });

    return res.status(201).json({ message: "Pipeline created.", pipeline });
  },
);

// List pipelines.
router.get(
  "/pipelines",
  requireAuth,
  requireRoles(...readRoles),
  async (_req: Request, res: Response) => {
    const a = auth(res);

    const pipelines = await prisma.pipeline.findMany({
      where: { organizationId: a.organizationId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      include: {
        stages: {
          orderBy: { position: "asc" },
          include: { _count: { select: { opportunities: true } } },
        },
        _count: { select: { opportunities: true } },
      },
    });

    return res.json({ pipelines });
  },
);

// Get pipeline details.
router.get(
  "/pipelines/:pipelineId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.pipelineId);

    if (!uuid.safeParse(id).success) return fail(res, 400, "INVALID_ID", "Invalid pipeline ID.");

    const pipeline = await prisma.pipeline.findFirst({
      where: { id, organizationId: a.organizationId },
      include: {
        stages: {
          orderBy: { position: "asc" },
          include: { _count: { select: { opportunities: true } } },
        },
      },
    });

    if (!pipeline) return fail(res, 404, "NOT_FOUND", "Pipeline not found.");

    return res.json({ pipeline });
  },
);

// Update pipeline.
router.patch(
  "/pipelines/:pipelineId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.pipelineId);
    const parsed = pipelineSchema.partial().safeParse(req.body);

    if (!uuid.safeParse(id).success) return fail(res, 400, "INVALID_ID", "Invalid pipeline ID.");

    if (!parsed.success || !Object.keys(parsed.data ?? {}).length) {
      return fail(res, 400, "VALIDATION_ERROR", "Provide valid pipeline fields.");
    }

    const existing = await prisma.pipeline.findFirst({
      where: { id, organizationId: a.organizationId },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Pipeline not found.");

    if (parsed.data.name) {
      const duplicate = await prisma.pipeline.findFirst({
        where: {
          organizationId: a.organizationId,
          name: { equals: parsed.data.name, mode: "insensitive" },
          id: { not: id },
        },
      });

      if (duplicate) return fail(res, 409, "DUPLICATE_PIPELINE", "Pipeline name already exists.");
    }

    const pipeline = await prisma.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.pipeline.updateMany({
          where: { organizationId: a.organizationId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const updated = await tx.pipeline.update({
        where: { id },
        data: parsed.data,
        include: { stages: { orderBy: { position: "asc" } } },
      });

      await writeAudit(tx, a, "UPDATE", "Pipeline", id, {
        before: { name: existing.name, isDefault: existing.isDefault },
        after: { name: updated.name, isDefault: updated.isDefault },
      });

      return updated;
    });

    return res.json({ message: "Pipeline updated.", pipeline });
  },
);

// Delete pipeline only if it has no opportunities.
router.delete(
  "/pipelines/:pipelineId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.pipelineId);

    if (!uuid.safeParse(id).success) return fail(res, 400, "INVALID_ID", "Invalid pipeline ID.");

    const existing = await prisma.pipeline.findFirst({
      where: { id, organizationId: a.organizationId },
      include: { _count: { select: { opportunities: true } } },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Pipeline not found.");

    if (existing._count.opportunities > 0) {
      return fail(res, 409, "PIPELINE_IN_USE", "Move or close its opportunities before deleting this pipeline.");
    }

    await prisma.$transaction(async (tx) => {
      await writeAudit(tx, a, "DELETE", "Pipeline", id, { name: existing.name });
      await tx.pipeline.delete({ where: { id } });
    });

    return res.json({ message: "Pipeline deleted." });
  },
);

// ==========================================
// PIPELINE STAGES
// ==========================================

router.post(
  "/pipelines/:pipelineId/stages",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const pipelineId = String(req.params.pipelineId);
    const parsed = stageSchema.safeParse(req.body);

    if (!uuid.safeParse(pipelineId).success) return fail(res, 400, "INVALID_ID", "Invalid pipeline ID.");
    if (!parsed.success) return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid stage.");

    const pipeline = await prisma.pipeline.findFirst({
      where: { id: pipelineId, organizationId: a.organizationId },
    });

    if (!pipeline) return fail(res, 404, "NOT_FOUND", "Pipeline not found.");

    const duplicate = await prisma.pipelineStage.findFirst({
      where: {
        pipelineId,
        OR: [
          { position: parsed.data.position },
          { name: { equals: parsed.data.name, mode: "insensitive" } },
        ],
      },
    });

    if (duplicate) return fail(res, 409, "DUPLICATE_STAGE", "Stage name or position already exists.");

    const stage = await prisma.$transaction(async (tx) => {
      const created = await tx.pipelineStage.create({
        data: { pipelineId, ...parsed.data },
      });

      await writeAudit(tx, a, "CREATE", "PipelineStage", created.id, {
        pipelineId,
        name: created.name,
        position: created.position,
      });

      return created;
    });

    return res.status(201).json({ message: "Stage created.", stage });
  },
);

router.patch(
  "/pipelines/:pipelineId/stages/:stageId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const pipelineId = String(req.params.pipelineId);
    const stageId = String(req.params.stageId);
    const parsed = stageSchema.partial().safeParse(req.body);

    if (!uuid.safeParse(pipelineId).success || !uuid.safeParse(stageId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid pipeline or stage ID.");
    }

    if (!parsed.success || !Object.keys(parsed.data ?? {}).length) {
      return fail(res, 400, "VALIDATION_ERROR", "Provide valid stage fields.");
    }

    const existing = await prisma.pipelineStage.findFirst({
      where: {
        id: stageId,
        pipelineId,
        pipeline: { organizationId: a.organizationId },
      },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Stage not found.");

    if (parsed.data.position !== undefined || parsed.data.name !== undefined) {
      const duplicate = await prisma.pipelineStage.findFirst({
        where: {
          pipelineId,
          id: { not: stageId },
          OR: [
            ...(parsed.data.position !== undefined ? [{ position: parsed.data.position }] : []),
            ...(parsed.data.name !== undefined ? [{ name: { equals: parsed.data.name, mode: "insensitive" as const } }] : []),
          ],
        },
      });

      if (duplicate) return fail(res, 409, "DUPLICATE_STAGE", "Stage name or position already exists.");
    }

    const stage = await prisma.$transaction(async (tx) => {
      const updated = await tx.pipelineStage.update({
        where: { id: stageId },
        data: parsed.data,
      });

      await writeAudit(tx, a, "UPDATE", "PipelineStage", stageId, {
        before: { name: existing.name, position: existing.position },
        after: { name: updated.name, position: updated.position },
      });

      return updated;
    });

    return res.json({ message: "Stage updated.", stage });
  },
);

router.delete(
  "/pipelines/:pipelineId/stages/:stageId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const pipelineId = String(req.params.pipelineId);
    const stageId = String(req.params.stageId);

    if (!uuid.safeParse(pipelineId).success || !uuid.safeParse(stageId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid pipeline or stage ID.");
    }

    const existing = await prisma.pipelineStage.findFirst({
      where: {
        id: stageId,
        pipelineId,
        pipeline: { organizationId: a.organizationId },
      },
      include: { _count: { select: { opportunities: true } } },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Stage not found.");

    if (existing._count.opportunities > 0) {
      return fail(res, 409, "STAGE_IN_USE", "Move opportunities out of this stage before deleting it.");
    }

    await prisma.$transaction(async (tx) => {
      await writeAudit(tx, a, "DELETE", "PipelineStage", stageId, { name: existing.name });
      await tx.pipelineStage.delete({ where: { id: stageId } });
    });

    return res.json({ message: "Stage deleted." });
  },
);

// ==========================================
// OPPORTUNITIES
// ==========================================

// Create opportunity.
router.post(
  "/opportunities",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const parsed = opportunitySchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid opportunity.");
    }

    const data = parsed.data;
    const ownerId = data.ownerId === undefined ? a.userId : data.ownerId;

    if (a.role === "SALES_REP" && ownerId !== a.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives can only create opportunities assigned to themselves.");
    }

    if (!(await validOwner(ownerId, a))) {
      return fail(res, 400, "INVALID_OWNER", "Owner must be an active user in this organization.");
    }

    const pipeline = await prisma.pipeline.findFirst({
      where: {
        id: data.pipelineId,
        organizationId: a.organizationId,
      },
    });

    if (!pipeline) return fail(res, 400, "INVALID_PIPELINE", "Pipeline does not belong to this organization.");

    const stage = await prisma.pipelineStage.findFirst({
      where: { id: data.stageId, pipelineId: data.pipelineId },
    });

    if (!stage) return fail(res, 400, "INVALID_STAGE", "Stage must belong to the selected pipeline.");

    const members = data.teamMembers ?? [];

    if (a.role === "SALES_REP" && members.some((m) => m.userId !== a.userId)) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives cannot assign other users.");
    }

    if (!(await validTeamMembers(members, a))) {
      return fail(res, 400, "INVALID_TEAM", "All opportunity team members must be unique active users in this organization.");
    }

    const opportunity = await prisma.$transaction(async (tx) => {
      const created = await tx.opportunity.create({
        data: {
          organizationId: a.organizationId,
          ownerId,
          pipelineId: data.pipelineId,
          stageId: data.stageId,
          name: data.name,
          amount: new Prisma.Decimal(data.amount),
          currency: data.currency.toUpperCase(),
          status: (data.status ?? "OPEN") as OpportunityStatus,
          expectedClose: data.expectedClose ? new Date(data.expectedClose) : null,
          teamMembers: {
            create: members.map((m) => ({ userId: m.userId, role: m.role })),
          },
        },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          pipeline: { select: { id: true, name: true } },
          stage: true,
          teamMembers: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
      });

      await writeAudit(tx, a, "CREATE", "Opportunity", created.id, {
        name: created.name,
        amount: data.amount,
        pipelineId: data.pipelineId,
        stageId: data.stageId,
        status: created.status,
      });

      return created;
    });

    await dispatchWebhookEvent({
      organizationId: a.organizationId,
      event: "opportunity.created",
      payload: { opportunity },
    });

    return res.status(201).json({ message: "Opportunity created.", opportunity });
  },
);

// List/search/filter opportunities.
router.get(
  "/opportunities",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search = req.query.search?.toString().trim();
    const status = req.query.status?.toString();
    const pipelineId = req.query.pipelineId?.toString();
    const stageId = req.query.stageId?.toString();

    if (status && !["OPEN", "WON", "LOST"].includes(status)) {
      return fail(res, 400, "INVALID_STATUS", "Invalid opportunity status.");
    }

    if (pipelineId && !uuid.safeParse(pipelineId).success) {
      return fail(res, 400, "INVALID_PIPELINE", "Invalid pipeline ID.");
    }

    if (stageId && !uuid.safeParse(stageId).success) {
      return fail(res, 400, "INVALID_STAGE", "Invalid stage ID.");
    }

    const where: Prisma.OpportunityWhereInput = {
      organizationId: a.organizationId,
      ...opportunityVisibility(a),
      ...(status ? { status: status as OpportunityStatus } : {}),
      ...(pipelineId ? { pipelineId } : {}),
      ...(stageId ? { stageId } : {}),
      ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
    };

    const [opportunities, total] = await prisma.$transaction([
      prisma.opportunity.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { updatedAt: "desc" },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          pipeline: { select: { id: true, name: true } },
          stage: true,
          teamMembers: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
      }),
      prisma.opportunity.count({ where }),
    ]);

    return res.json({
      opportunities,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  },
);

// Opportunity detail.
router.get(
  "/opportunities/:opportunityId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.opportunityId);

    if (!uuid.safeParse(id).success) return fail(res, 400, "INVALID_ID", "Invalid opportunity ID.");

    const opportunity = await prisma.opportunity.findFirst({
      where: {
        id,
        organizationId: a.organizationId,
        ...opportunityVisibility(a),
      },
      include: {
        owner: { select: { id: true, name: true, email: true } },
        pipeline: { include: { stages: { orderBy: { position: "asc" } } } },
        stage: true,
        teamMembers: { include: { user: { select: { id: true, name: true, email: true } } } },
      },
    });

    if (!opportunity) return fail(res, 404, "NOT_FOUND", "Opportunity not found.");

    return res.json({ opportunity });
  },
);

// Update opportunity, including stage transitions and team assignments.
router.patch(
  "/opportunities/:opportunityId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.opportunityId);
    const parsed = updateOpportunitySchema.safeParse(req.body);

    if (!uuid.safeParse(id).success) return fail(res, 400, "INVALID_ID", "Invalid opportunity ID.");

    if (!parsed.success || !Object.keys(parsed.data ?? {}).length) {
      return fail(res, 400, "VALIDATION_ERROR", "Provide valid opportunity fields.");
    }

    const existing = await prisma.opportunity.findFirst({
      where: {
        id,
        organizationId: a.organizationId,
        ...opportunityVisibility(a),
      },
      include: { teamMembers: true },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Opportunity not found.");

    const data = parsed.data;

    if (a.role === "SALES_REP") {
      if (data.ownerId !== undefined && data.ownerId !== a.userId) {
        return fail(res, 403, "FORBIDDEN", "Sales representatives cannot reassign opportunities.");
      }

      if (data.teamMembers?.some((m) => m.userId !== a.userId)) {
        return fail(res, 403, "FORBIDDEN", "Sales representatives cannot assign other users.");
      }
    }

    const ownerId = data.ownerId === undefined ? existing.ownerId : data.ownerId;

    if (!(await validOwner(ownerId, a))) {
      return fail(res, 400, "INVALID_OWNER", "Owner must be an active user in this organization.");
    }

    const pipelineId = data.pipelineId ?? existing.pipelineId;
    const stageId = data.stageId ?? existing.stageId;

    if (data.pipelineId || data.stageId) {
      const pipeline = await prisma.pipeline.findFirst({
        where: { id: pipelineId, organizationId: a.organizationId },
      });

      if (!pipeline) return fail(res, 400, "INVALID_PIPELINE", "Pipeline does not belong to this organization.");

      const stage = await prisma.pipelineStage.findFirst({
        where: { id: stageId, pipelineId },
      });

      if (!stage) return fail(res, 400, "INVALID_STAGE", "Stage must belong to the selected pipeline.");
    }

    if (data.teamMembers && !(await validTeamMembers(data.teamMembers, a))) {
      return fail(res, 400, "INVALID_TEAM", "Team members must be unique active users in this organization.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.amount !== undefined ? { amount: new Prisma.Decimal(data.amount) } : {}),
          ...(data.currency !== undefined ? { currency: data.currency.toUpperCase() } : {}),
          ...(data.status !== undefined ? { status: data.status as OpportunityStatus } : {}),
          ...(data.expectedClose !== undefined ? { expectedClose: data.expectedClose ? new Date(data.expectedClose) : null } : {}),
          ...(data.ownerId !== undefined ? { ownerId: data.ownerId } : {}),
          ...(data.pipelineId !== undefined ? { pipelineId: data.pipelineId } : {}),
          ...(data.stageId !== undefined ? { stageId: data.stageId } : {}),
          ...(data.teamMembers !== undefined ? {
            teamMembers: {
              deleteMany: {},
              create: data.teamMembers.map((m) => ({ userId: m.userId, role: m.role })),
            },
          } : {}),
        },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          pipeline: { select: { id: true, name: true } },
          stage: true,
          teamMembers: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
      });

      await writeAudit(
        tx,
        a,
        data.ownerId !== undefined || data.teamMembers !== undefined ? "ASSIGN" : "UPDATE",
        "Opportunity",
        id,
        {
          before: {
            name: existing.name,
            stageId: existing.stageId,
            status: existing.status,
            ownerId: existing.ownerId,
          },
          after: {
            name: opportunity.name,
            stageId: opportunity.stageId,
            status: opportunity.status,
            ownerId: opportunity.ownerId,
          },
        },
      );

      return opportunity;
    });

    if (existing.stageId !== updated.stageId) {
      await dispatchWorkflowTrigger({
        organizationId: a.organizationId,
        triggerType: "OPPORTUNITY_STAGE_CHANGED",
        triggerData: {
          entityType: "OPPORTUNITY",
          entityId: updated.id,
          previousStageId: existing.stageId,
          stageId: updated.stageId,
          opportunity: updated,
        },
      });
    }

    await dispatchWebhookEvent({
      organizationId: a.organizationId,
      event: "opportunity.updated",
      payload: { opportunity: updated, previousStageId: existing.stageId },
    });

    if (existing.stageId !== updated.stageId) {
      await dispatchWebhookEvent({
        organizationId: a.organizationId,
        event: "opportunity.stage_changed",
        payload: {
          opportunity: updated,
          previousStageId: existing.stageId,
          stageId: updated.stageId,
        },
      });
    }

    return res.json({ message: "Opportunity updated.", opportunity: updated });
  },
);


// ==========================================
// OPPORTUNITY TEAM MEMBERSHIP
// ==========================================

// List opportunity team members.
router.get(
  "/opportunities/:opportunityId/team",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.opportunityId);

    if (!uuid.safeParse(id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid opportunity ID.");
    }

    const opportunity = await prisma.opportunity.findFirst({
      where: {
        id,
        organizationId: a.organizationId,
        ...opportunityVisibility(a),
      },
      include: {
        teamMembers: {
          include: {
            user: {
              select: { id: true, name: true, email: true, role: true, isActive: true },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!opportunity) {
      return fail(res, 404, "NOT_FOUND", "Opportunity not found.");
    }

    return res.json({
      opportunityId: id,
      teamMembers: opportunity.teamMembers,
    });
  },
);

// Add opportunity team member.
router.post(
  "/opportunities/:opportunityId/team",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.opportunityId);

    if (!uuid.safeParse(id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid opportunity ID.");
    }

    const parsed = z.object({
      userId: uuid,
      role: z.string().trim().min(2).max(50).default("CONTRIBUTOR"),
    }).safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", "Provide a valid user ID and team role.");
    }

    const { userId, role } = parsed.data;

    if (a.role === "SALES_REP" && userId !== a.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives can only assign themselves.");
    }

    const opportunity = await prisma.opportunity.findFirst({
      where: {
        id,
        organizationId: a.organizationId,
        ...opportunityVisibility(a),
      },
      select: { id: true },
    });

    if (!opportunity) {
      return fail(res, 404, "NOT_FOUND", "Opportunity not found.");
    }

    const valid = await validTeamMembers([{ userId, role }], a);

    if (!valid) {
      return fail(res, 400, "INVALID_TEAM_MEMBER", "User must be active and belong to this organization.");
    }

    const existing = await prisma.opportunityTeamMember.findUnique({
      where: {
        opportunityId_userId: { opportunityId: id, userId },
      },
    });

    if (existing) {
      return fail(res, 409, "ALREADY_ASSIGNED", "User is already assigned to this opportunity.");
    }

    try {
      const member = await prisma.$transaction(async (tx) => {
        const created = await tx.opportunityTeamMember.create({
          data: {
            opportunityId: id,
            userId,
            role,
          },
          include: {
            user: {
              select: { id: true, name: true, email: true, role: true },
            },
          },
        });

        await writeAudit(tx, a, "ASSIGN", "Opportunity", id, {
          operation: "TEAM_MEMBER_ADDED",
          userId,
          role,
        });

        return created;
      });

      return res.status(201).json({
        message: "Opportunity team member added.",
        member,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return fail(res, 409, "ALREADY_ASSIGNED", "User is already assigned.");
      }

      throw error;
    }
  },
);

// Remove opportunity team member.
router.delete(
  "/opportunities/:opportunityId/team/:userId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.opportunityId);
    const userId = String(req.params.userId);

    if (!uuid.safeParse(id).success || !uuid.safeParse(userId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid opportunity or user ID.");
    }

    if (a.role === "SALES_REP" && userId !== a.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives can only remove their own assignment.");
    }

    const opportunity = await prisma.opportunity.findFirst({
      where: {
        id,
        organizationId: a.organizationId,
        ...opportunityVisibility(a),
      },
      select: { id: true },
    });

    if (!opportunity) {
      return fail(res, 404, "NOT_FOUND", "Opportunity not found.");
    }

    const existing = await prisma.opportunityTeamMember.findUnique({
      where: {
        opportunityId_userId: { opportunityId: id, userId },
      },
    });

    if (!existing) {
      return fail(res, 404, "TEAM_MEMBER_NOT_FOUND", "Team member assignment not found.");
    }

    await prisma.$transaction(async (tx) => {
      await tx.opportunityTeamMember.delete({
        where: { opportunityId_userId: { opportunityId: id, userId } },
      });

      await writeAudit(tx, a, "ASSIGN", "Opportunity", id, {
        operation: "TEAM_MEMBER_REMOVED",
        userId,
        previousRole: existing.role,
      });
    });

    return res.json({ message: "Opportunity team member removed." });
  },
);

// Delete opportunity.
router.delete(
  "/opportunities/:opportunityId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const a = auth(res);
    const id = String(req.params.opportunityId);

    if (!uuid.safeParse(id).success) return fail(res, 400, "INVALID_ID", "Invalid opportunity ID.");

    const existing = await prisma.opportunity.findFirst({
      where: { id, organizationId: a.organizationId },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Opportunity not found.");

    await prisma.$transaction(async (tx) => {
      await writeAudit(tx, a, "DELETE", "Opportunity", id, {
        name: existing.name,
        amount: existing.amount.toString(),
      });

      await tx.opportunity.delete({ where: { id } });
    });

    return res.json({ message: "Opportunity deleted." });
  },
);

export default router;
