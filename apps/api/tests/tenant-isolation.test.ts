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
const otherRecordId = "00000000-0000-4000-8000-000000000003";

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

describe("CRM tenant isolation", () => {
  it("scopes lead detail lookup to the authenticated organization", async () => {
    const token = authenticate("CRM_ADMIN");

    const lookup = vi.spyOn(prisma.lead, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .get(`/api/v1/leads/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
        }),
      }),
    );
  });

  it("restricts SALES_REP lead detail lookup to their own records", async () => {
    const token = authenticate("SALES_REP");

    const lookup = vi.spyOn(prisma.lead, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .get(`/api/v1/leads/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
          ownerId: userId,
        }),
      }),
    );
  });

  it("scopes contact detail lookup to organization and SALES_REP ownership", async () => {
    const token = authenticate("SALES_REP");

    const lookup = vi.spyOn(prisma.contact, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .get(`/api/v1/contacts/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
          ownerId: userId,
        }),
      }),
    );
  });

  it("scopes company detail lookup to organization and SALES_REP ownership", async () => {
    const token = authenticate("SALES_REP");

    const lookup = vi.spyOn(prisma.company, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .get(`/api/v1/companies/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
          ownerId: userId,
        }),
      }),
    );
  });

  it("scopes pipeline detail lookup to the authenticated organization", async () => {
    const token = authenticate("CRM_ADMIN");

    const lookup = vi.spyOn(prisma.pipeline, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .get(`/api/v1/pipelines/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: otherRecordId,
          organizationId,
        },
      }),
    );
  });

  it("scopes opportunity detail lookup to organization and SALES_REP visibility", async () => {
    const token = authenticate("SALES_REP");

    const lookup = vi.spyOn(prisma.opportunity, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .get(`/api/v1/opportunities/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
          OR: [
            { ownerId: userId },
            { teamMembers: { some: { userId } } },
          ],
        }),
      }),
    );
  });
});

describe("CRM cross-organization deletion protection", () => {
  it("does not delete a lead outside the authenticated organization", async () => {
    const token = authenticate("CRM_ADMIN");

    const lookup = vi.spyOn(prisma.lead, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .delete(`/api/v1/leads/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: otherRecordId,
          organizationId,
        },
      }),
    );
  });

  it("does not delete a contact outside the authenticated organization", async () => {
    const token = authenticate("CRM_ADMIN");

    const lookup = vi.spyOn(prisma.contact, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .delete(`/api/v1/contacts/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
        }),
      }),
    );
  });

  it("does not delete a company outside the authenticated organization", async () => {
    const token = authenticate("CRM_ADMIN");

    const lookup = vi.spyOn(prisma.company, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .delete(`/api/v1/companies/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
        }),
      }),
    );
  });

  it("does not delete an opportunity outside the authenticated organization", async () => {
    const token = authenticate("CRM_ADMIN");

    const lookup = vi.spyOn(prisma.opportunity, "findFirst")
      .mockResolvedValue(null as never);

    const response = await request(app)
      .delete(`/api/v1/opportunities/${otherRecordId}`)
      .set(authorized(token));

    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: otherRecordId,
          organizationId,
        }),
      }),
    );
  });
});
