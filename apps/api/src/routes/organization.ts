import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { hashPassword } from "../lib/auth";
import { requireAuth } from "../middleware/auth";
import { requireRoles, CRM_ROLES } from "../middleware/roles";

const router = Router();

const authContext = (res: any) => res.locals.auth as {
  userId: string;
  organizationId: string;
  role: string;
};

const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100),
});

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(255),
  password: z.string().min(12).max(72),
  role: z.enum(CRM_ROLES),
});

const updateUserSchema = z.object({
  role: z.enum(CRM_ROLES).optional(),
  isActive: z.boolean().optional(),
}).refine(
  (value) => value.role !== undefined || value.isActive !== undefined,
  { message: "At least one field must be provided." }
);

const auditFilterSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  action: z.enum(["CREATE", "UPDATE", "DELETE", "VIEW", "ASSIGN", "LOGIN", "EXPORT"]).optional(),
  entityType: z.string().trim().min(1).max(100).optional(),
  entityId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// Current organization profile.
router.get(
  "/",
  requireAuth,
  async (_req, res) => {
    const auth = authContext(res);

    const organization = await prisma.organization.findUnique({
      where: { id: auth.organizationId },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            leads: true,
            contacts: true,
            companies: true,
            opportunities: true,
          },
        },
      },
    });

    if (!organization) {
      res.status(404).json({
        error: {
          code: "ORGANIZATION_NOT_FOUND",
          message: "Organization not found.",
        },
      });
      return;
    }

    res.json({ organization });
  }
);

// Update organization.
router.patch(
  "/",
  requireAuth,
  requireRoles("CRM_ADMIN"),
  async (req, res) => {
    const parsed = updateOrganizationSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const auth = authContext(res);

    const organization = await prisma.$transaction(async (tx) => {
      const updated = await tx.organization.update({
        where: { id: auth.organizationId },
        data: { name: parsed.data.name },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "Organization",
          entityId: updated.id,
          changes: { name: updated.name },
        },
      });

      return updated;
    });

    res.json({
      message: "Organization updated successfully.",
      organization,
    });
  }
);

// List organization users. Never returns password hashes.
router.get(
  "/users",
  requireAuth,
  requireRoles("CRM_ADMIN"),
  async (req, res) => {
    const parsed = paginationSchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const auth = authContext(res);
    const { page, limit } = parsed.data;

    const where = {
      organizationId: auth.organizationId,
    };

    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      users,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  }
);

// Create user inside the authenticated organization.
router.post(
  "/users",
  requireAuth,
  requireRoles("CRM_ADMIN"),
  async (req, res) => {
    const parsed = createUserSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const auth = authContext(res);
    const input = parsed.data;
    const email = input.email.toLowerCase();
    const passwordHash = await hashPassword(input.password);

    try {
      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            organizationId: auth.organizationId,
            name: input.name,
            email,
            passwordHash,
            role: input.role,
          },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
        });

        await tx.auditLog.create({
          data: {
            organizationId: auth.organizationId,
            userId: auth.userId,
            action: "CREATE",
            entityType: "User",
            entityId: created.id,
            changes: {
              email: created.email,
              role: created.role,
            },
          },
        });

        return created;
      });

      res.status(201).json({
        message: "User created successfully.",
        user,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        res.status(409).json({
          error: {
            code: "USER_ALREADY_EXISTS",
            message: "This email is already registered in the organization.",
          },
        });
        return;
      }

      throw error;
    }
  }
);

// Change role or active status.
router.patch(
  "/users/:userId",
  requireAuth,
  requireRoles("CRM_ADMIN"),
  async (req, res) => {
    const parsed = updateUserSchema.safeParse(req.body);
    const userId = z.string().uuid().safeParse(req.params.userId);

    if (!parsed.success || !userId.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid user ID or update details.",
          details: parsed.success ? undefined : parsed.error.flatten(),
        },
      });
      return;
    }

    const auth = authContext(res);

    if (userId.data === auth.userId) {
      res.status(400).json({
        error: {
          code: "SELF_MODIFICATION_NOT_ALLOWED",
          message: "You cannot change your own role or active status.",
        },
      });
      return;
    }

    const existing = await prisma.user.findFirst({
      where: {
        id: userId.data,
        organizationId: auth.organizationId,
      },
    });

    if (!existing) {
      res.status(404).json({
        error: {
          code: "USER_NOT_FOUND",
          message: "User not found in this organization.",
        },
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: existing.id },
        data: parsed.data,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "User",
          entityId: user.id,
          changes: {
            previousRole: existing.role,
            newRole: user.role,
            previousIsActive: existing.isActive,
            newIsActive: user.isActive,
          },
        },
      });

      return user;
    });

    res.json({
      message: "User updated successfully.",
      user: updated,
    });
  }
);

// Organization-scoped, filterable audit history.
router.get(
  "/audit",
  requireAuth,
  requireRoles("CRM_ADMIN"),
  async (req, res) => {
    const parsed = auditFilterSchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          details: parsed.error.flatten(),
        },
      });
    }

    const auth = authContext(res);
    const { page, limit, action, entityType, entityId, userId, from, to } = parsed.data;

    if (from && to && new Date(from) > new Date(to)) {
      return res.status(400).json({
        error: {
          code: "INVALID_DATE_RANGE",
          message: "The from date must be earlier than or equal to the to date.",
        },
      });
    }

    const where: Prisma.AuditLogWhereInput = {
      organizationId: auth.organizationId,
      ...(action ? { action } : {}),
      ...(entityType ? { entityType } : {}),
      ...(entityId ? { entityId } : {}),
      ...(userId ? { userId } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: new Date(from) } : {}),
              ...(to ? { lte: new Date(to) } : {}),
            },
          }
        : {}),
    };

    const [logs, total] = await prisma.$transaction([
      prisma.auditLog.findMany({
        where,
        include: {
          user: {
            select: { id: true, name: true, email: true },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return res.json({
      logs,
      filters: { action, entityType, entityId, userId, from, to },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  },
);
export default router;