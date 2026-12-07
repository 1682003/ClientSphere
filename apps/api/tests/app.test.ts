import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";

describe("ClientSphere API", () => {
  it("returns API liveness status", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
    expect(response.body.service).toBe("clientsphere-api");
  });

  it("returns database readiness status", async () => {
    const response = await request(app).get("/health/ready");

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ready");
    expect(response.body.dependencies.postgres).toBe("connected");
  });

  it("rejects login with invalid input", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "invalid-email" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects unauthenticated lead requests", async () => {
    const response = await request(app).get("/api/v1/leads");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects invalid bearer tokens", async () => {
    const response = await request(app)
      .get("/api/v1/leads")
      .set("Authorization", "Bearer invalid-token");

    expect(response.status).toBe(401);
  });

  it("returns 404 for unknown routes", async () => {
    const response = await request(app).get("/api/v1/non-existent-route");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});

describe("Protected CRM module routes", () => {
  const protectedRoutes = [
    ["GET", "/api/v1/pipelines"],
    ["POST", "/api/v1/pipelines"],
    ["GET", "/api/v1/pipelines/00000000-0000-4000-8000-000000000001"],
    ["PATCH", "/api/v1/pipelines/00000000-0000-4000-8000-000000000001"],
    ["DELETE", "/api/v1/pipelines/00000000-0000-4000-8000-000000000001"],

    ["POST", "/api/v1/pipelines/00000000-0000-4000-8000-000000000001/stages"],
    ["PATCH", "/api/v1/pipelines/00000000-0000-4000-8000-000000000001/stages/00000000-0000-4000-8000-000000000002"],
    ["DELETE", "/api/v1/pipelines/00000000-0000-4000-8000-000000000001/stages/00000000-0000-4000-8000-000000000002"],

    ["POST", "/api/v1/opportunities"],
    ["GET", "/api/v1/opportunities"],
    ["GET", "/api/v1/opportunities/00000000-0000-4000-8000-000000000001"],
    ["PATCH", "/api/v1/opportunities/00000000-0000-4000-8000-000000000001"],
    ["DELETE", "/api/v1/opportunities/00000000-0000-4000-8000-000000000001"],

    ["GET", "/api/v1/opportunities/00000000-0000-4000-8000-000000000001/team"],
    ["POST", "/api/v1/opportunities/00000000-0000-4000-8000-000000000001/team"],
    ["DELETE", "/api/v1/opportunities/00000000-0000-4000-8000-000000000001/team/00000000-0000-4000-8000-000000000002"],

    ["GET", "/api/v1/communications"],
    ["POST", "/api/v1/communications"],
    ["GET", "/api/v1/communications/00000000-0000-4000-8000-000000000001"],

    ["GET", "/api/v1/webhooks"],
    ["POST", "/api/v1/webhooks"],
    ["GET", "/api/v1/webhooks/00000000-0000-4000-8000-000000000001/deliveries"],
    ["POST", "/api/v1/webhooks/00000000-0000-4000-8000-000000000001/retry/00000000-0000-4000-8000-000000000002"],
    ["PATCH", "/api/v1/webhooks/00000000-0000-4000-8000-000000000001"],
    ["DELETE", "/api/v1/webhooks/00000000-0000-4000-8000-000000000001"],

    ["GET", "/api/v1/imports"],
    ["POST", "/api/v1/imports"],
    ["GET", "/api/v1/imports/00000000-0000-4000-8000-000000000001"]
  ] as const;

  it.each(protectedRoutes)(
    "%s %s rejects unauthenticated access",
    async (method, route) => {
      const response = await request(app)[method.toLowerCase() as "get"](
        route
      );

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("UNAUTHORIZED");
    }
  );
});
