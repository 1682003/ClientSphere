import type { UUID } from "./common";

export type OrganizationRole =
  | "CRM_ADMIN"
  | "SALES_MANAGER"
  | "SALES_REP"
  | "MARKETING_USER"
  | "SUPPORT_USER";

export interface AuthenticatedUser {
  id: UUID;
  organizationId: UUID;
  email: string;
  role: OrganizationRole;
  teamIds: UUID[];
}

export interface RequestContext {
  requestId: string;
  userId?: UUID;
  organizationId?: UUID;
  teamIds?: UUID[];
}

export type Permission =
  | "leads:read"
  | "leads:create"
  | "leads:update"
  | "leads:delete"
  | "contacts:read"
  | "contacts:create"
  | "contacts:update"
  | "contacts:delete"
  | "companies:read"
  | "companies:create"
  | "companies:update"
  | "companies:delete"
  | "opportunities:read"
  | "opportunities:create"
  | "opportunities:update"
  | "opportunities:delete"
  | "users:manage"
  | "settings:manage"
  | "reports:read";