import { prisma } from "./prisma";
import { getWebhookQueue } from "./webhook-queue";

export async function dispatchWebhookEvent(input: {
  organizationId: string;
  event: string;
  payload: unknown;
}) {
  try {
    const endpoints = await prisma.webhookEndpoint.findMany({
      where: {
        organizationId: input.organizationId,
        isActive: true,
        events: { has: input.event },
      },
      select: { id: true },
    });

    for (const endpoint of endpoints) {
      let deliveryId: string | undefined;

      try {
        const delivery = await prisma.webhookDelivery.create({
          data: {
            organizationId: input.organizationId,
            endpointId: endpoint.id,
            event: input.event,
            payload: input.payload as object,
          },
        });

        deliveryId = delivery.id;

        await getWebhookQueue().add(
          "deliver",
          { deliveryId },
          { jobId: deliveryId },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "Webhook dispatch failed.";

        if (deliveryId) {
          try {
            await prisma.webhookDelivery.update({
              where: { id: deliveryId },
              data: { status: "FAILED", lastError: message.slice(0, 2000) },
            });
          } catch (updateError) {
            console.error("Could not record webhook dispatch failure:", updateError);
          }
        }

        console.error("Webhook dispatch failed:", input.event, message);
      }
    }
  } catch (error) {
    console.error(
      "Webhook lookup failed:",
      input.event,
      error instanceof Error ? error.message : error,
    );
  }
}
