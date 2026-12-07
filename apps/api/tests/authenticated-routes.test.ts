import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import request from "supertest";
import app from "../src/app";
import { prisma } from "../src/lib/prisma";
import { createAccessToken } from "../src/lib/auth";

const userId = "00000000-0000-4000-8000-000000000001";
const organizationId = "00000000-0000-4000-8000-000000000002";

let userLookup: ReturnType<typeof vi.spyOn>;

function authenticate(role: string) {
  userLookup.mockResolvedValue({
    id: userId,
    organizationId,
    role,
  } as never);

  return createAccessToken({
    userId,
    organizationId,
    role: role as never,
  });
}

function authorized(token: string) {
  return { Authorization: `Bearer ${token}` };
}

beforeEach(() => {
  userLookup = vi.spyOn(prisma.user, "findFirst");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Authenticated CRM API validation", () => {
  it("rejects an email communication without a recipient", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .post("/api/v1/communications")
      .set(authorized(token))
      .send({
        kind: "EMAIL",
        subject: "Test email",
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a calendar communication without scheduledAt", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .post("/api/v1/communications")
      .set(authorized(token))
      .send({
        kind: "CALENDAR",
        subject: "Team meeting",
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects unsupported communication filters", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .get("/api/v1/communications?kind=SMS")
      .set(authorized(token));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_KIND");
  });

  it("rejects invalid pipeline creation input", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .post("/api/v1/pipelines")
      .set(authorized(token))
      .send({ name: "X" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects invalid opportunity creation input", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .post("/api/v1/opportunities")
      .set(authorized(token))
      .send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects unsupported opportunity status filters", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .get("/api/v1/opportunities?status=INVALID")
      .set(authorized(token));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_STATUS");
  });

  it("rejects an import request with invalid rows", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .post("/api/v1/imports")
      .set(authorized(token))
      .send({
        fileName: "test.csv",
        idempotencyKey: "test-key-123",
        rows: [],
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects webhook URLs that do not use HTTPS", async () => {
    const token = authenticate("CRM_ADMIN");

    const response = await request(app)
      .post("/api/v1/webhooks")
      .set(authorized(token))
      .send({
        name: "Test webhook",
        url: "http://example.com/webhook",
        events: ["lead.created"],
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("CRM role-based access control", () => {
  it("prevents SALES_REP from creating webhook endpoints", async () => {
    const token = authenticate("SALES_REP");

    const response = await request(app)
      .post("/api/v1/webhooks")
      .set(authorized(token))
      .send({
        name: "Test webhook",
        url: "https://example.com/webhook",
        events: ["lead.created"],
      });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });

  it("prevents SALES_REP from modifying pipelines", async () => {
    const token = authenticate("SALES_REP");

    const response = await request(app)
      .patch("/api/v1/pipelines/00000000-0000-4000-8000-000000000003")
      .set(authorized(token))
      .send({ name: "Updated pipeline" });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });

  it("prevents SUPPORT_USER from creating imports", async () => {
    const token = authenticate("SUPPORT_USER");

    const response = await request(app)
      .post("/api/v1/imports")
      .set(authorized(token))
      .send({
        fileName: "test.csv",
        idempotencyKey: "test-key-123",
        rows: [{ firstName: "Test", lastName: "User" }],
      });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });
});
