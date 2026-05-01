import { randomUUID } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { db, runs, caseResults } from "@test-evals/db";
import { estimateCost, getPromptHash, ZERO_SHOT_SYSTEM, FEW_SHOT_SYSTEM, COT_SYSTEM } from "@test-evals/llm";
import { getServerEnv } from "@test-evals/env";
import type { CaseResult, CompareResult, FieldScores, Model, PromptStrategy, RunSummary, SSEEvent, TokenUsage } from "@test-evals/shared";
import { EMPTY_FIELD_SCORES } from "@test-evals/shared";
import { loadDataset, type DatasetEntry } from "../lib/dataset.js";
import { extractAndEvaluate } from "./extract.service.js";
import { canReuseCachedCase, computePendingEntries } from "./workflow.service.js";

const CONCURRENCY = 5;
const RATE_LIMIT_BACKOFF_MS = 1_000;

class Semaphore {
  private available: number;
  private readonly waiters: Array<() => void> = [];
  constructor(max: number) { this.available = max; }
  async acquire(): Promise<void> {
    if (this.available > 0) { this.available--; return; }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
  }
  release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.available++;
  }
}

export async function withBackoff<T>(fn: () => Promise<T>, maxRetries = 4, baseDelayMs = RATE_LIMIT_BACKOFF_MS): Promise<T> {
  let delay = baseDelayMs;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try { return await fn(); }
    catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 429 && attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay *= 2;
        continue;
      }
      throw err;
    }
  }
  throw new Error("unreachable");
}

const listeners = new Map<string, Set<(event: SSEEvent) => void>>();
export function subscribeToRun(runId: string, listener: (event: SSEEvent) => void): () => void {
  if (!listeners.has(runId)) listeners.set(runId, new Set());
  listeners.get(runId)!.add(listener);
  return () => listeners.get(runId)?.delete(listener);
}
function broadcast(runId: string, event: SSEEvent): void {
  listeners.get(runId)?.forEach((listener) => listener(event));
}

function systemPrompt(strategy: PromptStrategy): string {
  if (strategy === "few_shot") return FEW_SHOT_SYSTEM;
  if (strategy === "cot") return COT_SYSTEM;
  return ZERO_SHOT_SYSTEM;
}

function promptHash(strategy: PromptStrategy): string {
  return getPromptHash(systemPrompt(strategy), strategy);
}

function rowToRun(row: typeof runs.$inferSelect): RunSummary {
  return {
    id: row.id,
    strategy: row.strategy as PromptStrategy,
    model: row.model as Model,
    prompt_hash: row.promptHash,
    status: row.status as RunSummary["status"],
    total_cases: row.totalCases,
    completed_cases: row.completedCases,
    aggregate_f1: row.aggregateF1 ?? 0,
    field_scores: null,
    schema_failure_count: row.schemaFailures,
    hallucination_count: row.hallucinationCount,
    tokens: {
      input: row.totalInputTokens,
      output: row.totalOutputTokens,
      cache_read: row.totalCacheReadTokens,
      cache_write: row.totalCacheWriteTokens,
    },
    cost_usd: row.totalCostUsd,
    wall_time_ms: row.wallTimeMs,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function rowToCase(row: typeof caseResults.$inferSelect): CaseResult {
  const scores = (row.scores as FieldScores | null) ?? EMPTY_FIELD_SCORES;
  const attempts = (row.attempts as CaseResult["llm_trace"] | null) ?? [];
  return {
    id: row.id,
    run_id: row.runId,
    transcript_id: row.transcriptId,
    transcript: row.transcript,
    gold: row.gold as CaseResult["gold"],
    prediction: row.prediction as CaseResult["prediction"],
    scores,
    aggregate_f1: scores ? averageScore(scores) : 0,
    schema_valid: row.schemaValid,
    hallucination_count: Array.isArray(row.hallucinations) ? row.hallucinations.length : 0,
    hallucinations: (row.hallucinations as string[] | null) ?? [],
    grounding_flags: [],
    attempt_count: attempts.length,
    llm_trace: attempts,
    tokens: {
      input: row.inputTokens,
      output: row.outputTokens,
      cache_read: row.cacheReadTokens,
      cache_write: row.cacheWriteTokens,
    },
    cost_usd: row.costUsd,
    wall_time_ms: row.wallTimeMs,
    status: row.status as CaseResult["status"],
    error: row.error ?? undefined,
    created_at: row.createdAt.toISOString(),
  };
}

function averageScore(scores: FieldScores): number {
  return (scores.chief_complaint + scores.vitals + scores.medications + scores.diagnoses + scores.plan + scores.follow_up) / 6;
}

function aggregate(results: CaseResult[]): {
  aggregate_f1: number;
  field_scores: FieldScores;
  tokens: TokenUsage;
  cost_usd: number;
  schema_failure_count: number;
  hallucination_count: number;
} {
  if (results.length === 0) {
    return {
      aggregate_f1: 0,
      field_scores: EMPTY_FIELD_SCORES,
      tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
      cost_usd: 0,
      schema_failure_count: 0,
      hallucination_count: 0,
    };
  }

  const n = results.length;
  const field_scores: FieldScores = {
    chief_complaint: results.reduce((s, r) => s + r.scores.chief_complaint, 0) / n,
    vitals: results.reduce((s, r) => s + r.scores.vitals, 0) / n,
    medications: results.reduce((s, r) => s + r.scores.medications, 0) / n,
    diagnoses: results.reduce((s, r) => s + r.scores.diagnoses, 0) / n,
    plan: results.reduce((s, r) => s + r.scores.plan, 0) / n,
    follow_up: results.reduce((s, r) => s + r.scores.follow_up, 0) / n,
    details: EMPTY_FIELD_SCORES.details,
  };

  return {
    aggregate_f1: results.reduce((s, r) => s + r.aggregate_f1, 0) / n,
    field_scores,
    tokens: results.reduce((a, r) => ({
      input: a.input + r.tokens.input,
      output: a.output + r.tokens.output,
      cache_read: a.cache_read + r.tokens.cache_read,
      cache_write: a.cache_write + r.tokens.cache_write,
    }), { input: 0, output: 0, cache_read: 0, cache_write: 0 }),
    cost_usd: results.reduce((s, r) => s + r.cost_usd, 0),
    schema_failure_count: results.filter((r) => !r.schema_valid).length,
    hallucination_count: results.reduce((s, r) => s + r.hallucination_count, 0),
  };
}

async function findCachedCase(strategy: PromptStrategy, model: Model, transcriptId: string): Promise<CaseResult | null> {
  const rows = await db
    .select({ caseRow: caseResults })
    .from(caseResults)
    .innerJoin(runs, eq(caseResults.runId, runs.id))
    .where(and(eq(runs.strategy, strategy), eq(runs.model, model), eq(caseResults.transcriptId, transcriptId), eq(caseResults.status, "done")))
    .limit(1);
  return rows[0]?.caseRow ? rowToCase(rows[0].caseRow) : null;
}

export async function startRun(strategy: PromptStrategy, model: Model = "claude-haiku-4-5-20251001", datasetFilter?: string[], force = false): Promise<{ runId: string }> {
  const env = getServerEnv();
  const dataset = await loadDataset(datasetFilter);
  const estimatedCost = estimateCost(dataset.map((item) => item.transcript.length), model);
  if (!force && estimatedCost > env.COST_CAP_USD) {
    throw new Error(`Projected cost $${estimatedCost.toFixed(4)} exceeds cap $${env.COST_CAP_USD}. Re-run with force=true to override.`);
  }

  const runId = randomUUID();
  await db.insert(runs).values({
    id: runId,
    strategy,
    model,
    promptHash: promptHash(strategy),
    datasetFilter: datasetFilter?.join(",") ?? null,
    status: "pending",
    totalCases: dataset.length,
    completedCases: 0,
  });

  void executeRun(runId, strategy, model, dataset, force);
  return { runId };
}

export async function resumeRun(runId: string): Promise<void> {
  const run = await db.query.runs.findFirst({ where: eq(runs.id, runId) });
  if (!run) throw new Error("Run not found");
  if (run.status === "completed") throw new Error("Run is already completed");
  const filter = run.datasetFilter ? run.datasetFilter.split(",").filter(Boolean) : undefined;
  const dataset = await loadDataset(filter);
  void executeRun(run.id, run.strategy as PromptStrategy, run.model as Model, dataset, false);
}

async function executeRun(runId: string, strategy: PromptStrategy, model: Model, dataset: DatasetEntry[], force: boolean): Promise<void> {
  const startedAt = Date.now();
  await db.update(runs).set({ status: "running", updatedAt: new Date() }).where(eq(runs.id, runId));

  const existingRows = await db.select().from(caseResults).where(eq(caseResults.runId, runId));
  const existing = existingRows.map(rowToCase);
  const completedIds = new Set(existing.map((r) => r.transcript_id));
  const results: CaseResult[] = [...existing];
  const semaphore = new Semaphore(CONCURRENCY);

  const pending = computePendingEntries(dataset, completedIds, force);

  async function persistResult(entry: DatasetEntry, result: CaseResult): Promise<void> {
    await db.insert(caseResults).values({
      id: result.id,
      runId,
      transcriptId: entry.id,
      transcript: entry.transcript,
      gold: entry.gold,
      prediction: result.prediction,
      scores: result.scores,
      schemaValid: result.schema_valid,
      hallucinations: result.hallucinations,
      attempts: result.llm_trace,
      inputTokens: result.tokens.input,
      outputTokens: result.tokens.output,
      cacheReadTokens: result.tokens.cache_read,
      cacheWriteTokens: result.tokens.cache_write,
      costUsd: result.cost_usd,
      wallTimeMs: result.wall_time_ms,
      error: result.error ?? null,
      status: result.status,
    });
  }

  async function updateProgress(): Promise<void> {
    const agg = aggregate(results);
    await db.update(runs).set({
      completedCases: results.length,
      aggregateF1: agg.aggregate_f1,
      totalInputTokens: agg.tokens.input,
      totalOutputTokens: agg.tokens.output,
      totalCacheReadTokens: agg.tokens.cache_read,
      totalCacheWriteTokens: agg.tokens.cache_write,
      totalCostUsd: agg.cost_usd,
      schemaFailures: agg.schema_failure_count,
      hallucinationCount: agg.hallucination_count,
      updatedAt: new Date(),
    }).where(eq(runs.id, runId));
  }

  try {
    await Promise.all(pending.map(async (entry) => {
      await semaphore.acquire();
      try {
        const cached = force ? null : await findCachedCase(strategy, model, entry.id);
        const result = canReuseCachedCase(cached, force)
          ? { ...cached, id: randomUUID(), run_id: runId, tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 }, cost_usd: 0 }
          : await withBackoff(() => extractAndEvaluate(entry, strategy, model, runId));
        await persistResult(entry, result);
        results.push(result);
        await updateProgress();
        broadcast(runId, { type: "progress", data: { transcript_id: entry.id, result } });
      } finally {
        semaphore.release();
      }
    }));

    const agg = aggregate(results);
    const [updated] = await db.update(runs).set({
      status: "completed",
      completedCases: results.length,
      aggregateF1: agg.aggregate_f1,
      totalInputTokens: agg.tokens.input,
      totalOutputTokens: agg.tokens.output,
      totalCacheReadTokens: agg.tokens.cache_read,
      totalCacheWriteTokens: agg.tokens.cache_write,
      totalCostUsd: agg.cost_usd,
      schemaFailures: agg.schema_failure_count,
      hallucinationCount: agg.hallucination_count,
      wallTimeMs: Date.now() - startedAt,
      updatedAt: new Date(),
    }).where(eq(runs.id, runId)).returning();
    broadcast(runId, { type: "complete", data: rowToRun(updated!) });
  } catch (err) {
    await db.update(runs).set({ status: "partial", updatedAt: new Date() }).where(eq(runs.id, runId));
    broadcast(runId, { type: "error", data: { message: err instanceof Error ? err.message : String(err) } });
  }
}

export async function getRuns(): Promise<RunSummary[]> {
  const rows = await db.select().from(runs).orderBy(desc(runs.createdAt));
  return rows.map(rowToRun);
}

export async function getRun(runId: string): Promise<RunSummary | null> {
  const row = await db.query.runs.findFirst({ where: eq(runs.id, runId) });
  return row ? rowToRun(row) : null;
}

export async function getRunCases(runId: string): Promise<CaseResult[]> {
  const rows = await db.select().from(caseResults).where(eq(caseResults.runId, runId));
  return rows.map(rowToCase).sort((a, b) => a.transcript_id.localeCompare(b.transcript_id));
}

export async function compareRuns(runIdA: string, runIdB: string): Promise<CompareResult> {
  const [runA, runB, casesA, casesB] = await Promise.all([getRun(runIdA), getRun(runIdB), getRunCases(runIdA), getRunCases(runIdB)]);
  if (!runA || !runB) throw new Error("Run not found");

  const fields = ["chief_complaint", "vitals", "medications", "diagnoses", "plan", "follow_up"] as const;
  const avg = (cases: CaseResult[], field: typeof fields[number]) => cases.length ? cases.reduce((s, c) => s + c.scores[field], 0) / cases.length : 0;

  const field_deltas = Object.fromEntries(fields.map((field) => [field, avg(casesA, field) - avg(casesB, field)])) as CompareResult["field_deltas"];
  const winner_per_field = Object.fromEntries(fields.map((field) => {
    const delta = field_deltas[field];
    return [field, Math.abs(delta) < 0.005 ? "tie" : delta > 0 ? "a" : "b"];
  })) as CompareResult["winner_per_field"];

  const bById = new Map(casesB.map((c) => [c.transcript_id, c]));
  const case_deltas = casesA.map((a) => {
    const b = bById.get(a.transcript_id);
    const score_b = b?.aggregate_f1 ?? 0;
    const delta = a.aggregate_f1 - score_b;
    return { transcript_id: a.transcript_id, score_a: a.aggregate_f1, score_b, delta, winner: Math.abs(delta) < 0.005 ? "tie" as const : delta > 0 ? "a" as const : "b" as const };
  });

  return { run_a: runA, run_b: runB, field_deltas, winner_per_field, case_deltas };
}
