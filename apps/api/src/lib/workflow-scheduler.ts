import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getWorkflowQueue } from "./workflow-queue";

const POLL_INTERVAL_MS = 30_000;

let schedulerTimer: ReturnType<typeof setInterval> | undefined;
let schedulerRunning = false;

async function enqueueExecution(
  workflowId: string,
  organizationId: string,
  triggerData: Record<string, unknown>,
  deduplicationKey: string,
) {
  const inserted = await prisma.workflowExecution.createMany({
    data: [{
      organizationId,
      workflowId,
      status: "QUEUED",
      triggerData: triggerData as Prisma.InputJsonValue,
      scheduledFor: new Date(),
      deduplicationKey,
    }],
    skipDuplicates: true,
  });

  if (inserted.count === 0) return;

  const execution = await prisma.workflowExecution.findUnique({
    where: { deduplicationKey },
    select: { id: true },
  });

  if (!execution) {
    throw new Error("Scheduled workflow execution was not created.");
  }
  try {
    await getWorkflowQueue().add(
      "execute-workflow",
      {
        executionId: execution.id,
        workflowId,
        organizationId,
      },
      {
        jobId: execution.id,
      },
    );
  } catch (error) {
    await prisma.workflowExecution.update({
      where: { id: execution.id },
      data: {
        status: "FAILED",
        error: error instanceof Error
          ? error.message
          : "Scheduler queue submission failed.",
        completedAt: new Date(),
      },
    });

    console.error("[workflow-scheduler] Queue error:", error);
  }
}

async function processOverdueTasks() {
  const workflows = await prisma.workflow.findMany({
    where: {
      triggerType: "TASK_OVERDUE",
      isEnabled: true,
    },
    select: {
      id: true,
      organizationId: true,
    },
  });

  const now = new Date();

  for (const workflow of workflows) {
    const tasks = await prisma.task.findMany({
      where: {
        organizationId: workflow.organizationId,
        dueDate: { lt: now },
        status: { in: ["TODO", "IN_PROGRESS"] },
      },
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        priority: true,
        dueDate: true,
        assigneeId: true,
      },
      take: 500,
    });

    for (const task of tasks) {
      await enqueueExecution(
        workflow.id,
        workflow.organizationId,
        {
          task,
          triggerType: "TASK_OVERDUE",
          detectedAt: now.toISOString(),
        },
        `overdue:${workflow.id}:${task.id}`,
      );
    }
  }
}

async function processScheduledWorkflows() {
  const workflows = await prisma.workflow.findMany({
    where: {
      triggerType: "SCHEDULED",
      isEnabled: true,
    },
    select: {
      id: true,
      organizationId: true,
      triggerConfig: true,
    },
  });

  const now = new Date();

  for (const workflow of workflows) {
    const config = workflow.triggerConfig as {
      intervalMinutes?: number;
    } | null;

    const intervalMinutes = Number(config?.intervalMinutes);

    if (
      !Number.isInteger(intervalMinutes) ||
      intervalMinutes < 1 ||
      intervalMinutes > 10080
    ) {
      continue;
    }

    const intervalMs = intervalMinutes * 60_000;
    const slot = Math.floor(now.getTime() / intervalMs);

    await enqueueExecution(
      workflow.id,
      workflow.organizationId,
      {
        triggerType: "SCHEDULED",
        scheduledAt: new Date(slot * intervalMs).toISOString(),
        intervalMinutes,
      },
      `scheduled:${workflow.id}:${slot}`,
    );
  }
}

async function schedulerTick() {
  if (schedulerRunning) return;

  schedulerRunning = true;

  try {
    await processOverdueTasks();
    await processScheduledWorkflows();
  } catch (error) {
    console.error("[workflow-scheduler] Tick failed:", error);
  } finally {
    schedulerRunning = false;
  }
}

export function startWorkflowScheduler() {
  if (schedulerTimer) return;

  console.log("ClientSphere workflow scheduler started.");

  void schedulerTick();

  schedulerTimer = setInterval(() => {
    void schedulerTick();
  }, POLL_INTERVAL_MS);
}

export function stopWorkflowScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  }
}