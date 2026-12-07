import dashboardRouter from "./routes/dashboard";
import activitiesRouter from "./routes/activities";
import workflowsRouter from "./routes/workflows";
import webhooksRouter from "./routes/webhooks";
import communicationsRouter from "./routes/communications";
import salesRouter from "./routes/sales";
import companiesRouter from "./routes/companies";
import contactsRouter from "./routes/contacts";
import leadsRouter from './routes/leads';
import importsRouter from "./routes/imports";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import healthRouter from "./routes/health";
import authRouter from "./routes/auth";
import organizationRouter from "./routes/organization";
import { requestIdMiddleware } from "./middleware/request-id";
import { errorHandler } from "./middleware/error-handler";

const app = express();

app.use(helmet());

app.use(
  cors({
    origin: process.env.WEB_ORIGIN || "http://localhost:3201",
    credentials: true,
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(requestIdMiddleware);

app.use("/health", healthRouter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/organization", organizationRouter);
app.use("/api/v1", dashboardRouter);
app.use("/api/v1/leads", leadsRouter);
app.use("/api/v1", importsRouter);
app.use("/api/v1/contacts", contactsRouter);
app.use("/api/v1/companies", companiesRouter);
app.use("/api/v1", salesRouter);
app.use("/api/v1", activitiesRouter);
app.use("/api/v1/workflows", workflowsRouter);
app.use("/api/v1/webhooks", webhooksRouter);
app.use("/api/v1/communications", communicationsRouter);


app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "The requested endpoint does not exist.",
      requestId: res.locals.requestId,
    },
  });
});

app.use(errorHandler);

export default app;
