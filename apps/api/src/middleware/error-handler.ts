import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (
  error,
  req,
  res,
  _next
) => {
  const requestId = res.locals.requestId as string | undefined;

  console.error(
    JSON.stringify({
      level: "error",
      message: error instanceof Error ? error.message : "Unknown error",
      requestId,
      method: req.method,
      path: req.originalUrl,
      timestamp: new Date().toISOString(),
    })
  );

  if (res.headersSent) return;

  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred.",
      requestId,
    },
  });
};