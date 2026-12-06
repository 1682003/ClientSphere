import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

const writeRoles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
] as const;

const readRoles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
  "SUPPORT_USER",
] as const;

type AuthContext = {
  userId: string;
  organizationId: string;
  role: (typeof readRoles)[number];
};

function getAuth(res: Response): AuthContext {
  return res.locals.auth as AuthContext;
}

function ownershipFilter(auth: AuthContext): Prisma.CompanyWhereInput {
  if (auth.role === "SALES_REP") {
    return { ownerId: auth.userId };
  }

  return {};
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(160),
  website: z.string().trim().url().optional().nullable(),
  industry: z.string().trim().max(100).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  ownerId: z.string().uuid().optional().nullable(),
});

const updateSchema = createSchema.partial();

const companyInclude = {
  owner: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  _count: {
    select: {
      contacts: true,
    },
  },
} satisfies Prisma.CompanyInclude;

const detailInclude = {
  ...companyInclude,
  contacts: {
    include: {
      contact: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          jobTitle: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc" as const,
    },
  },
} satisfies Prisma.CompanyInclude;

const uuidSchema = z.string().uuid();

async function writeAudit(
  auth: AuthContext,
  action: "CREATE" | "UPDATE" | "DELETE",
  entityId: string,
  changes: Prisma.InputJsonValue,
  ipAddress?: string,
) {
  await prisma.auditLog.create({
    data: {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action,
      entityType: "COMPANY",
      entityId,
      changes,
      ipAddress,
    },
  });
}

// CREATE COMPANY
router.post(
  "/",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = getAuth(res);
    const parsed = createSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid company data.",
          details: parsed.error.flatten(),
        },
      });
    }

    const data = parsed.data;
    const ownerId = data.ownerId ?? auth.userId;

    if (auth.role === "SALES_REP" && ownerId !== auth.userId) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Sales representatives can only assign companies to themselves.",
        },
      });
    }

    const owner = await prisma.user.findFirst({
      where: {
        id: ownerId,
        organizationId: auth.organizationId,
        isActive: true,
      },
      select: { id: true },
    });

    if (!owner) {
      return res.status(400).json({
        error: {
          code: "INVALID_OWNER",
          message: "The selected owner is not an active user in this organization.",
        },
      });
    }

    const duplicate = await prisma.company.findFirst({
      where: {
        organizationId: auth.organizationId,
        name: {
          equals: data.name,
          mode: "insensitive",
        },
      },
      select: { id: true },
    });

    if (duplicate) {
      return res.status(409).json({
        error: {
          code: "DUPLICATE_COMPANY",
          message: "A company with this name already exists.",
        },
      });
    }

    const company = await prisma.$transaction(async (tx) => {
      const created = await tx.company.create({
        data: {
          organizationId: auth.organizationId,
          ownerId,
          name: data.name,
          website: data.website ?? null,
          industry: data.industry ?? null,
          phone: data.phone ?? null,
        },
        include: companyInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "CREATE",
          entityType: "COMPANY",
          entityId: created.id,
          changes: {
            name: created.name,
            ownerId: created.ownerId,
          },
          ipAddress: req.ip,
        },
      });

      return created;
    });

    return res.status(201).json({
      message: "Company created successfully.",
      company,
    });
  },
);

// LIST, SEARCH AND FILTER COMPANIES
router.get(
  "/",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = getAuth(res);

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : undefined;

    const industry =
      typeof req.query.industry === "string"
        ? req.query.industry.trim()
        : undefined;

    const where: Prisma.CompanyWhereInput = {
      organizationId: auth.organizationId,
      ...ownershipFilter(auth),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { website: { contains: search, mode: "insensitive" } },
              { industry: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(industry
        ? { industry: { equals: industry, mode: "insensitive" } }
        : {}),
    };

    const [companies, total] = await prisma.$transaction([
      prisma.company.findMany({
        where,
        include: companyInclude,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.company.count({ where }),
    ]);

    return res.json({
      companies,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  },
);

// COMPANY DETAIL WITH LINKED CONTACTS
router.get(
  "/:companyId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = getAuth(res);
    const companyId = String(req.params.companyId);

    if (!uuidSchema.safeParse(companyId).success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid company ID." },
      });
    }

    const company = await prisma.company.findFirst({
      where: {
        id: companyId,
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
      include: detailInclude,
    });

    if (!company) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Company not found." },
      });
    }

    return res.json({ company });
  },
);

// UPDATE COMPANY
router.patch(
  "/:companyId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = getAuth(res);
    const companyId = String(req.params.companyId);

    if (!uuidSchema.safeParse(companyId).success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid company ID." },
      });
    }

    const parsed = updateSchema.safeParse(req.body);

    if (!parsed.success || Object.keys(req.body ?? {}).length === 0) {
      return res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide valid company fields to update.",
          ...(parsed.success ? {} : { details: parsed.error.flatten() }),
        },
      });
    }

    const existing = await prisma.company.findFirst({
      where: {
        id: companyId,
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
    });

    if (!existing) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Company not found." },
      });
    }

    const data = parsed.data;

    if (auth.role === "SALES_REP" && data.ownerId !== undefined &&
        data.ownerId !== auth.userId) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Sales representatives cannot reassign company ownership.",
        },
      });
    }

    if (data.ownerId) {
      const owner = await prisma.user.findFirst({
        where: {
          id: data.ownerId,
          organizationId: auth.organizationId,
          isActive: true,
        },
        select: { id: true },
      });

      if (!owner) {
        return res.status(400).json({
          error: {
            code: "INVALID_OWNER",
            message: "The selected owner is not an active user in this organization.",
          },
        });
      }
    }

    if (data.name) {
      const duplicate = await prisma.company.findFirst({
        where: {
          organizationId: auth.organizationId,
          id: { not: companyId },
          name: { equals: data.name, mode: "insensitive" },
        },
        select: { id: true },
      });

      if (duplicate) {
        return res.status(409).json({
          error: {
            code: "DUPLICATE_COMPANY",
            message: "Another company with this name already exists.",
          },
        });
      }
    }

    const changes = Object.fromEntries(
      Object.entries(data).filter(([, value]) => value !== undefined),
    );

    const company = await prisma.$transaction(async (tx) => {
      const updated = await tx.company.update({
        where: { id: companyId },
        data,
        include: companyInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "COMPANY",
          entityId: companyId,
          changes: changes as Prisma.InputJsonValue,
          ipAddress: req.ip,
        },
      });

      return updated;
    });

    return res.json({
      message: "Company updated successfully.",
      company,
    });
  },
);

// DELETE COMPANY
router.delete(
  "/:companyId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const auth = getAuth(res);
    const companyId = String(req.params.companyId);

    if (!uuidSchema.safeParse(companyId).success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid company ID." },
      });
    }

    const existing = await prisma.company.findFirst({
      where: {
        id: companyId,
        organizationId: auth.organizationId,
      },
      include: {
        _count: { select: { contacts: true } },
      },
    });

    if (!existing) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Company not found." },
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "DELETE",
          entityType: "COMPANY",
          entityId: companyId,
          changes: {
            name: existing.name,
            linkedContactCount: existing._count.contacts,
          },
          ipAddress: req.ip,
        },
      });

      await tx.company.delete({
        where: { id: companyId },
      });
    });

    return res.json({
      message: "Company deleted successfully.",
      deletedCompanyId: companyId,
      unlinkedContacts: existing._count.contacts,
    });
  },
);

export default router;
