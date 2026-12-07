import { Router, type Request, type Response } from "express";
import { Prisma, LeadStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";

const router = Router();

const readRoles = [
  "CRM_ADMIN", "SALES_MANAGER", "SALES_REP",
  "MARKETING_USER", "SUPPORT_USER",
] as const;

const writeRoles = [
  "CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING_USER",
] as const;

type AuthContext = {
  userId: string;
  organizationId: string;
  role: string;
};

function authContext(res: Response): AuthContext {
  return res.locals.auth as AuthContext;
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

const leadSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  companyName: z.string().trim().max(200).optional().nullable(),
  source: z.string().trim().max(100).optional().nullable(),
  status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED", "CONVERTED"]).optional(),
  score: z.number().min(0).max(100).optional(),
  ownerId: z.string().uuid().optional().nullable(),
});

const importSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  idempotencyKey: z.string().trim().min(8).max(150).optional(),
  rows: z.array(z.unknown()).min(1).max(1000),
});

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// CREATE BULK IMPORT
router.post(
  "/imports",
  requireAuth,
  requireRoles(...writeRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const parsed = importSchema.safeParse(req.body);

    if (!parsed.success) {
      return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid import request.");
    }

    const idempotencyKey =
      req.get("Idempotency-Key")?.trim() ||
      parsed.data.idempotencyKey ||
      "";

    if (idempotencyKey.length < 8 || idempotencyKey.length > 150) {
      return fail(res, 400, "IDEMPOTENCY_KEY_REQUIRED", "Provide an Idempotency-Key header or a valid idempotencyKey.");
    }

    const existingBatch = await prisma.importBatch.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: auth.organizationId,
          idempotencyKey,
        },
      },
      include: {
        rows: { orderBy: { rowNumber: "asc" } },
      },
    });

    if (existingBatch) {
      return res.status(200).json({
        message: "This import request was already processed.",
        batch: existingBatch,
        replayed: true,
      });
    }

    const prepared = parsed.data.rows.map((raw, index) => {
      const result = leadSchema.safeParse(raw);
      return {
        rowNumber: index + 1,
        raw,
        result,
      };
    });

    const validRows = prepared.filter((row) => row.result.success);
    const normalizedEmails = [
      ...new Set(
        validRows
          .map((row) => row.result.success ? row.result.data.email?.trim().toLowerCase() : null)
          .filter((email): email is string => Boolean(email))
      ),
    ];

    const existingLeads = await prisma.lead.findMany({
      where: { organizationId: auth.organizationId },
      take: 10000,
      select: {
        id: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
        companyName: true,
      },
    });

    const intelligenceUrl = (
      process.env.INTELLIGENCE_SERVICE_URL || "http://127.0.0.1:28000"
    ).replace(/\/$/, "");

    let intelligenceResults: Array<{
      valid: boolean;
      errors: string[];
      duplicate: boolean;
      duplicateCandidates: Array<{
        id?: string;
        email?: string;
        name?: string;
        reasons?: string[];
      }>;
      score: number;
      scoreReasons: string[];
      priority: string;
      lead: {
        firstName: string;
        lastName: string;
        email: string;
        phone: string;
        companyName: string;
        source: string;
      };
    }>;

    try {
      const intelligenceResponse = await fetch(
        `${intelligenceUrl}/api/v1/leads/process`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rows: parsed.data.rows,
            existing_leads: existingLeads,
          }),
          signal: AbortSignal.timeout(15000),
        }
      );

      if (!intelligenceResponse.ok) {
        console.error(
          "Lead intelligence service returned:",
          intelligenceResponse.status
        );
        return fail(
          res,
          503,
          "INTELLIGENCE_SERVICE_ERROR",
          "Lead processing service is temporarily unavailable."
        );
      }

      const intelligenceData = await intelligenceResponse.json() as {
        results?: typeof intelligenceResults;
      };

      if (
        !Array.isArray(intelligenceData.results) ||
        intelligenceData.results.length !== parsed.data.rows.length
      ) {
        return fail(
          res,
          502,
          "INVALID_INTELLIGENCE_RESPONSE",
          "Lead processing service returned an invalid response."
        );
      }

      intelligenceResults = intelligenceData.results;
    } catch (error) {
      console.error("Lead intelligence request failed:", error);
      return fail(
        res,
        503,
        "INTELLIGENCE_SERVICE_UNAVAILABLE",
        "Lead processing service could not be reached."
      );
    }

    const existingEmailMap = new Map(
      existingLeads
        .filter((lead) => lead.email)
        .map((lead) => [lead.email!.toLowerCase(), lead.id])
    );

    const seenEmails = new Set<string>();
    const ownerIds = [
      ...new Set(
        validRows
          .map((row) => row.result.success ? row.result.data.ownerId : null)
          .filter((id): id is string => Boolean(id))
      ),
    ];

    const owners = ownerIds.length
      ? await prisma.user.findMany({
          where: {
            id: { in: ownerIds },
            organizationId: auth.organizationId,
            isActive: true,
          },
          select: { id: true },
        })
      : [];

    const validOwnerIds = new Set(owners.map((owner) => owner.id));

    const outcomes: Array<{
      rowNumber: number;
      rawData: Prisma.InputJsonValue;
      normalizedData?: Prisma.InputJsonValue;
      status: string;
      errors?: Prisma.InputJsonValue;
      duplicateCandidates?: Prisma.InputJsonValue;
      leadData?: z.infer<typeof leadSchema>;
      score?: number;
    }> = [];

    for (const row of prepared) {
      const intelligence = intelligenceResults[row.rowNumber - 1];

      if (!row.result.success || !intelligence.valid) {
        const validationErrors = [
          ...(!row.result.success
            ? row.result.error.issues.map((issue) => ({
                field: issue.path.join("."),
                message: issue.message,
              }))
            : []),
          ...intelligence.errors.map((message) => ({
            field: "lead",
            message,
          })),
        ];

        outcomes.push({
          rowNumber: row.rowNumber,
          rawData: jsonValue(row.raw),
          normalizedData: jsonValue(intelligence.lead),
          status: "INVALID",
          errors: jsonValue(validationErrors),
        });
        continue;
      }

      const data = row.result.data;
      const ownerId = data.ownerId ?? auth.userId;

      if (auth.role === "SALES_REP" && ownerId !== auth.userId) {
        outcomes.push({
          rowNumber: row.rowNumber,
          rawData: jsonValue(row.raw),
          normalizedData: jsonValue(data),
          status: "INVALID",
          errors: jsonValue([{ field: "ownerId", message: "Sales representatives can only import leads assigned to themselves." }]),
        });
        continue;
      }

      if (data.ownerId && !validOwnerIds.has(data.ownerId)) {
        outcomes.push({
          rowNumber: row.rowNumber,
          rawData: jsonValue(row.raw),
          normalizedData: jsonValue(data),
          status: "INVALID",
          errors: jsonValue([{ field: "ownerId", message: "Owner must be an active user in this organization." }]),
        });
        continue;
      }

      const email = data.email?.trim().toLowerCase();

      if (
        intelligence.duplicate ||
        (email && (existingEmailMap.has(email) || seenEmails.has(email)))
      ) {
        const duplicateId = existingEmailMap.get(email ?? "");

        outcomes.push({
          rowNumber: row.rowNumber,
          rawData: jsonValue(row.raw),
          normalizedData: jsonValue(intelligence.lead),
          status: "DUPLICATE",
          duplicateCandidates: jsonValue(
            intelligence.duplicateCandidates.length
              ? intelligence.duplicateCandidates
              : duplicateId
                ? [{ leadId: duplicateId, email }]
                : [{ email, reason: "Duplicate within this import batch" }]
          ),
        });
        continue;
      }

      if (email) seenEmails.add(email);

      outcomes.push({
        rowNumber: row.rowNumber,
        rawData: jsonValue(row.raw),
        normalizedData: jsonValue(data),
        status: "READY",
        leadData: data,
        score: intelligence.score,
      });
    }

    const batch = await prisma.$transaction(async (tx) => {
      const createdBatch = await tx.importBatch.create({
        data: {
          organizationId: auth.organizationId,
          createdById: auth.userId,
          fileName: parsed.data.fileName,
          idempotencyKey,
          status: "PROCESSING",
          totalRows: outcomes.length,
        },
      });

      let imported = 0;
      let invalid = 0;
      let duplicates = 0;

      for (const outcome of outcomes) {
        let status = outcome.status;
        let leadId: string | null = null;

        if (status === "READY" && outcome.leadData) {
          const data = outcome.leadData;
          const createdLead = await tx.lead.create({
            data: {
              organizationId: auth.organizationId,
              ownerId: data.ownerId ?? auth.userId,
              firstName: data.firstName,
              lastName: data.lastName,
              email: data.email || null,
              phone: data.phone || null,
              companyName: data.companyName || null,
              source: data.source || null,
              status: (data.status ?? "NEW") as LeadStatus,
              score: outcome.score ?? data.score ?? 0,
            },
            select: { id: true },
          });

          leadId = createdLead.id;
          status = "IMPORTED";
          imported++;

          await tx.auditLog.create({
            data: {
              organizationId: auth.organizationId,
              userId: auth.userId,
              action: "CREATE",
              entityType: "Lead",
              entityId: createdLead.id,
              changes: {
                source: "CSV_IMPORT",
                importBatchId: createdBatch.id,
                rowNumber: outcome.rowNumber,
              },
            },
          });
        } else if (status === "INVALID") {
          invalid++;
        } else if (status === "DUPLICATE") {
          duplicates++;
        }

        await tx.importRow.create({
          data: {
            batchId: createdBatch.id,
            rowNumber: outcome.rowNumber,
            rawData: outcome.rawData,
            normalizedData: outcome.normalizedData,
            status,
            errors: outcome.errors,
            duplicateCandidates: outcome.duplicateCandidates,
            leadId,
          },
        });
      }

      return tx.importBatch.update({
        where: { id: createdBatch.id },
        data: {
          status: "COMPLETED",
          validRows: imported,
          invalidRows: invalid,
          duplicateRows: duplicates,
          importedRows: imported,
          failedRows: 0,
          completedAt: new Date(),
        },
        include: {
          rows: { orderBy: { rowNumber: "asc" } },
        },
      });
    });

    return res.status(201).json({
      message: "Import processed successfully.",
      batch,
      summary: {
        totalRows: batch.totalRows,
        importedRows: batch.importedRows,
        invalidRows: batch.invalidRows,
        duplicateRows: batch.duplicateRows,
        failedRows: batch.failedRows,
      },
      replayed: false,
    });
  }
);

// IMPORT HISTORY
router.get(
  "/imports",
  requireAuth,
  requireRoles(...readRoles),
  async (_req: Request, res: Response) => {
    const auth = authContext(res);

    const batches = await prisma.importBatch.findMany({
      where: {
        organizationId: auth.organizationId,
        ...(auth.role === "SALES_REP" ? { createdById: auth.userId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        fileName: true,
        status: true,
        totalRows: true,
        importedRows: true,
        invalidRows: true,
        duplicateRows: true,
        failedRows: true,
        createdAt: true,
        completedAt: true,
        createdBy: { select: { id: true, name: true, email: true } },
      },
    });

    return res.json({ batches });
  }
);

// IMPORT BATCH DETAILS
router.get(
  "/imports/:batchId",
  requireAuth,
  requireRoles(...readRoles),
  async (req: Request, res: Response) => {
    const auth = authContext(res);
    const batchId = String(req.params.batchId);

    if (!z.string().uuid().safeParse(batchId).success) {
      return fail(res, 400, "INVALID_ID", "Invalid import batch ID.");
    }

    const batch = await prisma.importBatch.findFirst({
      where: {
        id: batchId,
        organizationId: auth.organizationId,
        ...(auth.role === "SALES_REP" ? { createdById: auth.userId } : {}),
      },
      include: {
        rows: { orderBy: { rowNumber: "asc" } },
        createdBy: { select: { id: true, name: true, email: true } },
      },
    });

    if (!batch) return fail(res, 404, "NOT_FOUND", "Import batch not found.");

    return res.json({ batch });
  }
);

export default router;