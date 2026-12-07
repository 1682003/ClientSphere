import { URL } from "node:url";

export function redisConnection() {
  const raw = process.env.REDIS_URL;

  if (!raw) {
    throw new Error("REDIS_URL is not configured.");
  }

  const url = new URL(raw);

  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use redis:// or rediss://.");
  }

  const dbPath = url.pathname.replace("/", "");

  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username
      ? decodeURIComponent(url.username)
      : undefined,
    password: url.password
      ? decodeURIComponent(url.password)
      : undefined,
    db: dbPath ? Number(dbPath) : 0,
    maxRetriesPerRequest: null,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
  };
}
