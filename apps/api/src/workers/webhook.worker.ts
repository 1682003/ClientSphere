import { Worker, type Job } from "bullmq";
import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";
import { prisma } from "../lib/prisma";
import { redisConnection } from "../lib/redis";
import {
  WEBHOOK_QUEUE_NAME,
  type WebhookJobData,
} from "../lib/webhook-queue";

const MAX_RESPONSE_LENGTH = 2000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 10000;

export async function validateDestination(rawUrl: string) {
  const url = new URL(rawUrl);

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port && url.port !== "443" ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".local") ||
    url.hostname.endsWith(".internal")
  ) {
    throw new Error("Webhook destination is not permitted.");
  }

  const addresses = isIP(url.hostname)
    ? [{ address: url.hostname, family: isIP(url.hostname) }]
    : await lookup(url.hostname, { all: true, verbatim: true });

  if (!addresses.length) {
    throw new Error("Webhook destination has no DNS addresses.");
  }

  for (const item of addresses) {
    let parsed: ipaddr.IPv4 | ipaddr.IPv6;

    try {
      parsed = ipaddr.process(item.address);
    } catch {
      throw new Error("Webhook destination has an invalid IP address.");
    }

    if (parsed.range() !== "unicast") {
      throw new Error("Webhook destination resolves to a restricted address.");
    }
  }

  return { url, address: addresses[0]! };
}

function postWebhook(
  url: URL,
  address: { address: string; family: number },
  body: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const pinnedLookup = (
      _hostname: string,
      options: any,
      callback: any,
    ) => {
      if (options?.all) {
        callback(null, [address]);
      } else {
        callback(null, address.address, address.family);
      }
    };

    const request = httpsRequest(
      url,
      {
        method: "POST",
        headers,
        lookup: pinnedLookup,
        servername: isIP(url.hostname) ? undefined : url.hostname,
      },
      (response) => {
        let responseBody = "";
        let responseBytes = 0;
        let settled = false;

        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          reject(error);
        };

        const deadline = setTimeout(() => {
          response.destroy();
          request.destroy(new Error("Webhook request timed out."));
          fail(new Error("Webhook request timed out."));
        }, REQUEST_TIMEOUT_MS);

        response.setEncoding("utf8");

        response.on("data", (chunk: string) => {
          responseBytes += Buffer.byteLength(chunk, "utf8");

          if (responseBytes > MAX_RESPONSE_BYTES) {
            response.destroy();
            request.destroy(new Error("Webhook response exceeded the size limit."));
            fail(new Error("Webhook response exceeded the size limit."));
            return;
          }

          if (responseBody.length < MAX_RESPONSE_LENGTH) {
            responseBody += chunk.slice(
              0,
              MAX_RESPONSE_LENGTH - responseBody.length,
            );
          }
        });

        response.on("end", () => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);

          resolve({
            status: response.statusCode ?? 0,
            body: responseBody,
          });
        });

        response.on("error", fail);
      },
    );

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("Webhook request timed out."));
    });

    request.on("error", reject);
    request.end(body);
  });
}

export async function processDelivery(job: Job<WebhookJobData>) {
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
    const destination = await validateDestination(delivery.endpoint.url);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify(delivery.payload);

    const signature = createHmac("sha256", delivery.endpoint.secret)
      .update(`${timestamp}.${body}`)
      .digest("hex");

    const response = await postWebhook(
      destination.url,
      destination.address,
      body,
      {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body).toString(),
        "User-Agent": "ClientSphere-Webhooks/1.0",
        "X-ClientSphere-Event": delivery.event,
        "X-ClientSphere-Delivery": delivery.id,
        "X-ClientSphere-Timestamp": timestamp,
        "X-ClientSphere-Signature": `sha256=${signature}`,
      },
    );

    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `Destination returned HTTP ${response.status}: ${response.body}`,
      );
    }

    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "DELIVERED",
        responseStatus: response.status,
        responseBody: response.body,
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
        lastError: message.slice(0, MAX_RESPONSE_LENGTH),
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

