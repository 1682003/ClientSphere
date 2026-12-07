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
