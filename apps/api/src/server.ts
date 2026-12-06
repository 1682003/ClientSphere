import { config } from "dotenv";
import { resolve } from "node:path";

// Load the root environment file.
// Supports execution from either the monorepo root or apps/api.
config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../../.env") });

import app from "./app";
import { prisma } from "./lib/prisma";

const port = Number(process.env.API_PORT || 4201);

let shuttingDown = false;

async function startServer() {
  try {
    await prisma.$connect();

    console.log("PostgreSQL connection established.");

    const server = app.listen(port, () => {
      console.log(`ClientSphere API listening on port ${port}`);
    });

    const shutdown = (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;

      console.log(`${signal} received. Starting graceful shutdown.`);

      server.close(async (error) => {
        try {
          await prisma.$disconnect();

          if (error) {
            console.error("HTTP server shutdown error:", error);
            process.exitCode = 1;
          } else {
            console.log("ClientSphere API stopped cleanly.");
          }
        } catch (disconnectError) {
          console.error("Database disconnect error:", disconnectError);
          process.exitCode = 1;
        }
      });

      setTimeout(() => {
        console.error("Graceful shutdown timed out.");
        process.exit(1);
      }, 10000).unref();
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error("ClientSphere API startup failed:", error);
    await prisma.$disconnect().catch(() => undefined);
    process.exitCode = 1;
  }
}

void startServer();