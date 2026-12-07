import { Router, type Request, type Response } from "express";
import { Prisma, LeadStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { dispatchWorkflowTrigger } from "../lib/workflow-trigger";
import { dispatchWebhookEvent } from "../lib/webhook-dispatch";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

const roles = {
  write: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING_USER"] as const,
  read: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING_USER", "SUPPORT_USER"] as const,
};

type AuthContext = {
  userId: string;
  organizationId: string;
  role: string;
};

function context(res: Response): AuthContext {
  return res.locals.auth as AuthContext;
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

function canAccessAll(role: string) {
  return ["CRM_ADMIN", "SALES_MANAGER", "MARKETING_USER", "SUPPORT_USER"].includes(role);
}

function ownershipFilter(auth: AuthContext): Prisma.LeadWhereInput {
  return canAccessAll(auth.role)
    ? {}
    : { ownerId: auth.userId };
}

const statuses = ["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED", "CONVERTED"] as const;

const createSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  companyName: z.string().trim().max(200).optional().nullable(),
  source: z.string().trim().max(100).optional().nullable(),
  status: z.enum(statuses).optional(),
  score: z.number().min(0).max(100).optional(),
  ownerId: z.string().uuid().optional().nullable(),
});

const updateSchema = createSchema.partial();

const uuidSchema = z.string().uuid();

function pagination(query: Request["query"]) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

// CREATE LEAD
router.post(
  "/",
  requireAuth,
  requireRoles(...roles.write),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const parsed = createSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid lead data.");
    }

    const data = parsed.data;
    const ownerId = data.ownerId ?? auth.userId;

    if (ownerId) {
      const owner = await prisma.user.findFirst({
        where: { id: ownerId, organizationId: auth.organizationId, isActive: true },
        select: { id: true },
      });

      if (!owner) return fail(res, 400, "INVALID_OWNER", "Lead owner must be an active user in this organization.");
    }

    if (auth.role === "SALES_REP" && ownerId !== auth.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives can only create leads assigned to themselves.");
    }

    const lead = await prisma.$transaction(async (tx) => {
      const created = await tx.lead.create({
        data: {
          organizationId: auth.organizationId,
          ownerId,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email || null,
          phone: data.phone || null,
          companyName: data.companyName || null,
          source: data.source || null,
          status: (data.status ?? "NEW") as LeadStatus,
          score: data.score ?? 0,
        },
        include: {
          owner: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "CREATE",
          entityType: "Lead",
          entityId: created.id,
          changes: {
            firstName: created.firstName,
            lastName: created.lastName,
            status: created.status,
          },
        },
      });

      return created;
    });

    await dispatchWorkflowTrigger({
      organizationId: auth.organizationId,
      triggerType: "LEAD_CREATED",
      triggerData: { entityType: "LEAD", entityId: lead.id, lead },
    });

    await dispatchWebhookEvent({
      organizationId: auth.organizationId,
      event: "lead.created",
      payload: { id: lead.id, organizationId: auth.organizationId, lead },
    });

    return res.status(201).json({ message: "Lead created successfully.", lead });
  },
);

// LIST, SEARCH AND FILTER LEADS
router.get(
  "/",
  requireAuth,
  requireRoles(...roles.read),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const { page, limit, skip } = pagination(req.query);

    const status = req.query.status?.toString();
    const search = req.query.search?.toString().trim();

    if (status && !statuses.includes(status as typeof statuses[number])) {
      return fail(res, 400, "INVALID_STATUS", "Invalid lead status.");
    }

    const where: Prisma.LeadWhereInput = {
      organizationId: auth.organizationId,
      ...ownershipFilter(auth),
      ...(status ? { status: status as LeadStatus } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: "insensitive" } },
              { lastName: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              { companyName: { contains: search, mode: "insensitive" } },
              { phone: { contains: search } },
            ],
          }
        : {}),
    };

    const [leads, total] = await prisma.$transaction([
      prisma.lead.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          owner: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.lead.count({ where }),
    ]);

    return res.json({
      leads,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  },
);

// LEAD DETAILS
router.get(
  "/:leadId",
  requireAuth,
  requireRoles(...roles.read),
  async (req: Request, res: Response) => {
    const auth = context(res);

    if (!uuidSchema.safeParse(String(req.params.leadId)).success) {
      return fail(res, 400, "INVALID_ID", "Invalid lead ID.");
    }

    const lead = await prisma.lead.findFirst({
      where: {
        id: String(req.params.leadId),
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
      include: {
        owner: { select: { id: true, name: true, email: true } },
      },
    });

    if (!lead) return fail(res, 404, "NOT_FOUND", "Lead not found.");

    return res.json({ lead });
  },
);

// UPDATE LEAD
router.patch(
  "/:leadId",
  requireAuth,
  requireRoles(...roles.write),
  async (req: Request, res: Response) => {
    const auth = context(res);

    if (!uuidSchema.safeParse(String(req.params.leadId)).success) {
      return fail(res, 400, "INVALID_ID", "Invalid lead ID.");
    }

    const parsed = updateSchema.safeParse(req.body);

    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.success ? "Provide at least one field to update." : parsed.error.issues[0]?.message ?? "Invalid data.");
    }

    const existing = await prisma.lead.findFirst({
      where: {
        id: String(req.params.leadId),
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Lead not found.");

    const data = parsed.data;

    if (data.ownerId !== undefined && data.ownerId !== null) {
      const owner = await prisma.user.findFirst({
        where: { id: data.ownerId, organizationId: auth.organizationId, isActive: true },
        select: { id: true },
      });

      if (!owner) return fail(res, 400, "INVALID_OWNER", "Lead owner must be an active user in this organization.");
    }

    if (auth.role === "SALES_REP" && data.ownerId !== undefined && data.ownerId !== auth.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives cannot reassign leads.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.update({
        where: { id: existing.id },
        data: {
          ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
          ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
          ...(data.email !== undefined ? { email: data.email || null } : {}),
          ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
          ...(data.companyName !== undefined ? { companyName: data.companyName || null } : {}),
          ...(data.source !== undefined ? { source: data.source || null } : {}),
          ...(data.status !== undefined ? { status: data.status as LeadStatus } : {}),
          ...(data.score !== undefined ? { score: data.score } : {}),
          ...(data.ownerId !== undefined ? { ownerId: data.ownerId } : {}),
        },
        include: {
          owner: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "Lead",
          entityId: lead.id,
          changes: {
            before: {
              firstName: existing.firstName,
              lastName: existing.lastName,
              status: existing.status,
              ownerId: existing.ownerId,
            },
            after: {
              firstName: lead.firstName,
              lastName: lead.lastName,
              status: lead.status,
              ownerId: lead.ownerId,
            },
          },
        },
      });

      return lead;
    });

    await dispatchWorkflowTrigger({
      organizationId: auth.organizationId,
      triggerType: "LEAD_UPDATED",
      triggerData: { entityType: "LEAD", entityId: updated.id, lead: updated },
    });

    await dispatchWebhookEvent({
      organizationId: auth.organizationId,
      event: "lead.updated",
      payload: { id: updated.id, organizationId: auth.organizationId, lead: updated },
    });

    return res.json({ message: "Lead updated successfully.", lead: updated });
  },
);

// DELETE LEAD
router.delete(
  "/:leadId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const auth = context(res);

    if (!uuidSchema.safeParse(String(req.params.leadId)).success) {
      return fail(res, 400, "INVALID_ID", "Invalid lead ID.");
    }

    const existing = await prisma.lead.findFirst({
      where: {
        id: String(req.params.leadId),
        organizationId: auth.organizationId,
      },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Lead not found.");

    await prisma.$transaction([
      prisma.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "DELETE",
          entityType: "Lead",
          entityId: existing.id,
          changes: {
            firstName: existing.firstName,
            lastName: existing.lastName,
            email: existing.email,
          },
        },
      }),
      prisma.lead.delete({ where: { id: existing.id } }),
    ]);

    return res.json({ message: "Lead deleted successfully." });
  },
);

export default router;

