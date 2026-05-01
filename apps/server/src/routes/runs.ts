import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { STRATEGIES, MODELS } from "@test-evals/shared";
import {
  startRun,
  resumeRun,
  getRuns,
  getRun,
  getRunCases,
  compareRuns,
  subscribeToRun,
} from "../services/runner.service.js";

const runsRouter = new Hono();

// POST /api/v1/runs — start a new run
runsRouter.post(
  "/",
  zValidator(
    "json",
    z.object({
      strategy: z.enum(STRATEGIES),
      model: z.enum(MODELS).default("claude-haiku-4-5-20251001"),
      dataset_filter: z.array(z.string()).optional(),
      force: z.boolean().default(false),
    })
  ),
  async (c) => {
    const body = c.req.valid("json");
    try {
      const { runId } = await startRun(body.strategy, body.model, body.dataset_filter, body.force);
      return c.json({ run_id: runId }, 201);
    } catch (err) {
      return c.json({ error: String(err) }, 400);
    }
  }
);

// GET /api/v1/runs — list all runs
runsRouter.get("/", async (c) => {
  const rows = await getRuns();
  return c.json(rows);
});

// GET /api/v1/runs/compare/result?a=:idA&b=:idB
runsRouter.get("/compare/result", async (c) => {
  const a = c.req.query("a");
  const b = c.req.query("b");
  if (!a || !b) return c.json({ error: "Provide ?a=runId&b=runId" }, 400);
  try {
    const result = await compareRuns(a, b);
    return c.json(result);
  } catch (err) {
    return c.json({ error: String(err) }, 400);
  }
});

// GET /api/v1/runs/:id/cases — get all case results for a run
runsRouter.get("/:id/cases", async (c) => {
  const cases = await getRunCases(c.req.param("id"));
  return c.json(cases);
});

// POST /api/v1/runs/:id/resume — resume a partially-completed run
runsRouter.post("/:id/resume", async (c) => {
  try {
    await resumeRun(c.req.param("id"));
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: String(err) }, 400);
  }
});

// GET /api/v1/runs/:id/stream — SSE progress stream
runsRouter.get("/:id/stream", async (c) => {
  const runId = c.req.param("id");

  return new Response(
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        const send = (data: string) => controller.enqueue(encoder.encode(data));

        const unsubscribe = subscribeToRun(runId, (event) => {
          send(`data: ${JSON.stringify(event)}\n\n`);
          if (event.type === "complete" || event.type === "error") {
            controller.close();
          }
        });

        const heartbeat = setInterval(() => send(": ping\n\n"), 15000);
        const cleanup = () => {
          clearInterval(heartbeat);
          unsubscribe();
        };

        c.req.raw.signal.addEventListener("abort", cleanup);
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
});

// GET /api/v1/runs/:id — get run summary
runsRouter.get("/:id", async (c) => {
  const run = await getRun(c.req.param("id"));
  if (!run) return c.json({ error: "Not found" }, 404);
  return c.json(run);
});

export { runsRouter };
