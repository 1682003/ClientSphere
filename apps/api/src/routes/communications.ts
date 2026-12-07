import { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

const roles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
  "SUPPORT_USER",
] as const;

type Auth = {
  userId: string;
  organizationId: string;
  role: string;
};

function auth(res: Response): Auth {
  return res.locals.auth as Auth;
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

const createSchema = z.object({
  kind: z.enum(["EMAIL", "CALENDAR", "CALL"]),
  direction: z.enum(["INBOUND", "OUTBOUND"]).optional(),
  subject: z.string().trim().min(2).max(200),
  description: z.string().max(5000).optional().nullable(),
  recipient: z.string().max(320).optional().nullable(),
  phoneNumber: z.string().max(40).optional().nullable(),
  scheduledAt: z.string().datetime().optional().nullable(),
  durationMinutes: z.number().int().min(1).max(1440).optional().nullable(),
  outcome: z.string().max(200).optional().nullable(),
  status: z.enum(["DRAFT", "SENT", "SCHEDULED", "COMPLETED", "CANCELLED", "LOGGED"]).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.kind === "EMAIL" && !data.recipient) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["recipient"],
      message: "Email recipient is required.",
    });
  }
  if (data.kind === "CALL" && !data.phoneNumber) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["phoneNumber"],
      message: "Phone number is required for call logging.",
    });
  }
  if (data.kind === "CALENDAR" && !data.scheduledAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["scheduledAt"],
      message: "Calendar event date and time are required.",
    });
  }
});

router.use(requireAuth);

router.get("/", async (req, res) => {
  const a = auth(res);
  const kind = req.query.kind?.toString();

  if (kind && !["EMAIL", "CALENDAR", "CALL"].includes(kind)) {
    return fail(res, 400, "INVALID_KIND", "Invalid communication type.");
  }

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

  const records = await prisma.communicationRecord.findMany({
    where: {
      organizationId: a.organizationId,
      ...(kind ? { kind } : {}),
      ...(a.role === "SALES_REP" ? { userId: a.userId } : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
    orderBy: [{ scheduledAt: "desc" }, { occurredAt: "desc" }],
    skip: (page - 1) * limit,
    take: limit,
  });

  const total = await prisma.communicationRecord.count({
    where: {
      organizationId: a.organizationId,
      ...(kind ? { kind } : {}),
      ...(a.role === "SALES_REP" ? { userId: a.userId } : {}),
    },
  });

  return res.json({
    records,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

router.post("/", requireRoles(...roles), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);

  if (!parsed.success) {
    return fail(
      res,
      400,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid communication data.",
    );
  }

  const a = auth(res);
  const data = parsed.data;

  const defaultStatus =
    data.kind === "EMAIL" ? "SENT" :
    data.kind === "CALENDAR" ? "SCHEDULED" : "LOGGED";

  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.communicationRecord.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        kind: data.kind,
        direction: data.direction ?? "OUTBOUND",
        status: data.status ?? defaultStatus,
        subject: data.subject,
        description: data.description ?? null,
        recipient: data.recipient ?? null,
        phoneNumber: data.phoneNumber ?? null,
        scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null,
        durationMinutes: data.durationMinutes ?? null,
        outcome: data.outcome ?? null,
        metadata: {
          environment: "SANDBOX",
          deliveryMode: "SIMULATED",
        },
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });

    const activityType =
      data.kind === "EMAIL" ? "EMAIL" :
      data.kind === "CALL" ? "CALL" : "MEETING";

    await tx.activity.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        type: activityType,
        subject: data.subject,
        description: [
          "[SANDBOX COMMUNICATION]",
          data.description ?? "",
          data.recipient ? `Recipient: ${data.recipient}` : "",
          data.phoneNumber ? `Phone: ${data.phoneNumber}` : "",
          data.outcome ? `Outcome: ${data.outcome}` : "",
        ].filter(Boolean).join("\n"),
        occurredAt: data.scheduledAt ? new Date(data.scheduledAt) : new Date(),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: a.organizationId,
        userId: a.userId,
        action: "CREATE",
        entityType: "CommunicationRecord",
        entityId: created.id,
        changes: {
          kind: created.kind,
          status: created.status,
          subject: created.subject,
          environment: "SANDBOX",
        },
        ipAddress: req.ip,
      },
    });

    return created;
  });

  return res.status(201).json({
    message: "Sandbox communication record created successfully.",
    sandbox: true,
    record,
  });
});

router.get("/:id", async (req, res) => {
  const a = auth(res);

  const record = await prisma.communicationRecord.findFirst({
    where: {
      id: String(req.params.id),
      organizationId: a.organizationId,
      ...(a.role === "SALES_REP" ? { userId: a.userId } : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
  });

  if (!record) {
    return fail(res, 404, "NOT_FOUND", "Communication record not found.");
  }

  return res.json({ record });
});

export default router;