#!/usr/bin/env bun
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import { config } from "dotenv";
import { DEFAULT_MODEL, MODELS, STRATEGIES, type CaseResult, type FieldScores, type Model, type PromptStrategy, type TokenUsage } from "@test-evals/shared";
import { loadDataset } from "../lib/dataset.js";
import { extractAndEvaluate } from "../services/extract.service.js";

config({ path: "apps/server/.env" });
config({ path: ".env" });

const CONCURRENCY = 5;

type CliOptions = {
  strategy: PromptStrategy;
  model: Model;
  limit?: number;
};

function readArg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const eq = args.find((arg) => arg.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function parseOptions(): CliOptions {
  const strategy = (readArg("strategy") ?? "zero_shot") as PromptStrategy;
  const model = (readArg("model") ?? DEFAULT_MODEL) as Model;
  const limitRaw = readArg("limit");
  const limit = limitRaw ? Number(limitRaw) : undefined;

  if (!STRATEGIES.includes(strategy)) {
    throw new Error(`Invalid --strategy=${strategy}. Expected one of: ${STRATEGIES.join(", ")}`);
  }
  if (!MODELS.includes(model)) {
    throw new Error(`Invalid --model=${model}. Expected one of: ${MODELS.join(", ")}`);
  }
  if (limitRaw && (!Number.isInteger(limit) || Number(limit) <= 0)) {
    throw new Error("--limit must be a positive integer");
  }

  return { strategy, model, limit };
}

async function withBackoff<T>(fn: () => Promise<T>, maxRetries = 4, baseDelayMs = 1000): Promise<T> {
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

class Semaphore {
  private available: number;
  private readonly queue: Array<() => void> = [];
  constructor(max: number) { this.available = max; }
  async acquire(): Promise<void> {
    if (this.available > 0) { this.available--; return; }
    await new Promise<void>((resolve) => this.queue.push(resolve));
  }
  release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.available++;
  }
}

function aggregate(results: CaseResult[]) {
  const n = results.length || 1;
  const field_scores = {
    chief_complaint: results.reduce((s, r) => s + r.scores.chief_complaint, 0) / n,
    vitals: results.reduce((s, r) => s + r.scores.vitals, 0) / n,
    medications: results.reduce((s, r) => s + r.scores.medications, 0) / n,
    diagnoses: results.reduce((s, r) => s + r.scores.diagnoses, 0) / n,
    plan: results.reduce((s, r) => s + r.scores.plan, 0) / n,
    follow_up: results.reduce((s, r) => s + r.scores.follow_up, 0) / n,
  } satisfies Omit<FieldScores, "details">;

  const tokens: TokenUsage = results.reduce((acc, r) => ({
    input: acc.input + r.tokens.input,
    output: acc.output + r.tokens.output,
    cache_read: acc.cache_read + r.tokens.cache_read,
    cache_write: acc.cache_write + r.tokens.cache_write,
  }), { input: 0, output: 0, cache_read: 0, cache_write: 0 });

  return {
    n: results.length,
    aggregate_f1: results.reduce((s, r) => s + r.aggregate_f1, 0) / n,
    field_scores,
    schema_failures: results.filter((r) => !r.schema_valid).length,
    hallucination_count: results.reduce((s, r) => s + r.hallucination_count, 0),
    avg_attempts: results.reduce((s, r) => s + r.attempt_count, 0) / n,
    tokens,
    cost_usd: results.reduce((s, r) => s + r.cost_usd, 0),
    wall_time_ms: results.reduce((s, r) => s + r.wall_time_ms, 0),
  };
}

function printSummary(strategy: PromptStrategy, model: Model, results: CaseResult[]): string {
  const summary = aggregate(results);
  const lines: string[] = [];
  lines.push("HEALOSBENCH RESULTS");
  lines.push(`Strategy: ${strategy} | Model: ${model} | N=${summary.n}`);
  lines.push("-".repeat(72));
  lines.push(`${"Field".padEnd(20)} ${"Score".padStart(8)}`);
  lines.push("-".repeat(30));
  for (const [field, score] of Object.entries(summary.field_scores)) {
    lines.push(`${field.padEnd(20)} ${score.toFixed(4).padStart(8)}`);
  }
  lines.push("-".repeat(30));
  lines.push(`${"AGGREGATE F1".padEnd(20)} ${summary.aggregate_f1.toFixed(4).padStart(8)}`);
  lines.push("-".repeat(72));
  lines.push(`Schema failures : ${summary.schema_failures}/${summary.n}`);
  lines.push(`Hallucinations  : ${summary.hallucination_count}`);
  lines.push(`Avg attempts    : ${summary.avg_attempts.toFixed(2)}`);
  lines.push(`Tokens          : input=${summary.tokens.input} output=${summary.tokens.output} cache_read=${summary.tokens.cache_read} cache_write=${summary.tokens.cache_write}`);
  lines.push(`Total cost      : $${summary.cost_usd.toFixed(6)}`);
  lines.push("-".repeat(72));
  return lines.join("\n");
}

async function runEval(): Promise<void> {
  const { strategy, model, limit } = parseOptions();
  const startedAt = Date.now();
  let dataset = await loadDataset();
  if (limit) dataset = dataset.slice(0, limit);

  const runId = randomUUID();
  const semaphore = new Semaphore(CONCURRENCY);
  const results: CaseResult[] = [];
  let completed = 0;

  console.log("\n🏥 HealOS Bench CLI Eval");
  console.log(`Strategy    : ${strategy}`);
  console.log(`Model       : ${model}`);
  console.log(`Cases       : ${dataset.length}`);
  console.log(`Concurrency : ${CONCURRENCY}\n`);

  await Promise.all(dataset.map(async (entry) => {
    await semaphore.acquire();
    try {
      const result = await withBackoff(() => extractAndEvaluate(entry, strategy, model, runId));
      results.push(result);
      completed++;
      const progress = Math.floor((completed / dataset.length) * 20);
      const bar = "█".repeat(progress).padEnd(20, "░");
      process.stdout.write(`\r[${bar}] ${completed}/${dataset.length} ${entry.id} F1=${result.aggregate_f1.toFixed(3)}`);
    } finally {
      semaphore.release();
    }
  }));

  results.sort((a, b) => a.transcript_id.localeCompare(b.transcript_id));
  const text = printSummary(strategy, model, results);
  const summary = aggregate(results);
  const payload = { run_id: runId, strategy, model, started_at: new Date(startedAt).toISOString(), finished_at: new Date().toISOString(), summary, results };

  await mkdir("results", { recursive: true });
  await writeFile(join("results", `${strategy}.json`), JSON.stringify(payload, null, 2));
  await writeFile(join("results", `${strategy}.txt`), `${text}\n`);

  console.log("\n\n" + text);
  console.log(`\nSaved results/${strategy}.json and results/${strategy}.txt`);
}

runEval().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
