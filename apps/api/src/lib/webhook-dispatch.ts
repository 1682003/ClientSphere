import { prisma } from "./prisma";
import { getWebhookQueue } from "./webhook-queue";

export async function dispatchWebhookEvent(input: {
  organizationId: string;
  event: string;
  payload: unknown;
}) {
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      organizationId: input.organizationId,
      isActive: true,
      events: { has: input.event },
    },
    select: { id: true },
  });

  for (const endpoint of endpoints) {
    const delivery = await prisma.webhookDelivery.create({
      data: {
        organizationId: input.organizationId,
        endpointId: endpoint.id,
        event: input.event,
        payload: input.payload as object,
      },
    });

    try {
      await getWebhookQueue().add(
        "deliver",
        { deliveryId: delivery.id },
        { jobId: delivery.id },
      );
    } catch (error) {
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "FAILED",
          lastError: error instanceof Error ? error.message : "Queue unavailable",
        },
      });
    }
  }
}
