import { Queue } from "bullmq";
import { redisConnection } from "./redis";

export const WEBHOOK_QUEUE_NAME = "clientsphere-webhooks";

export type WebhookJobData = {
  deliveryId: string;
};

let queue: Queue<WebhookJobData> | undefined;

export function getWebhookQueue() {
  if (!queue) {
    queue = new Queue<WebhookJobData>(WEBHOOK_QUEUE_NAME, {
      connection: redisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 2000,
      },
    });
  }
  return queue;
}
