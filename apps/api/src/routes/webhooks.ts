import { Router, type Response } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";
import { getWebhookQueue } from "../lib/webhook-queue";

const router = Router();
const managers = ["CRM_ADMIN", "SALES_MANAGER"] as const;
const events = [
  "lead.created",
  "lead.updated",
  "opportunity.created",
  "opportunity.updated",
  "opportunity.stage_changed",
  "activity.created",
  "activity.updated",
  "task.created",
  "task.updated",
];

function auth(res: Response) {
  return res.locals.auth as { userId: string; organizationId: string; role: string };
}

function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  url: z.string().url().max(2000).refine((v) => {
    try {
      return new URL(v).protocol === "https:";
    } catch {
      return false;
    }
  }, "Webhook URL must use HTTPS."),
  events: z.array(z.enum(events as [string, ...string[]])).min(1).max(20),
});

router.use(requireAuth);

router.get("/", async (_req, res) => {
  const a = auth(res);
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: { organizationId: a.organizationId },
    select: {
      id: true, name: true, url: true, events: true,
      isActive: true, createdAt: true, updatedAt: true,
      _count: { select: { deliveries: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return res.json({ endpoints });
});

router.post("/", requireRoles(...managers), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid endpoint.");
  }

  const a = auth(res);
  const secret = `whsec_${randomBytes(32).toString("hex")}`;

  const endpoint = await prisma.webhookEndpoint.create({
    data: {
      organizationId: a.organizationId,
      name: parsed.data.name,
      url: parsed.data.url,
      events: [...new Set(parsed.data.events)],
      secret,
    },
    select: {
      id: true, name: true, url: true, events: true, isActive: true, createdAt: true,
    },
  });

  return res.status(201).json({
    message: "Webhook endpoint created. Store this secret securely; it will not be shown again.",
    endpoint,
    secret,
  });
});

router.get("/:id/deliveries", async (req, res) => {
  const a = auth(res);
  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { id: String(req.params.id), organizationId: a.organizationId },
    select: { id: true },
  });

  if (!endpoint) return fail(res, 404, "NOT_FOUND", "Webhook endpoint not found.");

  const deliveries = await prisma.webhookDelivery.findMany({
    where: { endpointId: endpoint.id, organizationId: a.organizationId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true, event: true, status: true, attemptCount: true,
      responseStatus: true, responseBody: true, lastError: true,
      deliveredAt: true, createdAt: true,
    },
  });

  return res.json({ deliveries });
});

router.post("/:id/retry/:deliveryId", requireRoles(...managers), async (req, res) => {
  const a = auth(res);

  const delivery = await prisma.webhookDelivery.findFirst({
    where: {
      id: String(req.params.deliveryId),
      endpointId: String(req.params.id),
      organizationId: a.organizationId,
      status: "FAILED",
    },
  });

  const activeEndpoint = delivery ? await prisma.webhookEndpoint.findFirst({
    where: { id: String(req.params.id), organizationId: a.organizationId, isActive: true },
    select: { id: true },
  }) : null;
  if (!delivery || !activeEndpoint) {
    return fail(res, 404, "NOT_FOUND", "Failed delivery or active endpoint not found.");
  }

  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: { status: "PENDING", lastError: null },
  });

  await getWebhookQueue().add(
    "deliver",
    { deliveryId: delivery.id },
    { jobId: `${delivery.id}-manual-${Date.now()}` },
  );

  return res.json({ message: "Webhook delivery queued for retry." });
});

router.patch("/:id", requireRoles(...managers), async (req, res) => {
  const a = auth(res);
  const parsed = z.object({ isActive: z.boolean() }).strict().safeParse(req.body);
  if (!parsed.success) return fail(res, 400, "VALIDATION_ERROR", "Provide isActive as a boolean.");

  const result = await prisma.webhookEndpoint.updateMany({
    where: { id: String(req.params.id), organizationId: a.organizationId },
    data: { isActive: parsed.data.isActive },
  });

  if (!result.count) return fail(res, 404, "NOT_FOUND", "Webhook endpoint not found.");
  return res.json({ message: "Webhook endpoint updated." });
});

router.delete("/:id", requireRoles(...managers), async (req, res) => {
  const a = auth(res);
  const result = await prisma.webhookEndpoint.deleteMany({
    where: { id: String(req.params.id), organizationId: a.organizationId },
  });
  if (!result.count) return fail(res, 404, "NOT_FOUND", "Webhook endpoint not found.");
  return res.json({ message: "Webhook endpoint deleted." });
});

export default router;
