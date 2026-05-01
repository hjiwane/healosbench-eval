import { describe, expect, mock, test } from "bun:test";
import type { CaseResult, ClinicalExtraction } from "@test-evals/shared";
import { getPromptHash, setAnthropicClientForTests } from "@test-evals/llm";
import { extractClinicalData } from "@test-evals/llm";
import { withBackoff } from "../services/runner.service.js";
import { canReuseCachedCase, computePendingEntries } from "../services/workflow.service.js";

const VALID_EXTRACTION: ClinicalExtraction = {
  chief_complaint: "cough",
  vitals: { bp: null, hr: 80, temp_f: 99.1, spo2: 98 },
  medications: [],
  diagnoses: [{ description: "viral URI", icd10: null }],
  plan: ["rest", "fluids"],
  follow_up: { interval_days: null, reason: null },
};

function toolResponse(input: unknown) {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-4-5-20251001",
    stop_reason: "tool_use",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 25, cache_creation_input_tokens: 10 },
    content: [{ type: "tool_use", id: "toolu_1", name: "extract_clinical_data", input }],
  };
}

describe("LLM retry path", () => {
  test("schema-validation retry sends errors back and caps/logs attempts", async () => {
    let calls = 0;
    const create = mock(async () => {
      calls++;
      return calls === 1
        ? toolResponse({ vitals: {}, medications: [], diagnoses: [], plan: [], follow_up: { interval_days: null, reason: null } })
        : toolResponse(VALID_EXTRACTION);
    });

    setAnthropicClientForTests({ messages: { create } } as any);
    const result = await extractClinicalData("Patient has cough. HR 80, temp 99.1, sat 98. Impression viral URI. Plan rest and fluids.", "zero_shot");
    setAnthropicClientForTests(null);

    expect(result.schemaValid).toBe(true);
    expect(result.extraction?.chief_complaint).toBe("cough");
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].success).toBe(false);
    expect(result.attempts[0].validation_errors.length).toBeGreaterThan(0);
    expect(result.attempts[1].success).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe("runner control behavior", () => {
  test("resumability computes only pending cases", () => {
    const dataset = [
      { id: "case_001", transcript: "a", gold: VALID_EXTRACTION },
      { id: "case_002", transcript: "b", gold: VALID_EXTRACTION },
      { id: "case_003", transcript: "c", gold: VALID_EXTRACTION },
    ];
    const pending = computePendingEntries(dataset, ["case_001", "case_003"]);
    expect(pending.map((x) => x.id)).toEqual(["case_002"]);
  });

  test("idempotency reuses completed schema-valid cached cases unless force=true", () => {
    const cached = {
      status: "done",
      schema_valid: true,
    } as CaseResult;
    expect(canReuseCachedCase(cached, false)).toBe(true);
    expect(canReuseCachedCase(cached, true)).toBe(false);
    expect(canReuseCachedCase({ ...cached, schema_valid: false }, false)).toBe(false);
  });

  test("rate-limit backoff retries 429 then succeeds", async () => {
    const rateLimit = Object.assign(new Error("rate limit"), { status: 429 });
    let calls = 0;
    const fn = mock(async () => {
      calls++;
      if (calls === 1) throw rateLimit;
      return "ok";
    });
    await expect(withBackoff(fn, 2, 1)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe("prompt hash", () => {
  test("prompt hash is stable for identical content and changes when content changes", () => {
    const a = getPromptHash("system prompt", "zero_shot");
    const b = getPromptHash("system prompt", "zero_shot");
    const c = getPromptHash("system prompt changed", "zero_shot");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
