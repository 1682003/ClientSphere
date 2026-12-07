import { config } from "dotenv";
import { resolve } from "node:path";

config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../../.env") });

import { Worker, type Job } from "bullmq";
import {
  ActivityType,
  type Prisma,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { redisConnection } from "../lib/redis";
import {
  startWorkflowScheduler,
  stopWorkflowScheduler,
} from "../lib/workflow-scheduler";
import { startWebhookWorker } from "./webhook.worker";
import {
  evaluateWorkflowConditions,
  type WorkflowCondition,
} from "../lib/workflow-conditions";
import {
  WORKFLOW_QUEUE_NAME,
  type WorkflowJobData,
} from "../lib/workflow-queue";

const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("CREATE_TASK"),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000).nullable().optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    dueInHours: z.number().finite().min(0).max(8760).optional(),
  }),
  z.object({
    type: z.literal("CREATE_ACTIVITY"),
    subject: z.string().trim().min(1).max(200),
    description: z.string().max(5000).nullable().optional(),
    relatedType: z.enum(["LEAD", "CONTACT", "COMPANY", "OPPORTUNITY"]).nullable().optional(),
    relatedId: z.string().uuid().nullable().optional(),
  }).refine(
    data => Boolean(data.relatedType) === Boolean(data.relatedId),
    { message: "relatedType and relatedId must be supplied together." },
  ),
]);

type WorkflowAction = z.infer<typeof actionSchema>;

const conditionsSchema = z.array(z.object({
  field: z.string().trim().min(1).max(150),
  operator: z.enum([
    "EQUALS",
    "NOT_EQUALS",
    "GREATER_THAN",
    "GREATER_THAN_OR_EQUAL",
    "LESS_THAN",
    "LESS_THAN_OR_EQUAL",
    "CONTAINS",
    "IS_SET",
  ]),
  value: z.unknown().optional(),
})).max(20);

type Transaction = Prisma.TransactionClient;

async function validateRelatedRecord(
  tx: Transaction,
  organizationId: string,
  type: string,
  id: string,
) {
  const where = { id, organizationId };

  switch (type) {
    case "LEAD":
      return Boolean(await tx.lead.findFirst({ where, select: { id: true } }));
    case "CONTACT":
      return Boolean(await tx.contact.findFirst({ where, select: { id: true } }));
    case "COMPANY":
      return Boolean(await tx.company.findFirst({ where, select: { id: true } }));
    case "OPPORTUNITY":
      return Boolean(await tx.opportunity.findFirst({ where, select: { id: true } }));
    default:
      return false;
  }
}

async function executeAction(
  tx: Transaction,
  action: WorkflowAction,
  organizationId: string,
  creatorId: string,
) {
  if (action.type === "CREATE_TASK") {
    const assigneeId = action.assigneeId ?? creatorId;

    const assignee = await tx.user.findFirst({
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
      ? new Date(Date.now() + action.dueInHours * 3_600_000)
      : null;

    const task = await tx.task.create({
      data: {
        organizationId,
        creatorId,
        assigneeId,
        title: action.title,
        description: action.description ?? null,
        priority: action.priority ?? "MEDIUM",
        dueDate,
      },
      select: { id: true, title: true, status: true },
    });

    return { type: action.type, task };
  }

  if (action.type === "CREATE_ACTIVITY") {
    if (action.relatedType && action.relatedId) {
      const valid = await validateRelatedRecord(
        tx,
        organizationId,
        action.relatedType,
        action.relatedId,
      );

      if (!valid) {
        throw new Error("Activity related record does not exist in this organization.");
      }
    }

    const activity = await tx.activity.create({
      data: {
        organizationId,
        userId: creatorId,
        type: ActivityType.NOTE,
        subject: action.subject,
        description: action.description ?? null,
        relatedType: action.relatedType ?? null,
        relatedId: action.relatedId ?? null,
      },
      select: { id: true, subject: true, type: true },
    });

    return { type: action.type, activity };
  }

  throw new Error("Unsupported workflow action.");
}

async function runActionOnce(
  executionId: string,
  actionIndex: number,
  action: WorkflowAction,
  organizationId: string,
  creatorId: string,
) {
  return prisma.$transaction(async tx => {
    // Serialize action progress for this execution.
    await tx.$queryRaw`
      SELECT "id"
      FROM "WorkflowExecution"
      WHERE "id" = ${executionId}::uuid
      FOR UPDATE
    `;

    const current = await tx.workflowExecution.findUnique({
      where: { id: executionId },
      select: { result: true },
    });

    const previous = Array.isArray(current?.result)
      ? current.result as unknown[]
      : [];

    // An earlier attempt already committed this action.
    if (actionIndex < previous.length) {
      return previous[actionIndex];
    }

    if (actionIndex !== previous.length) {
      throw new Error("Workflow action progress is inconsistent.");
    }

    // The action write and progress record commit together.
    const result = await executeAction(
      tx,
      action,
      organizationId,
      creatorId,
    );

    const updated = [...previous, result];

    await tx.workflowExecution.update({
      where: { id: executionId },
      data: { result: updated as Prisma.InputJsonValue },
    });

    return result;
  }, {
    maxWait: 10000,
    timeout: 30000,
  });
}

async function processJob(job: Job<WorkflowJobData>) {
  const { executionId, workflowId, organizationId } = job.data;

  const execution = await prisma.workflowExecution.findFirst({
    where: { id: executionId, workflowId, organizationId },
    include: { workflow: true },
  });

  if (!execution) {
    throw new Error("Workflow execution was not found.");
  }

  if (
    execution.status === "COMPLETED" ||
    execution.status === "CANCELLED"
  ) {
    return { skipped: true, status: execution.status };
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
    const parsedActions = z.array(actionSchema).min(1).max(20)
      .safeParse(execution.workflow.actions);

    if (!parsedActions.success) {
      throw new Error("Workflow contains invalid actions.");
    }

    const rawConfig = execution.workflow.triggerConfig as {
      conditions?: unknown;
    } | null;

    const parsedConditions = conditionsSchema.safeParse(
      rawConfig?.conditions ?? [],
    );

    if (!parsedConditions.success) {
      throw new Error("Workflow contains invalid trigger conditions.");
    }

    const conditions = parsedConditions.data as WorkflowCondition[];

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

      return { completed: true, skipped: true };
    }

    for (let index = 0; index < parsedActions.data.length; index++) {
      await runActionOnce(
        executionId,
        index,
        parsedActions.data[index]!,
        organizationId,
        execution.workflow.createdById,
      );
    }

    await prisma.workflowExecution.update({
      where: { id: executionId },
      data: {
        status: "COMPLETED",
        error: null,
        completedAt: new Date(),
      },
    });

    return {
      completed: true,
      actionCount: parsedActions.data.length,
    };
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
          ? error.message.slice(0, 2000)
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

worker.on("error", error => {
  console.error("Workflow worker error:", error);
});

const webhookWorker = startWebhookWorker();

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
