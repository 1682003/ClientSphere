import express from "express";
import cors from "cors";
import helmet from "helmet";
import "dotenv/config";

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN || "http://localhost:3201" }));
app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "clientsphere-api" });
});

const port = Number(process.env.API_PORT || 4201);

app.listen(port, () => {
  console.log(`ClientSphere API listening on port ${port}`);
});
