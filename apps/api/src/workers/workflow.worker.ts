import { config } from "dotenv";
import { resolve } from "node:path";
import {
  startWorkflowScheduler,
  stopWorkflowScheduler,
} from "../lib/workflow-scheduler";
config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../../.env") });

import { Worker, type Job } from "bullmq";
import {
  ActivityType,
  TaskPriority,
  type Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { redisConnection } from "../lib/redis";
import { startWebhookWorker } from "./webhook.worker";
import { evaluateWorkflowConditions, type WorkflowCondition } from "../lib/workflow-conditions";
import {
  WORKFLOW_QUEUE_NAME,
  type WorkflowJobData,
} from "../lib/workflow-queue";

type CreateTaskAction = {
  type: "CREATE_TASK";
  title: string;
  description?: string | null;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  assigneeId?: string | null;
  dueInHours?: number;
};

type CreateActivityAction = {
  type: "CREATE_ACTIVITY";
  subject: string;
  description?: string | null;
  relatedType?: "LEAD" | "CONTACT" | "COMPANY" | "OPPORTUNITY" | null;
  relatedId?: string | null;
};

type WorkflowAction = CreateTaskAction | CreateActivityAction;

async function validateRelatedRecord(
  organizationId: string,
  type: string,
  id: string,
) {
  const where = { id, organizationId };

  switch (type) {
    case "LEAD":
      return Boolean(await prisma.lead.findFirst({ where, select: { id: true } }));
    case "CONTACT":
      return Boolean(await prisma.contact.findFirst({ where, select: { id: true } }));
    case "COMPANY":
      return Boolean(await prisma.company.findFirst({ where, select: { id: true } }));
    case "OPPORTUNITY":
      return Boolean(await prisma.opportunity.findFirst({ where, select: { id: true } }));
    default:
      return false;
  }
}

async function executeAction(
  action: WorkflowAction,
  organizationId: string,
  creatorId: string,
) {
  if (action.type === "CREATE_TASK") {
    const assigneeId = action.assigneeId ?? creatorId;

    const assignee = await prisma.user.findFirst({
      where: {
        id: assigneeId,
        organizationId,
        isActive: true,
      },
      select: { id: true },
    });

    if (!assignee) {
      throw new Error("Task assignee is not an active member of this organization.");
    }

    const dueDate = action.dueInHours !== undefined
      ? new Date(Date.now() + action.dueInHours * 60 * 60 * 1000)
      : null;

    const task = await prisma.task.create({
      data: {
        organizationId,
        creatorId,
        assigneeId,
        title: action.title,
        description: action.description ?? null,
        priority: (action.priority ?? "MEDIUM") as TaskPriority,
        dueDate,
      },
      select: {
        id: true,
        title: true,
        status: true,
      },
    });

    return { type: action.type, task };
  }

  if (action.type === "CREATE_ACTIVITY") {
    if (Boolean(action.relatedType) !== Boolean(action.relatedId)) {
      throw new Error("Activity relatedType and relatedId must be provided together.");
    }

    if (action.relatedType && action.relatedId) {
      const valid = await validateRelatedRecord(
        organizationId,
        action.relatedType,
        action.relatedId,
      );

      if (!valid) {
        throw new Error("Activity related record does not exist in this organization.");
      }
    }

    const activity = await prisma.activity.create({
      data: {
        organizationId,
        userId: creatorId,
        type: ActivityType.NOTE,
        subject: action.subject,
        description: action.description ?? null,
        relatedType: action.relatedType ?? null,
        relatedId: action.relatedId ?? null,
      },
      select: {
        id: true,
        subject: true,
        type: true,
      },
    });

    return { type: action.type, activity };
  }

  throw new Error("Unsupported workflow action.");
}

async function processJob(job: Job<WorkflowJobData>) {
  const { executionId, workflowId, organizationId } = job.data;

  const execution = await prisma.workflowExecution.findFirst({
    where: {
      id: executionId,
      workflowId,
      organizationId,
    },
    include: {
      workflow: true,
    },
  });

  if (!execution) {
    throw new Error("Workflow execution was not found.");
  }

  if (!execution.workflow.isEnabled) {
    await prisma.workflowExecution.update({
      where: { id: executionId },
      data: {
        status: "CANCELLED",
        error: "Workflow was disabled before execution.",
        completedAt: new Date(),
      },
    });

    return { skipped: true };
  }

  await prisma.workflowExecution.update({
    where: { id: executionId },
    data: {
      status: "RUNNING",
      attempts: job.attemptsMade + 1,
      startedAt: new Date(),
      error: null,
    },
  });

  try {
    const actions = execution.workflow.actions as unknown as WorkflowAction[];

    if (!Array.isArray(actions) || actions.length === 0 || actions.length > 20) {
      throw new Error("Workflow contains invalid actions.");
    }

    const triggerConfig = execution.workflow.triggerConfig as {
      conditions?: WorkflowCondition[];
    } | null;

    const conditions = triggerConfig?.conditions ?? [];

    if (!evaluateWorkflowConditions(execution.triggerData, conditions)) {
      await prisma.workflowExecution.update({
        where: { id: executionId },
        data: {
          status: "COMPLETED",
          result: [{ skipped: true, reason: "Workflow conditions were not satisfied." }],
          error: null,
          completedAt: new Date(),
        },
      });

      return { completed: true, skipped: true, reason: "Conditions not satisfied." };
    }

    const results: unknown[] = [];

    for (const action of actions) {
      if (!action || typeof action !== "object" || !("type" in action)) {
        throw new Error("Workflow contains a malformed action.");
      }

      results.push(
        await executeAction(
          action,
          organizationId,
          execution.workflow.createdById,
        ),
      );
    }

    await prisma.workflowExecution.update({
      where: { id: executionId },
      data: {
        status: "COMPLETED",
        result: results as Prisma.InputJsonValue,
        error: null,
        completedAt: new Date(),
      },
    });

    return { completed: true, actionCount: results.length };
    } catch (error) {
    const attempts = job.attemptsMade + 1;
    const maxAttempts = Number(job.opts.attempts ?? 1);
    const willRetry = attempts < maxAttempts;

    await prisma.workflowExecution.update({
      where: { id: executionId },
      data: {
        status: willRetry ? "QUEUED" : "FAILED",
        attempts,
        error: error instanceof Error
          ? error.message
          : "Workflow execution failed.",
        completedAt: willRetry ? null : new Date(),
      },
    });

    throw error;
  }
}

const worker = new Worker<WorkflowJobData>(
  WORKFLOW_QUEUE_NAME,
  processJob,
  {
    connection: redisConnection(),
    concurrency: 5,
  },
);

worker.on("completed", (job, result) => {
  console.log("Workflow completed:", job.id, result);
});

worker.on("failed", (job, error) => {
  console.error("Workflow job failed:", job?.id, error.message);
});

worker.on("error", (error) => {
  console.error("Workflow worker error:", error);
});

async function shutdown(signal: string) {
  console.log(`${signal} received. Closing workflow worker.`);
  stopWorkflowScheduler();
  await worker.close();
  await webhookWorker.close();
  await prisma.$disconnect();

  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
console.log("ClientSphere workflow worker started.");

startWorkflowScheduler();
const webhookWorker = startWebhookWorker();