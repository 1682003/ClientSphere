import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  createAccessToken,
  createOrganizationSlug,
  hashPassword,
  verifyPassword,
} from "../lib/auth";
import { requireAuth } from "../middleware/auth";

const router = Router();

const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(100),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(255),
  password: z.string().min(10).max(72),
});

const loginSchema = z.object({
  organizationSlug: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(72),
});

router.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Please provide valid registration details.",
        details: parsed.error.flatten(),
      },
    });
    return;
  }

  const input = parsed.data;
  const email = input.email.toLowerCase();
  const passwordHash = await hashPassword(input.password);

  try {
    const organization = await prisma.organization.create({
      data: {
        name: input.organizationName,
        slug: createOrganizationSlug(input.organizationName),
        users: {
          create: {
            name: input.name,
            email,
            passwordHash,
            role: "CRM_ADMIN",
          },
        },
      },
      include: {
        users: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
    });

    const user = organization.users[0];

    if (!user) {
      throw new Error("Organization administrator creation failed.");
    }

    const accessToken = createAccessToken({
      userId: user.id,
      organizationId: organization.id,
      role: user.role,
    });

    res.status(201).json({
      message: "Organization registered successfully.",
      accessToken,
      tokenType: "Bearer",
      expiresIn: 28800,
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
      },
      user,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      res.status(409).json({
        error: {
          code: "REGISTRATION_CONFLICT",
          message: "This organization or account already exists.",
        },
      });
      return;
    }

    throw error;
  }
});

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Please provide valid login details.",
        details: parsed.error.flatten(),
      },
    });
    return;
  }

  const input = parsed.data;
  const email = input.email.toLowerCase();

  const organization = await prisma.organization.findUnique({
    where: {
      slug: input.organizationSlug,
    },
    select: {
      id: true,
      name: true,
      slug: true,
    },
  });

  if (!organization) {
    res.status(401).json({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Invalid organization or login credentials.",
      },
    });
    return;
  }

  const user = await prisma.user.findUnique({
    where: {
      organizationId_email: {
        organizationId: organization.id,
        email,
      },
    },
  });

  if (
    !user ||
    !user.isActive ||
    !(await verifyPassword(input.password, user.passwordHash))
  ) {
    res.status(401).json({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Invalid organization or login credentials.",
      },
    });
    return;
  }

  const accessToken = createAccessToken({
    userId: user.id,
    organizationId: user.organizationId,
    role: user.role,
  });

  res.status(200).json({
    message: "Login successful.",
    accessToken,
    tokenType: "Bearer",
    expiresIn: 28800,
    organization,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  });
});

router.get("/me", requireAuth, async (_req, res) => {
  const auth = res.locals.auth as {
    userId: string;
    organizationId: string;
    role: string;
  };

  const user = await prisma.user.findFirst({
    where: {
      id: auth.userId,
      organizationId: auth.organizationId,
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });

  if (!user) {
    res.status(404).json({
      error: {
        code: "USER_NOT_FOUND",
        message: "User account not found.",
      },
    });
    return;
  }

  res.json({ user });
});

export default router;