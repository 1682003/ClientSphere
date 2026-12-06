import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import type { OrganizationRole } from "@prisma/client";

export interface AuthPayload {
  userId: string;
  organizationId: string;
  role: OrganizationRole;
}

function getJwtSecret(): string {
  const secret = process.env.AUTH_JWT_SECRET;

  if (!secret || secret.length < 64) {
    throw new Error("AUTH_JWT_SECRET must contain at least 64 characters.");
  }

  return secret;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  password: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function createAccessToken(payload: AuthPayload): string {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: "8h",
    issuer: "clientsphere-api",
    audience: "clientsphere-web",
  });
}

export function verifyAccessToken(token: string): AuthPayload {
  const decoded = jwt.verify(token, getJwtSecret(), {
    issuer: "clientsphere-api",
    audience: "clientsphere-web",
  });

  if (
    typeof decoded === "string" ||
    typeof decoded.userId !== "string" ||
    typeof decoded.organizationId !== "string" ||
    typeof decoded.role !== "string"
  ) {
    throw new Error("Invalid access token payload.");
  }

  return {
    userId: decoded.userId,
    organizationId: decoded.organizationId,
    role: decoded.role as OrganizationRole,
  };
}

export function createOrganizationSlug(name: string): string {
  const normalized = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 45);

  return `${normalized || "organization"}-${randomUUID().slice(0, 8)}`;
}