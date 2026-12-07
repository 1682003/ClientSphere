import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";
import { getWorkflowQueue } from "../lib/workflow-queue";

const router = Router();

const managerRoles = ["CRM_ADMIN", "SALES_MANAGER"] as const;

type Auth = {
  userId: string;
  organizationId: string;
  role: string;
};

function authContext(res: Response): Auth {
  return res.locals.auth as Auth;
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({
    error: { code, message },
  });
}

const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("CREATE_TASK"),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000).optional().nullable(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
    assigneeId: z.string().uuid().optional().nullable(),
    dueInHours: z.number().min(0).max(8760).optional(),
  }),
  z.object({
    type: z.literal("CREATE_ACTIVITY"),
    subject: z.string().trim().min(1).max(200),
    description: z.string().max(5000).optional().nullable(),
    relatedType: z.enum(["LEAD", "CONTACT", "COMPANY", "OPPORTUNITY"]).optional().nullable(),
    relatedId: z.string().uuid().optional().nullable(),
  }).refine(
    (data) => Boolean(data.relatedType) === Boolean(data.relatedId),
    { message: "relatedType and relatedId must be supplied together." },
  ),
]);

const workflowSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(2000).optional().nullable(),
  triggerType: z.enum([
    "MANUAL",
    "LEAD_CREATED",
    "LEAD_UPDATED",
    "OPPORTUNITY_STAGE_CHANGED",
    "TASK_OVERDUE",
    "SCHEDULED",
  ]),
  triggerConfig: z.object({
    delayMinutes: z.number().int().min(0).max(10080).optional(),
    intervalMinutes: z.number().int().min(1).max(10080).optional(),
    conditions: z.array(z.object({
      field: z.string().trim().min(1).max(150),
      operator: z.enum([
        "EQUALS",
        "NOT_EQUALS",
        "GREATER_THAN",
        "GREATER_THAN_OR_EQUAL",
        "LESS_THAN",
        "LESS_THAN_OR_EQUAL",
        "CONTAINS",
        "IS_SET",
      ]),
      value: z.unknown().optional(),
    })).max(20).optional(),
  }).strict().optional(),
  actions: z.array(actionSchema).min(1).max(20),
  isEnabled: z.boolean().optional(),
});

const updateSchema = workflowSchema.partial();

const uuidSchema = z.string().uuid();

const triggerDataSchema = z.record(z.string(), z.unknown()).optional();

router.get(
  "/",
  requireAuth,
  async (_req: Request, res: Response) => {
    const auth = authContext(res);

    const workflows = await prisma.workflow.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: { createdAt: "desc" },
      include: {
        createdBy: {
          select: { id: true, name: true, email: true },
        },
        _count: {
          select: { executions: true },
        },
      },
    });

    return res.json({ workflows });
  },
);

router.post(
  "/",
  requireAuth,
  requireRoles(...managerRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const parsed = workflowSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid workflow data.",
      );
    }

    const data = parsed.data;
    if (data.triggerType === "SCHEDULED" &&
    !data.triggerConfig?.intervalMinutes) {
  return fail(
    res,
    400,
    "INVALID_SCHEDULE",
    "Scheduled workflows require intervalMinutes between 1 and 10080.",
  );
}

    const workflow = await prisma.workflow.create({
      data: {
        organizationId: auth.organizationId,
        createdById: auth.userId,
        name: data.name,
        description: data.description ?? null,
        triggerType: data.triggerType,
        triggerConfig: data.triggerConfig as Prisma.InputJsonValue | undefined,
        actions: data.actions as unknown as Prisma.InputJsonValue,
        isEnabled: data.isEnabled ?? true,
      },
    });

    return res.status(201).json({
      message: "Workflow created successfully.",
      workflow,
    });
  },
);

router.get(
  "/:id",
  requireAuth,
  async (req: Request, res: Response) => {
    const auth = authContext(res);

    if (!uuidSchema.safeParse(req.params.id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid workflow ID.");
    }

    const workflow = await prisma.workflow.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: auth.organizationId,
      },
      include: {
        createdBy: {
          select: { id: true, name: true, email: true },
        },
        _count: { select: { executions: true } },
      },
    });

    if (!workflow) {
      return fail(res, 404, "NOT_FOUND", "Workflow not found.");
    }

    return res.json({ workflow });
  },
);

router.patch(
  "/:id",
  requireAuth,
  requireRoles(...managerRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);

    if (!uuidSchema.safeParse(req.params.id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid workflow ID.");
    }

    const parsed = updateSchema.safeParse(req.body);

    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      return fail(res, 400, "VALIDATION_ERROR", "Invalid or empty workflow update.");
    }

    const existing = await prisma.workflow.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: auth.organizationId,
      },
    });

    if (!existing) {
      return fail(res, 404, "NOT_FOUND", "Workflow not found.");
    }

    const data = parsed.data;
    const effectiveTriggerType = data.triggerType ?? existing.triggerType;
const effectiveConfig = data.triggerConfig !== undefined
  ? data.triggerConfig
  : existing.triggerConfig as { intervalMinutes?: number } | null;

if (
  effectiveTriggerType === "SCHEDULED" &&
  (!effectiveConfig || !("intervalMinutes" in effectiveConfig) ||
    !effectiveConfig.intervalMinutes)
) {
  return fail(
    res,
    400,
    "INVALID_SCHEDULE",
    "Scheduled workflows require intervalMinutes between 1 and 10080.",
  );
}

    const workflow = await prisma.workflow.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.triggerType !== undefined ? { triggerType: data.triggerType } : {}),
        ...(data.triggerConfig !== undefined
          ? { triggerConfig: data.triggerConfig as Prisma.InputJsonValue }
          : {}),
        ...(data.actions !== undefined
          ? { actions: data.actions as unknown as Prisma.InputJsonValue }
          : {}),
        ...(data.isEnabled !== undefined ? { isEnabled: data.isEnabled } : {}),
      },
    });

    return res.json({
      message: "Workflow updated successfully.",
      workflow,
    });
  },
);

router.delete(
  "/:id",
  requireAuth,
  requireRoles(...managerRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);

    if (!uuidSchema.safeParse(req.params.id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid workflow ID.");
    }

    const existing = await prisma.workflow.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: auth.organizationId,
      },
    });

    if (!existing) {
      return fail(res, 404, "NOT_FOUND", "Workflow not found.");
    }

    await prisma.workflow.delete({
      where: { id: existing.id },
    });

    return res.json({ message: "Workflow deleted successfully." });
  },
);

router.post(
  "/:id/execute",
  requireAuth,
  requireRoles(...managerRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);

    if (!uuidSchema.safeParse(req.params.id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid workflow ID.");
    }

    const parsed = triggerDataSchema.safeParse(req.body?.triggerData);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", "Invalid trigger data.");
    }

    const workflow = await prisma.workflow.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: auth.organizationId,
      },
    });

    if (!workflow) {
      return fail(res, 404, "NOT_FOUND", "Workflow not found.");
    }

    if (!workflow.isEnabled) {
      return fail(res, 409, "WORKFLOW_DISABLED", "Enable this workflow before executing it.");
    }
const delayMs = Math.max(
  0,
  Number((workflow.triggerConfig as { delayMinutes?: number } | null)?.delayMinutes ?? 0) * 60 * 1000,
);

const scheduledFor = delayMs > 0
  ? new Date(Date.now() + delayMs)
  : null;

const execution = await prisma.workflowExecution.create({
  data: {
    organizationId: auth.organizationId,
    workflowId: workflow.id,
    status: "QUEUED",
    scheduledFor,
    triggerData: parsed.data === undefined
      ? Prisma.JsonNull
      : parsed.data as Prisma.InputJsonValue,
  },
});

    try {
      const queue = getWorkflowQueue();
await queue.add(
  "execute-workflow",
  {
    executionId: execution.id,
    workflowId: workflow.id,
    organizationId: auth.organizationId,
  },
  {
    jobId: execution.id,
    delay: delayMs,
  },
);
    } catch (error) {
      await prisma.workflowExecution.update({
        where: { id: execution.id },
        data: {
          status: "FAILED",
          error: error instanceof Error ? error.message : "Queue submission failed.",
          completedAt: new Date(),
        },
      });

      return fail(res, 503, "QUEUE_UNAVAILABLE", "Workflow queue is unavailable.");
    }

    return res.status(202).json({
      message: "Workflow execution queued.",
      execution,
    });
  },
);

router.get(
  "/:id/executions",
  requireAuth,
  async (req: Request, res: Response) => {
    const auth = authContext(res);

    if (!uuidSchema.safeParse(req.params.id).success) {
      return fail(res, 400, "INVALID_ID", "Invalid workflow ID.");
    }

    const workflow = await prisma.workflow.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: auth.organizationId,
      },
      select: { id: true },
    });

    if (!workflow) {
      return fail(res, 404, "NOT_FOUND", "Workflow not found.");
    }

    const executions = await prisma.workflowExecution.findMany({
      where: {
        workflowId: workflow.id,
        organizationId: auth.organizationId,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return res.json({ executions });
  },
);

export default router;

