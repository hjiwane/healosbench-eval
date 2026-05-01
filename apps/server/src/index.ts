import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { config } from "dotenv";
import { runsRouter } from "./routes/runs.js";
import { getServerEnv } from "@test-evals/env";

config();

const app = new Hono();

app.use("*", logger());
app.use("*", cors({ origin: "*" }));

app.get("/health", (c) => c.json({ ok: true, ts: new Date().toISOString() }));

app.route("/api/v1/runs", runsRouter);

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

const env = getServerEnv();
console.log(`🏥 HealOS Bench server listening on port ${env.PORT}`);

export default {
  port: env.PORT,
  fetch: app.fetch,
};
