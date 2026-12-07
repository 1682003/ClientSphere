import { EventEmitter } from "node:events";
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  lookup: vi.fn(),
  request: vi.fn(),
}));

vi.mock("../src/lib/prisma", () => ({
  prisma: {
    webhookDelivery: {
      findUnique: mocks.findUnique,
      update: mocks.update,
    },
  },
}));

vi.mock("node:dns/promises", () => ({
  lookup: mocks.lookup,
}));

vi.mock("node:https", () => ({
  request: mocks.request,
}));

vi.mock("../src/lib/redis", () => ({
  redisConnection: vi.fn(),
}));

vi.mock("bullmq", () => ({
  Worker: class {
    on() { return this; }
  },
}));

import { processDelivery } from "../src/workers/webhook.worker";

const secret = "test-webhook-secret";
const delivery = {
  id: "delivery-test-001",
  event: "lead.created",
  payload: { id: "lead-001", name: "Test Lead" },
  endpoint: {
    id: "endpoint-test-001",
    url: "https://hooks.example.com/events",
    secret,
    isActive: true,
  },
};

function makeJob(attemptsMade = 0) {
  return {
    data: { deliveryId: delivery.id },
    attemptsMade,
    opts: { attempts: 5 },
  } as any;
}

function mockSuccessfulRequest(statusCode = 200, responseBody = '{"ok":true}') {
  mocks.request.mockImplementation((_url: unknown, options: any, callback: any) => {
    const request = new EventEmitter() as any;
    request.setTimeout = vi.fn();
    request.destroy = vi.fn();
    request.end = vi.fn((body: string) => {
      const response = new EventEmitter() as any;
      response.statusCode = statusCode;
      response.setEncoding = vi.fn();
      response.destroy = vi.fn();

      callback(response);

      response.emit("data", responseBody);
      response.emit("end");

      request.sentBody = body;
      request.requestOptions = options;
    });

    return request;
  });
}

describe("Webhook delivery processing", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.findUnique.mockResolvedValue(delivery);
    mocks.update.mockResolvedValue({});
    mocks.lookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
    ]);

    mockSuccessfulRequest();
  });

  it("sends the event and marks delivery as DELIVERED", async () => {
    const result = await processDelivery(makeJob());

    expect(result).toEqual({ delivered: true, status: 200 });

    const updates = mocks.update.mock.calls.map(call => call[0].data);

    expect(updates[0].status).toBe("DELIVERING");
    expect(updates[1].status).toBe("DELIVERED");
    expect(updates[1].responseStatus).toBe(200);
    expect(updates[1].responseBody).toBe('{"ok":true}');
    expect(updates[1].deliveredAt).toBeInstanceOf(Date);
  });

  it("sends event metadata and a valid HMAC signature", async () => {
    await processDelivery(makeJob());

    const request = mocks.request.mock.results[0].value;
    const options = request.requestOptions;
    const body = request.sentBody;
    const timestamp = options.headers["X-ClientSphere-Timestamp"];

    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${body}`)
      .digest("hex");

    expect(options.method).toBe("POST");
    expect(options.headers["X-ClientSphere-Event"]).toBe("lead.created");
    expect(options.headers["X-ClientSphere-Delivery"]).toBe(delivery.id);
    expect(options.headers["X-ClientSphere-Signature"]).toBe(`sha256=${expected}`);
    expect(options.lookup).toBeTypeOf("function");
    expect(body).toContain("Test Lead");
  });

  it("pins the outgoing request to the validated DNS address", async () => {
    await processDelivery(makeJob());

    const options = mocks.request.mock.results[0].value.requestOptions;
    const pinnedLookup = options.lookup;

    const callback = vi.fn();
    pinnedLookup("hooks.example.com", {}, callback);

    expect(callback).toHaveBeenCalledWith(null, "8.8.8.8", 4);
  });

  it("retries unsuccessful HTTP responses", async () => {
    mockSuccessfulRequest(503, "service unavailable");

    await expect(processDelivery(makeJob())).rejects.toThrow(
      /HTTP 503/,
    );

    const lastUpdate = mocks.update.mock.calls.at(-1)?.[0].data;

    expect(lastUpdate.status).toBe("PENDING");
    expect(lastUpdate.lastError).toContain("HTTP 503");
  });

  it("marks delivery FAILED on its final attempt", async () => {
    mockSuccessfulRequest(500, "server error");

    await expect(processDelivery(makeJob(4))).rejects.toThrow(
      /HTTP 500/,
    );

    const lastUpdate = mocks.update.mock.calls.at(-1)?.[0].data;

    expect(lastUpdate.status).toBe("FAILED");
  });

  it("limits stored response body to 2000 characters", async () => {
    mockSuccessfulRequest(200, "X".repeat(10000));

    await processDelivery(makeJob());

    const lastUpdate = mocks.update.mock.calls.at(-1)?.[0].data;

    expect(lastUpdate.status).toBe("DELIVERED");
    expect(lastUpdate.responseBody.length).toBe(2000);
  });

  it("records DNS resolution failures and allows retry", async () => {
    mocks.lookup.mockRejectedValue(new Error("DNS resolution failed"));

    await expect(processDelivery(makeJob())).rejects.toThrow(
      /DNS resolution failed/,
    );

    const lastUpdate = mocks.update.mock.calls.at(-1)?.[0].data;

    expect(lastUpdate.status).toBe("PENDING");
    expect(lastUpdate.lastError).toContain("DNS resolution failed");
  });
  it("skips inactive webhook endpoints", async () => {
    mocks.findUnique.mockResolvedValue({
      ...delivery,
      endpoint: { ...delivery.endpoint, isActive: false },
    });

    const result = await processDelivery(makeJob());

    expect(result).toEqual({ skipped: true });
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("skips missing deliveries", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const result = await processDelivery(makeJob());

    expect(result).toEqual({ skipped: true });
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
