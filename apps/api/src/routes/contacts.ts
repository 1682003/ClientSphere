import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

const writeRoles = ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING_USER"] as const;
const readRoles = ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING_USER", "SUPPORT_USER"] as const;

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

function ownershipFilter(auth: AuthContext): Prisma.ContactWhereInput {
  return auth.role === "SALES_REP" ? { ownerId: auth.userId } : {};
}

function pagination(query: Request["query"]) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

const companyLinkSchema = z.object({
  companyId: z.string().uuid(),
  jobTitle: z.string().trim().max(150).optional().nullable(),
  isPrimary: z.boolean().optional(),
});

const createSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  jobTitle: z.string().trim().max(150).optional().nullable(),
  ownerId: z.string().uuid().optional().nullable(),
  companies: z.array(companyLinkSchema).max(50).optional(),
});

const updateSchema = createSchema.omit({ companies: true }).partial().extend({
  companies: z.array(companyLinkSchema).max(50).optional(),
});

const uuidSchema = z.string().uuid();

function validCompanyLinks(links: z.infer<typeof companyLinkSchema>[]) {
  const ids = links.map((link) => link.companyId);
  if (new Set(ids).size !== ids.length) return false;
  if (links.filter((link) => link.isPrimary).length > 1) return false;
  return true;
}

async function verifyCompanies(
  organizationId: string,
  links: z.infer<typeof companyLinkSchema>[]
) {
  if (!validCompanyLinks(links)) return false;
  if (links.length === 0) return true;

  const companies = await prisma.company.findMany({
    where: {
      organizationId,
      id: { in: links.map((link) => link.companyId) },
    },
    select: { id: true },
  });

  return companies.length === links.length;
}

const companyInclude = {
  companies: {
    include: {
      company: {
        select: {
          id: true,
          name: true,
          website: true,
          industry: true,
          phone: true,
        },
      },
    },
  },
  owner: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ContactInclude;

// CREATE CONTACT
router.post(
  "/",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const parsed = createSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid contact data.");
    }

    const data = parsed.data;
    const ownerId = data.ownerId ?? auth.userId;
    const links = data.companies ?? [];

    if (auth.role === "SALES_REP" && ownerId !== auth.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives can only create contacts assigned to themselves.");
    }

    const owner = await prisma.user.findFirst({
      where: { id: ownerId, organizationId: auth.organizationId, isActive: true },
      select: { id: true },
    });

    if (!owner) return fail(res, 400, "INVALID_OWNER", "Contact owner must be an active user in this organization.");

    if (!(await verifyCompanies(auth.organizationId, links))) {
      return fail(res, 400, "INVALID_COMPANY", "Company links must be unique and belong to this organization. Only one company can be primary.");
    }

    const contact = await prisma.$transaction(async (tx) => {
      const created = await tx.contact.create({
        data: {
          organizationId: auth.organizationId,
          ownerId,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email || null,
          phone: data.phone || null,
          jobTitle: data.jobTitle || null,
          companies: {
            create: links.map((link) => ({
              companyId: link.companyId,
              jobTitle: link.jobTitle || null,
              isPrimary: link.isPrimary ?? false,
            })),
          },
        },
        include: companyInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "CREATE",
          entityType: "Contact",
          entityId: created.id,
          changes: {
            firstName: created.firstName,
            lastName: created.lastName,
            companyIds: links.map((link) => link.companyId),
          },
        },
      });

      return created;
    });

    return res.status(201).json({ message: "Contact created successfully.", contact });
  }
);

// LIST CONTACTS
router.get(
  "/",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const { page, limit, skip } = pagination(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const companyId = typeof req.query.companyId === "string" ? req.query.companyId : undefined;

    if (companyId && !uuidSchema.safeParse(companyId).success) {
      return fail(res, 400, "VALIDATION_ERROR", "Invalid company ID.");
    }

    const where: Prisma.ContactWhereInput = {
      organizationId: auth.organizationId,
      ...ownershipFilter(auth),
      ...(companyId ? { companies: { some: { companyId } } } : {}),
      ...(search ? {
        OR: [
          { firstName: { contains: search, mode: "insensitive" } },
          { lastName: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          { phone: { contains: search } },
          { jobTitle: { contains: search, mode: "insensitive" } },
        ],
      } : {}),
    };

    const [contacts, total] = await prisma.$transaction([
      prisma.contact.findMany({
        where,
        include: companyInclude,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.contact.count({ where }),
    ]);

    return res.json({
      contacts,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }
);

// GET CONTACT
router.get(
  "/:contactId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const id = String(req.params.contactId);

    if (!uuidSchema.safeParse(id).success) return fail(res, 400, "VALIDATION_ERROR", "Invalid contact ID.");

    const contact = await prisma.contact.findFirst({
      where: {
        id,
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
      include: companyInclude,
    });

    if (!contact) return fail(res, 404, "NOT_FOUND", "Contact not found.");

    return res.json({ contact });
  }
);

// UPDATE CONTACT
router.patch(
  "/:contactId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const id = String(req.params.contactId);

    if (!uuidSchema.safeParse(id).success) return fail(res, 400, "VALIDATION_ERROR", "Invalid contact ID.");

    const parsed = updateSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid contact data.");
    }

    if (Object.keys(parsed.data).length === 0) {
      return fail(res, 400, "EMPTY_UPDATE", "Provide at least one field to update.");
    }

    const existing = await prisma.contact.findFirst({
      where: {
        id,
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
      include: companyInclude,
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Contact not found.");

    const data = parsed.data;
    const links = data.companies;

    if (auth.role === "SALES_REP" && data.ownerId !== undefined && data.ownerId !== auth.userId) {
      return fail(res, 403, "FORBIDDEN", "Sales representatives cannot reassign contact ownership.");
    }

    if (data.ownerId) {
      const owner = await prisma.user.findFirst({
        where: { id: data.ownerId, organizationId: auth.organizationId, isActive: true },
        select: { id: true },
      });
      if (!owner) return fail(res, 400, "INVALID_OWNER", "Contact owner must be an active user in this organization.");
    }

    if (links && !(await verifyCompanies(auth.organizationId, links))) {
      return fail(res, 400, "INVALID_COMPANY", "Company links must be unique and belong to this organization. Only one company can be primary.");
    }

    const contact = await prisma.$transaction(async (tx) => {
      if (links !== undefined) {
        await tx.contactCompany.deleteMany({ where: { contactId: id } });
      }

      const updated = await tx.contact.update({
        where: { id },
        data: {
          ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
          ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
          ...(data.email !== undefined ? { email: data.email || null } : {}),
          ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
          ...(data.jobTitle !== undefined ? { jobTitle: data.jobTitle || null } : {}),
          ...(data.ownerId !== undefined ? { ownerId: data.ownerId } : {}),
          ...(links !== undefined ? {
            companies: {
              create: links.map((link) => ({
                companyId: link.companyId,
                jobTitle: link.jobTitle || null,
                isPrimary: link.isPrimary ?? false,
              })),
            },
          } : {}),
        },
        include: companyInclude,
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "Contact",
          entityId: updated.id,
          changes: {
            before: {
              firstName: existing.firstName,
              lastName: existing.lastName,
              email: existing.email,
              ownerId: existing.ownerId,
            },
            after: {
              firstName: updated.firstName,
              lastName: updated.lastName,
              email: updated.email,
              ownerId: updated.ownerId,
              companyIds: updated.companies.map((item) => item.companyId),
            },
          },
        },
      });

      return updated;
    });

    return res.json({ message: "Contact updated successfully.", contact });
  }
);

// DELETE CONTACT
router.delete(
  "/:contactId",
  requireAuth,
  requireRoles("CRM_ADMIN", "SALES_MANAGER"),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const id = String(req.params.contactId);

    if (!uuidSchema.safeParse(id).success) return fail(res, 400, "VALIDATION_ERROR", "Invalid contact ID.");

    const existing = await prisma.contact.findFirst({
      where: { id, organizationId: auth.organizationId },
    });

    if (!existing) return fail(res, 404, "NOT_FOUND", "Contact not found.");

    await prisma.$transaction([
      prisma.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "DELETE",
          entityType: "Contact",
          entityId: existing.id,
          changes: {
            firstName: existing.firstName,
            lastName: existing.lastName,
            email: existing.email,
          },
        },
      }),
      prisma.contact.delete({ where: { id } }),
    ]);

    return res.json({ message: "Contact deleted successfully." });
  }
);

// ADD COMPANY RELATIONSHIP
router.post(
  "/:contactId/companies",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const contactId = String(req.params.contactId);
    const parsed = companyLinkSchema.safeParse(req.body);

    if (!uuidSchema.safeParse(contactId).success || !parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", "Invalid contact ID or company relationship data.");
    }

    const contact = await prisma.contact.findFirst({
      where: {
        id: contactId,
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
      select: { id: true },
    });

    if (!contact) return fail(res, 404, "NOT_FOUND", "Contact not found.");

    const link = parsed.data;
    const valid = await verifyCompanies(auth.organizationId, [link]);

    if (!valid) return fail(res, 400, "INVALID_COMPANY", "Company does not belong to this organization.");

    const company = await prisma.company.findFirst({
      where: { id: link.companyId, organizationId: auth.organizationId },
      select: { id: true },
    });

    if (!company) return fail(res, 400, "INVALID_COMPANY", "Company does not belong to this organization.");

    const duplicate = await prisma.contactCompany.findUnique({
      where: { contactId_companyId: { contactId, companyId: link.companyId } },
    });

    if (duplicate) return fail(res, 409, "RELATIONSHIP_EXISTS", "This contact is already linked to the company.");

    const result = await prisma.$transaction(async (tx) => {
      if (link.isPrimary) {
        await tx.contactCompany.updateMany({
          where: { contactId },
          data: { isPrimary: false },
        });
      }

      const created = await tx.contactCompany.create({
        data: {
          contactId,
          companyId: link.companyId,
          jobTitle: link.jobTitle || null,
          isPrimary: link.isPrimary ?? false,
        },
        include: { company: true },
      });

      await tx.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "Contact",
          entityId: contactId,
          changes: { relationship: "COMPANY_ADDED", companyId: link.companyId },
        },
      });

      return created;
    });

    return res.status(201).json({ message: "Company linked to contact.", relationship: result });
  }
);

// REMOVE COMPANY RELATIONSHIP
router.delete(
  "/:contactId/companies/:companyId",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = context(res);
    const contactId = String(req.params.contactId);
    const companyId = String(req.params.companyId);

    if (!uuidSchema.safeParse(contactId).success || !uuidSchema.safeParse(companyId).success) {
      return fail(res, 400, "VALIDATION_ERROR", "Invalid contact or company ID.");
    }

    const contact = await prisma.contact.findFirst({
      where: {
        id: contactId,
        organizationId: auth.organizationId,
        ...ownershipFilter(auth),
      },
      select: { id: true },
    });

    if (!contact) return fail(res, 404, "NOT_FOUND", "Contact not found.");

    const relationship = await prisma.contactCompany.findUnique({
      where: { contactId_companyId: { contactId, companyId } },
    });

    if (!relationship) return fail(res, 404, "NOT_FOUND", "Contact-company relationship not found.");

    await prisma.$transaction([
      prisma.contactCompany.delete({
        where: { contactId_companyId: { contactId, companyId } },
      }),
      prisma.auditLog.create({
        data: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "UPDATE",
          entityType: "Contact",
          entityId: contactId,
          changes: { relationship: "COMPANY_REMOVED", companyId },
        },
      }),
    ]);

    return res.json({ message: "Company unlinked from contact." });
  }
);

export default router;
