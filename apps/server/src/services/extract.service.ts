import type { CaseResult, ClinicalExtraction, Model, PromptStrategy } from "@test-evals/shared";
import { EMPTY_FIELD_SCORES } from "@test-evals/shared";
import { extractClinicalData } from "@test-evals/llm";
import { detectHallucinations, emptyEvaluation, evaluateExtraction } from "./evaluate.service.js";
import { v4 as uuidv4 } from "uuid";
import type { DatasetEntry } from "../lib/dataset.js";

export async function runCase(params: {
  runId: string;
  transcriptId: string;
  transcript: string;
  gold: ClinicalExtraction;
  strategy: PromptStrategy;
  model: Model;
}): Promise<CaseResult> {
  const startedAt = Date.now();
  const id = uuidv4();

  try {
    const extracted = await extractClinicalData(params.transcript, params.strategy, params.model);
    const prediction = extracted.schemaValid ? extracted.extraction : null;
    const evaluation = prediction ? evaluateExtraction(prediction, params.gold, params.transcript) : emptyEvaluation();
    const groundingFlags = prediction ? detectHallucinations(prediction, params.transcript) : [];
    const hallucinations = groundingFlags.filter((f) => !f.grounded).map((f) => `${f.field}: ${f.value}`);

    return {
      id,
      run_id: params.runId,
      transcript_id: params.transcriptId,
      transcript: params.transcript,
      gold: params.gold,
      prediction,
      scores: evaluation.scores,
      aggregate_f1: evaluation.aggregate_f1,
      schema_valid: extracted.schemaValid,
      hallucination_count: hallucinations.length,
      hallucinations,
      grounding_flags: groundingFlags,
      attempt_count: extracted.attempts.length,
      llm_trace: extracted.attempts,
      tokens: extracted.tokens,
      cost_usd: extracted.costUsd,
      wall_time_ms: Date.now() - startedAt,
      status: "done",
    };
  } catch (err) {
    if ((err as { status?: number })?.status === 429) throw err;
    const error = err instanceof Error ? err.message : String(err);
    return {
      id,
      run_id: params.runId,
      transcript_id: params.transcriptId,
      transcript: params.transcript,
      gold: params.gold,
      prediction: null,
      scores: EMPTY_FIELD_SCORES,
      aggregate_f1: 0,
      schema_valid: false,
      hallucination_count: 0,
      hallucinations: [],
      grounding_flags: [],
      attempt_count: 0,
      llm_trace: [],
      tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
      cost_usd: 0,
      wall_time_ms: Date.now() - startedAt,
      status: "error",
      error,
    };
  }
}

export async function extractAndEvaluate(entry: DatasetEntry, strategy: PromptStrategy, model: Model, runId: string): Promise<CaseResult> {
  return runCase({
    runId,
    transcriptId: entry.id,
    transcript: entry.transcript,
    gold: entry.gold,
    strategy,
    model,
  });
}
