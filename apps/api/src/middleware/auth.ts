import type { RequestHandler } from "express";
import { prisma } from "../lib/prisma";
import { verifyAccessToken } from "../lib/auth";

export interface AuthenticatedUser {
  userId: string;
  organizationId: string;
  role: string;
}

export const requireAuth: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const authorization = req.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
      res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication is required.",
        },
      });
      return;
    }

    const token = authorization.slice(7);
    const payload = verifyAccessToken(token);

    const user = await prisma.user.findFirst({
      where: {
        id: payload.userId,
        organizationId: payload.organizationId,
        isActive: true,
      },
      select: {
        id: true,
        organizationId: true,
        role: true,
      },
    });

    if (!user) {
      res.status(401).json({
        error: {
          code: "INVALID_SESSION",
          message: "User account is inactive or no longer available.",
        },
      });
      return;
    }

    res.locals.auth = {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
    } satisfies AuthenticatedUser;

    next();
  } catch {
    res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "Your session is invalid or expired.",
      },
    });
  }
};