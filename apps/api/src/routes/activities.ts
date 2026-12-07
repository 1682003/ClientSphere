import { Router, type Request, type Response } from "express";
import {
  Prisma,
  ActivityType,
  TaskStatus,
  TaskPriority,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { dispatchWebhookEvent } from "../lib/webhook-dispatch";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

const writeRoles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
  "SUPPORT_USER",
] as const;

const readRoles = writeRoles;

type Auth = {
  userId: string;
  organizationId: string;
  role: string;
};

function authContext(res: Response): Auth {
  return res.locals.auth as Auth;
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

function isManager(auth: Auth) {
  return auth.role === "CRM_ADMIN" || auth.role === "SALES_MANAGER";
}

function pagination(query: Request["query"]) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));

  return { page, limit, skip: (page - 1) * limit };
}

const uuidSchema = z.string().uuid();

const activityTypes = [
  "CALL",
  "EMAIL",
  "MEETING",
  "NOTE",
  "TASK",
] as const;

const relatedTypes = [
  "LEAD",
  "CONTACT",
  "COMPANY",
  "OPPORTUNITY",
] as const;

const taskStatuses = [
  "TODO",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
] as const;

const taskPriorities = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
] as const;

const activityCreateSchema = z.object({
  type: z.enum(activityTypes),
  subject: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  relatedType: z.enum(relatedTypes).optional().nullable(),
  relatedId: z.string().uuid().optional().nullable(),
  occurredAt: z.string().datetime().optional(),
}).refine(
  (data) => Boolean(data.relatedType) === Boolean(data.relatedId),
  { message: "relatedType and relatedId must be provided together." },
);

const activityUpdateSchema = z.object({
  type: z.enum(activityTypes).optional(),
  subject: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  occurredAt: z.string().datetime().optional(),
});

const taskCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  assigneeId: z.string().uuid().optional().nullable(),
  status: z.enum(taskStatuses).optional(),
  priority: z.enum(taskPriorities).optional(),
  dueDate: z.string().datetime().optional().nullable(),
});

const taskUpdateSchema = taskCreateSchema.partial();

async function validateRelatedRecord(
  auth: Auth,
  relatedType: string,
  relatedId: string,
): Promise<boolean> {
  const where = {
    id: relatedId,
    organizationId: auth.organizationId,
  };

  let record:
    | { ownerId: string | null }
    | null = null;

  switch (relatedType) {
    case "LEAD":
      record = await prisma.lead.findFirst({
        where,
        select: { ownerId: true },
      });
      break;

    case "CONTACT":
      record = await prisma.contact.findFirst({
        where,
        select: { ownerId: true },
      });
      break;

    case "COMPANY":
      record = await prisma.company.findFirst({
        where,
        select: { ownerId: true },
      });
      break;

    case "OPPORTUNITY":
      record = await prisma.opportunity.findFirst({
        where,
        select: { ownerId: true },
      });
      break;

    default:
      return false;
  }

  if (!record) return false;

  if (auth.role === "SALES_REP" && record.ownerId !== auth.userId) {
    return false;
  }

  return true;
}

async function validateAssignee(
  auth: Auth,
  assigneeId: string | null | undefined,
): Promise<boolean> {
  if (!assigneeId) return true;

  if (auth.role === "SALES_REP" && assigneeId !== auth.userId) {
    return false;
  }

  const user = await prisma.user.findFirst({
    where: {
      id: assigneeId,
      organizationId: auth.organizationId,
      isActive: true,
    },
    select: { id: true },
  });

  return Boolean(user);
}

function activityWhere(auth: Auth): Prisma.ActivityWhereInput {
  return {
    organizationId: auth.organizationId,
    ...(auth.role === "SALES_REP" ? { userId: auth.userId } : {}),
  };
}

function taskWhere(auth: Auth): Prisma.TaskWhereInput {
  return {
    organizationId: auth.organizationId,
    ...(auth.role === "SALES_REP"
      ? {
          AND: [{
            OR: [
              { assigneeId: auth.userId },
              { creatorId: auth.userId },
            ],
          }],
        }
      : {}),
  };
}

// ======================================================
// ACTIVITIES
// ======================================================

// CREATE ACTIVITY
router.post(
  "/activities",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const parsed = activityCreateSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid activity data.",
      );
    }

    const data = parsed.data;

    if (data.relatedType && data.relatedId) {
      const valid = await validateRelatedRecord(
        auth,
        data.relatedType,
        data.relatedId,
      );

      if (!valid) {
        return fail(
          res,
          404,
          "RELATED_RECORD_NOT_FOUND",
          "Related record does not exist or is not accessible.",
        );
      }
    }

    const activity = await prisma.$transaction(async (tx) => {
      const created = await tx.activity.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          type: data.type as ActivityType,
          subject: data.subject,
          description: data.description ?? null,
          relatedType: data.relatedType ?? null,
          relatedId: data.relatedId ?? null,
          occurredAt: data.occurredAt
            ? new Date(data.occurredAt)
            : new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "CREATE",
          entityType: "Activity",
          entityId: created.id,
          changes: {
            type: created.type,
            subject: created.subject,
            relatedType: created.relatedType,
            relatedId: created.relatedId,
          },
          ipAddress: req.ip,
        },
      });

      return created;
    });

    await dispatchWebhookEvent({
      organizationId: auth.organizationId,
      event: "activity.created",
      payload: { activity },
    });

    return res.status(201).json({
      message: "Activity created successfully.",
      activity,
    });
  },
);

// LIST ACTIVITIES / TIMELINE
router.get(
  "/activities",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const { page, limit, skip } = pagination(req.query);

    const type = req.query.type?.toString();
    const relatedType = req.query.relatedType?.toString();
    const relatedId = req.query.relatedId?.toString();
    const search = req.query.search?.toString().trim();

    if (type && !activityTypes.includes(type as typeof activityTypes[number])) {
      return fail(res, 400, "INVALID_TYPE", "Invalid activity type.");
    }

    if (
      relatedType &&
      !relatedTypes.includes(relatedType as typeof relatedTypes[number])
    ) {
      return fail(res, 400, "INVALID_RELATED_TYPE", "Invalid related type.");
    }

    if (relatedId && !uuidSchema.safeParse(relatedId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid related record ID.");
    }

    const where: Prisma.ActivityWhereInput = {
      ...activityWhere(auth),
      ...(type ? { type: type as ActivityType } : {}),
      ...(relatedType ? { relatedType } : {}),
      ...(relatedId ? { relatedId } : {}),
      ...(search
        ? {
            OR: [
              { subject: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [activities, total] = await prisma.$transaction([
      prisma.activity.findMany({
        where,
        skip,
        take: limit,
        orderBy: { occurredAt: "desc" },
        include: {
          user: {
            select: { id: true, name: true, email: true },
          },
        },
      }),
      prisma.activity.count({ where }),
    ]);

    return res.json({
      activities,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  },
);

// GET ACTIVITY DETAIL
router.get(
  "/activities/:activityId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const activityId = String(req.params.activityId);

    if (!uuidSchema.safeParse(activityId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid activity ID.");
    }

    const activity = await prisma.activity.findFirst({
      where: {
        id: activityId,
        ...activityWhere(auth),
      },
      include: {
        user: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!activity) {
      return fail(res, 404, "NOT_FOUND", "Activity not found.");
    }

    return res.json({ activity });
  },
);

// UPDATE ACTIVITY
router.patch(
  "/activities/:activityId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const activityId = String(req.params.activityId);
    const parsed = activityUpdateSchema.safeParse(req.body);

    if (!uuidSchema.safeParse(activityId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid activity ID.");
    }

    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      return fail(res, 400, "VALIDATION_ERROR", "Valid update fields are required.");
    }

    const existing = await prisma.activity.findFirst({
      where: {
        id: activityId,
        ...activityWhere(auth),
      },
    });

    if (!existing) {
      return fail(res, 404, "NOT_FOUND", "Activity not found.");
    }

    const data = parsed.data;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.activity.update({
        where: { id: activityId },
        data: {
          ...(data.type ? { type: data.type as ActivityType } : {}),
          ...(data.subject !== undefined ? { subject: data.subject } : {}),
          ...(data.description !== undefined
            ? { description: data.description }
            : {}),
          ...(data.occurredAt
            ? { occurredAt: new Date(data.occurredAt) }
            : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "Activity",
          entityId: result.id,
          changes: {
            before: {
              type: existing.type,
              subject: existing.subject,
            },
            after: {
              type: result.type,
              subject: result.subject,
            },
          },
          ipAddress: req.ip,
        },
      });

      return result;
    });

    await dispatchWebhookEvent({
      organizationId: auth.organizationId,
      event: "activity.updated",
      payload: { activity: updated },
    });

    return res.json({
      message: "Activity updated successfully.",
      activity: updated,
    });
  },
);

// DELETE ACTIVITY
router.delete(
  "/activities/:activityId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const activityId = String(req.params.activityId);

    if (!uuidSchema.safeParse(activityId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid activity ID.");
    }

    const existing = await prisma.activity.findFirst({
      where: {
        id: activityId,
        ...activityWhere(auth),
      },
    });

    if (!existing) {
      return fail(res, 404, "NOT_FOUND", "Activity not found.");
    }

    await prisma.$transaction(async (tx) => {
      await tx.activity.delete({
        where: { id: activityId },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "DELETE",
          entityType: "Activity",
          entityId: activityId,
          changes: {
            subject: existing.subject,
            type: existing.type,
          },
          ipAddress: req.ip,
        },
      });
    });

    return res.json({ message: "Activity deleted successfully." });
  },
);

// ======================================================
// TASKS
// ======================================================

// CREATE TASK
router.post(
  "/tasks",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const parsed = taskCreateSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(
        res,
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid task data.",
      );
    }

    const data = parsed.data;
    const assigneeId = data.assigneeId ?? auth.userId;

    const validAssignee = await validateAssignee(auth, assigneeId);

    if (!validAssignee) {
      return fail(
        res,
        400,
        "INVALID_ASSIGNEE",
        "Assignee must be an active user in this organization.",
      );
    }

    const task = await prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          organizationId: auth.organizationId,
          creatorId: auth.userId,
          assigneeId,
          title: data.title,
          description: data.description ?? null,
          status: (data.status ?? "TODO") as TaskStatus,
          priority: (data.priority ?? "MEDIUM") as TaskPriority,
          dueDate: data.dueDate ? new Date(data.dueDate) : null,
        },
        include: {
          assignee: {
            select: { id: true, name: true, email: true },
          },
          creator: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "CREATE",
          entityType: "Task",
          entityId: created.id,
          changes: {
            title: created.title,
            assigneeId: created.assigneeId,
            status: created.status,
            priority: created.priority,
          },
          ipAddress: req.ip,
        },
      });

      return created;
    });

    await dispatchWebhookEvent({
      organizationId: auth.organizationId,
      event: "task.created",
      payload: { task },
    });

    return res.status(201).json({
      message: "Task created successfully.",
      task,
    });
  },
);

// LIST TASKS
router.get(
  "/tasks",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const { page, limit, skip } = pagination(req.query);

    const status = req.query.status?.toString();
    const priority = req.query.priority?.toString();
    const assigneeId = req.query.assigneeId?.toString();
    const search = req.query.search?.toString().trim();
    const overdue = req.query.overdue?.toString();

    if (status && !taskStatuses.includes(status as typeof taskStatuses[number])) {
      return fail(res, 400, "INVALID_STATUS", "Invalid task status.");
    }

    if (
      priority &&
      !taskPriorities.includes(priority as typeof taskPriorities[number])
    ) {
      return fail(res, 400, "INVALID_PRIORITY", "Invalid task priority.");
    }

    if (assigneeId && !uuidSchema.safeParse(assigneeId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid assignee ID.");
    }

    const where: Prisma.TaskWhereInput = {
      ...taskWhere(auth),
      ...(status ? { status: status as TaskStatus } : {}),
      ...(priority ? { priority: priority as TaskPriority } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(overdue === "true"
        ? {
            dueDate: { lt: new Date() },
            status: { notIn: ["COMPLETED", "CANCELLED"] },
          }
        : {}),
    };

    const [tasks, total] = await prisma.$transaction([
      prisma.task.findMany({
        where,
        skip,
        take: limit,
        orderBy: [
          { dueDate: "asc" },
          { createdAt: "desc" },
        ],
        include: {
          assignee: {
            select: { id: true, name: true, email: true },
          },
          creator: {
            select: { id: true, name: true, email: true },
          },
        },
      }),
      prisma.task.count({ where }),
    ]);

    return res.json({
      tasks,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  },
);

// GET TASK DETAIL
router.get(
  "/tasks/:taskId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const taskId = String(req.params.taskId);

    if (!uuidSchema.safeParse(taskId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid task ID.");
    }

    const task = await prisma.task.findFirst({
      where: {
        id: taskId,
        ...taskWhere(auth),
      },
      include: {
        assignee: {
          select: { id: true, name: true, email: true },
        },
        creator: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!task) {
      return fail(res, 404, "NOT_FOUND", "Task not found.");
    }

    return res.json({ task });
  },
);

// UPDATE TASK / REASSIGN / STATUS / PRIORITY
router.patch(
  "/tasks/:taskId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const taskId = String(req.params.taskId);
    const parsed = taskUpdateSchema.safeParse(req.body);

    if (!uuidSchema.safeParse(taskId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid task ID.");
    }

    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      return fail(res, 400, "VALIDATION_ERROR", "Valid update fields are required.");
    }

    const existing = await prisma.task.findFirst({
      where: {
        id: taskId,
        ...taskWhere(auth),
      },
    });

    if (!existing) {
      return fail(res, 404, "NOT_FOUND", "Task not found.");
    }

    const data = parsed.data;

    if (
      auth.role === "SALES_REP" &&
      existing.assigneeId !== auth.userId &&
      existing.creatorId !== auth.userId
    ) {
      return fail(res, 403, "FORBIDDEN", "You cannot update this task.");
    }

    if (data.assigneeId !== undefined) {
      const validAssignee = await validateAssignee(auth, data.assigneeId);

      if (!validAssignee) {
        return fail(
          res,
          400,
          "INVALID_ASSIGNEE",
          "Assignee must be an active user in this organization. Sales representatives can only assign tasks to themselves.",
        );
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.task.update({
        where: { id: taskId },
        data: {
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.description !== undefined
            ? { description: data.description }
            : {}),
          ...(data.assigneeId !== undefined
            ? { assigneeId: data.assigneeId }
            : {}),
          ...(data.status !== undefined
            ? { status: data.status as TaskStatus }
            : {}),
          ...(data.priority !== undefined
            ? { priority: data.priority as TaskPriority }
            : {}),
          ...(data.dueDate !== undefined
            ? { dueDate: data.dueDate ? new Date(data.dueDate) : null }
            : {}),
        },
        include: {
          assignee: {
            select: { id: true, name: true, email: true },
          },
          creator: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action:
            data.assigneeId !== undefined &&
            data.assigneeId !== existing.assigneeId
              ? "ASSIGN"
              : "UPDATE",
          entityType: "Task",
          entityId: result.id,
          changes: {
            before: {
              title: existing.title,
              assigneeId: existing.assigneeId,
              status: existing.status,
              priority: existing.priority,
            },
            after: {
              title: result.title,
              assigneeId: result.assigneeId,
              status: result.status,
              priority: result.priority,
            },
          },
          ipAddress: req.ip,
        },
      });

      return result;
    });

    await dispatchWebhookEvent({
      organizationId: auth.organizationId,
      event: "task.updated",
      payload: { task: updated },
    });

    return res.json({
      message: "Task updated successfully.",
      task: updated,
    });
  },
);

// DELETE TASK
router.delete(
  "/tasks/:taskId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const taskId = String(req.params.taskId);

    if (!uuidSchema.safeParse(taskId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid task ID.");
    }

    const existing = await prisma.task.findFirst({
      where: {
        id: taskId,
        ...taskWhere(auth),
      },
    });

    if (!existing) {
      return fail(res, 404, "NOT_FOUND", "Task not found.");
    }

    await prisma.$transaction(async (tx) => {
      await tx.task.delete({
        where: { id: taskId },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "DELETE",
          entityType: "Task",
          entityId: taskId,
          changes: {
            title: existing.title,
            status: existing.status,
          },
          ipAddress: req.ip,
        },
      });
    });

    return res.json({ message: "Task deleted successfully." });
  },
);

export default router;
