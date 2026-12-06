import { Router } from "express";
import { prisma } from "../lib/prisma";

const router = Router();

// Liveness: confirms that the API process is responding.
router.get("/", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "clientsphere-api",
    timestamp: new Date().toISOString(),
  });
});

// Readiness: confirms that PostgreSQL is reachable.
router.get("/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      status: "ready",
      service: "clientsphere-api",
      dependencies: {
        postgres: "connected",
      },
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      status: "not_ready",
      service: "clientsphere-api",
      dependencies: {
        postgres: "unavailable",
      },
      timestamp: new Date().toISOString(),
    });
  }
});

export default router;