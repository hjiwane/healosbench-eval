import { z } from "zod";

// ── Supported strategies/models ──────────────────────────────────────────────

export const STRATEGIES = ["zero_shot", "few_shot", "cot"] as const;
export type Strategy = (typeof STRATEGIES)[number];
export type PromptStrategy = Strategy;

export const MODELS = ["claude-haiku-4-5-20251001"] as const;
export type Model = (typeof MODELS)[number];
export type ModelId = Model;

export const DEFAULT_MODEL: Model = "claude-haiku-4-5-20251001";

// ── Clinical extraction schema/types ─────────────────────────────────────────

export const ClinicalExtractionSchema = z.object({
  chief_complaint: z.string(),
  vitals: z.object({
    bp: z.string().nullable(),
    hr: z.number().nullable(),
    temp_f: z.number().nullable(),
    spo2: z.number().nullable(),
  }),
  medications: z.array(
    z.object({
      name: z.string(),
      dose: z.string().nullable(),
      frequency: z.string().nullable(),
      route: z.string().nullable(),
    })
  ),
  diagnoses: z.array(
    z.object({
      description: z.string(),
      icd10: z.string().nullable().optional(),
    })
  ),
  plan: z.array(z.string()),
  follow_up: z.object({
    interval_days: z.number().int().nullable(),
    reason: z.string().nullable(),
  }),
});

export type ClinicalExtraction = z.infer<typeof ClinicalExtractionSchema>;
export type Vitals = ClinicalExtraction["vitals"];
export type Medication = ClinicalExtraction["medications"][number];
export type Diagnosis = ClinicalExtraction["diagnoses"][number];
export type FollowUp = ClinicalExtraction["follow_up"];

// ── Metrics/results ──────────────────────────────────────────────────────────

export interface PRF {
  precision: number;
  recall: number;
  f1: number;
}

export interface FieldScores {
  chief_complaint: number;
  vitals: number;
  medications: number;
  diagnoses: number;
  plan: number;
  follow_up: number;
  details: {
    vitals: { bp: number; hr: number; temp_f: number; spo2: number };
    medications: PRF;
    diagnoses: PRF & { icd10_bonus: number };
    plan: PRF;
    follow_up: { interval_days: number; reason: number };
  };
}

export interface TokenUsage {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface LLMAttempt {
  attempt: number;
  request_messages: unknown[];
  response: unknown;
  validation_errors: string[];
  success: boolean;
  tokens: TokenUsage;
}

export type AttemptLog = LLMAttempt;

export interface GroundingFlag {
  field: string;
  value: string;
  grounded: boolean;
  reason: string;
}

export interface CaseResult {
  id: string;
  run_id: string;
  transcript_id: string;
  transcript: string;
  gold: ClinicalExtraction;
  prediction: ClinicalExtraction | null;
  scores: FieldScores;
  aggregate_f1: number;
  schema_valid: boolean;
  hallucination_count: number;
  hallucinations: string[];
  grounding_flags: GroundingFlag[];
  attempt_count: number;
  llm_trace: LLMAttempt[];
  tokens: TokenUsage;
  cost_usd: number;
  wall_time_ms: number;
  status: "done" | "error";
  error?: string;
  created_at?: string;
}

export interface RunSummary {
  id: string;
  strategy: Strategy;
  model: Model;
  prompt_hash: string;
  status: "pending" | "running" | "completed" | "partial" | "failed";
  total_cases: number;
  completed_cases: number;
  aggregate_f1: number;
  field_scores: FieldScores | null;
  schema_failure_count: number;
  hallucination_count: number;
  tokens: TokenUsage;
  cost_usd: number;
  wall_time_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface StartRunRequest {
  strategy: Strategy;
  model?: Model;
  dataset_filter?: string[];
  force?: boolean;
}

export interface SSEEvent {
  type: "progress" | "complete" | "error";
  data: any;
}

export interface CompareResult {
  run_a: RunSummary;
  run_b: RunSummary;
  field_deltas: Record<keyof Omit<FieldScores, "details">, number>;
  winner_per_field: Record<keyof Omit<FieldScores, "details">, "a" | "b" | "tie">;
  case_deltas: Array<{
    transcript_id: string;
    delta: number;
    winner: "a" | "b" | "tie";
    score_a: number;
    score_b: number;
  }>;
}

export const EMPTY_FIELD_SCORES: FieldScores = {
  chief_complaint: 0,
  vitals: 0,
  medications: 0,
  diagnoses: 0,
  plan: 0,
  follow_up: 0,
  details: {
    vitals: { bp: 0, hr: 0, temp_f: 0, spo2: 0 },
    medications: { precision: 0, recall: 0, f1: 0 },
    diagnoses: { precision: 0, recall: 0, f1: 0, icd10_bonus: 0 },
    plan: { precision: 0, recall: 0, f1: 0 },
    follow_up: { interval_days: 0, reason: 0 },
  },
};
