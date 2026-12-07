import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getWorkflowQueue } from "./workflow-queue";

type WorkflowTriggerInput = {
  organizationId: string;
  triggerType: "LEAD_CREATED" | "LEAD_UPDATED" | "OPPORTUNITY_STAGE_CHANGED";
  triggerData: Record<string, unknown>;
};

export async function dispatchWorkflowTrigger(input: WorkflowTriggerInput) {
  try {
    const workflows = await prisma.workflow.findMany({
      where: {
        organizationId: input.organizationId,
        triggerType: input.triggerType,
        isEnabled: true,
      },
      select: { id: true, triggerConfig: true },
    });

    for (const workflow of workflows) {
      const delayMs = Math.max(
  0,
  Number((workflow.triggerConfig as { delayMinutes?: number } | null)?.delayMinutes ?? 0) * 60 * 1000,
);

const scheduledFor = delayMs > 0
  ? new Date(Date.now() + delayMs)
  : null;
      const execution = await prisma.workflowExecution.create({
        data: {
  organizationId: input.organizationId,
  workflowId: workflow.id,
  status: "QUEUED",
  scheduledFor,
  triggerData: input.triggerData as Prisma.InputJsonValue,
},
      });

      try {
        await getWorkflowQueue().add(
          "execute-workflow",
          {
            executionId: execution.id,
            workflowId: workflow.id,
            organizationId: input.organizationId,
          },
          {
  jobId: execution.id,
  delay: delayMs,
},
        );
      } catch (error) {
        await prisma.workflowExecution.update({
          where: { id: execution.id },
          data: {
            status: "FAILED",
            error: error instanceof Error ? error.message : "Unable to enqueue workflow.",
            completedAt: new Date(),
          },
        });
        console.error("[workflow-trigger] Queue failure:", error);
      }
    }
  } catch (error) {
    console.error("[workflow-trigger] Dispatch failure:", error);
  }
}
