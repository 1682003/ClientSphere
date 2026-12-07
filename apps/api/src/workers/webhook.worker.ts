import { Worker, type Job } from "bullmq";
import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { prisma } from "../lib/prisma";
import { redisConnection } from "../lib/redis";
import {
  WEBHOOK_QUEUE_NAME,
  type WebhookJobData,
} from "../lib/webhook-queue";

function isPrivateAddress(address: string) {
  if (isIP(address) === 4) {
    const p = address.split(".").map(Number);
    return p[0] === 10 ||
      p[0] === 127 ||
      p[0] === 0 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      p[0] >= 224;
  }

  if (isIP(address) === 6) {
    const value = address.toLowerCase();
    return value === "::1" ||
      value === "::" ||
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      value.startsWith("fe80:") ||
      value.startsWith("::ffff:127.") ||
      value.startsWith("::ffff:10.") ||
      value.startsWith("::ffff:192.168.");
  }

  return true;
}

async function validateDestination(rawUrl: string) {
  const url = new URL(rawUrl);

  if (url.protocol !== "https:") {
    throw new Error("Webhook destinations must use HTTPS.");
  }

  if (
    url.username ||
    url.password ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".local") ||
    url.hostname.endsWith(".internal")
  ) {
    throw new Error("Webhook destination is not permitted.");
  }

  const addresses = isIP(url.hostname)
    ? [{ address: url.hostname }]
    : await lookup(url.hostname, { all: true });

  if (!addresses.length || addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error("Webhook destination resolves to a restricted address.");
  }

  return url;
}

async function processDelivery(job: Job<WebhookJobData>) {
  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id: job.data.deliveryId },
    include: { endpoint: true },
  });

  if (!delivery || !delivery.endpoint.isActive) {
    return { skipped: true };
  }

  const attempt = job.attemptsMade + 1;

  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: { status: "DELIVERING", attemptCount: attempt },
  });

  try {
    const url = await validateDestination(delivery.endpoint.url);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify(delivery.payload);

    const signature = createHmac("sha256", delivery.endpoint.secret)
      .update(`${timestamp}.${body}`)
      .digest("hex");

    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "ClientSphere-Webhooks/1.0",
        "X-ClientSphere-Event": delivery.event,
        "X-ClientSphere-Delivery": delivery.id,
        "X-ClientSphere-Timestamp": timestamp,
        "X-ClientSphere-Signature": `sha256=${signature}`,
      },
      body,
    });

    const responseBody = (await response.text()).slice(0, 2000);

    if (!response.ok) {
      throw new Error(`Destination returned HTTP ${response.status}: ${responseBody}`);
    }

    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "DELIVERED",
        responseStatus: response.status,
        responseBody,
        lastError: null,
        deliveredAt: new Date(),
      },
    });

    return { delivered: true, status: response.status };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Delivery failed.";
    const maxAttempts = Number(job.opts.attempts ?? 1);
    const finalAttempt = attempt >= maxAttempts;

    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: finalAttempt ? "FAILED" : "PENDING",
        lastError: message.slice(0, 2000),
      },
    });

    throw error;
  }
}

export function startWebhookWorker() {
  const worker = new Worker<WebhookJobData>(
    WEBHOOK_QUEUE_NAME,
    processDelivery,
    { connection: redisConnection(), concurrency: 5 },
  );

  worker.on("completed", (job) => {
    console.log("Webhook delivered:", job.id);
  });

  worker.on("failed", (job, error) => {
    console.error("Webhook delivery failed:", job?.id, error.message);
  });

  worker.on("error", (error) => {
    console.error("Webhook worker error:", error);
  });

  console.log("ClientSphere webhook worker started.");
  return worker;
}
