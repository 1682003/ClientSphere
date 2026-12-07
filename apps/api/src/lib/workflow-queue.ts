import { Queue } from "bullmq";
import { redisConnection } from "./redis";

export const WORKFLOW_QUEUE_NAME = "clientsphere-workflows";

export type WorkflowJobData = {
  executionId: string;
  workflowId: string;
  organizationId: string;
};

let queue: Queue<WorkflowJobData> | undefined;

export function getWorkflowQueue() {
  if (!queue) {
    queue = new Queue<WorkflowJobData>(WORKFLOW_QUEUE_NAME, {
      connection: redisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 1000,
        },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
  }

  return queue;
}
