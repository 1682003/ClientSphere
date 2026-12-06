import type { RequestHandler } from "express";

const validRoles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
  "SUPPORT_USER",
] as const;

export type CRMRole = (typeof validRoles)[number];

export const requireRoles = (...allowedRoles: CRMRole[]): RequestHandler => {
  return (_req, res, next) => {
    const auth = res.locals.auth as {
      userId: string;
      organizationId: string;
      role: string;
    } | undefined;

    if (!auth) {
      res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication is required.",
        },
      });
      return;
    }

    if (!allowedRoles.includes(auth.role as CRMRole)) {
      res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "You do not have permission to perform this action.",
        },
      });
      return;
    }

    next();
  };
};

export const CRM_ROLES = validRoles;