import { describe, expect, test } from "bun:test";
import type { ClinicalExtraction } from "@test-evals/shared";
import { ClinicalExtractionSchema } from "@test-evals/shared";
import { detectHallucinations, evaluateExtraction, medicationMatches, setF1 } from "../services/evaluate.service.js";

const TRANSCRIPT = `Patient reports headaches and dizziness for one week. Vitals: BP 148/92, heart rate 78, temp 98.6, oxygen saturation 99%. Assessment is hypertension and tension-type headache. Start lisinopril 10mg once daily by mouth and ibuprofen 400mg as needed by mouth. Blood pressure recheck in 30 days.`;

const GOLD: ClinicalExtraction = {
  chief_complaint: "headaches and dizziness for one week",
  vitals: { bp: "148/92", hr: 78, temp_f: 98.6, spo2: 99 },
  medications: [
    { name: "lisinopril", dose: "10mg", frequency: "once daily", route: "PO" },
    { name: "ibuprofen", dose: "400 mg", frequency: "PRN", route: "PO" },
  ],
  diagnoses: [
    { description: "hypertension", icd10: "I10" },
    { description: "tension-type headache", icd10: null },
  ],
  plan: ["start lisinopril 10mg daily", "ibuprofen 400mg as needed", "blood pressure recheck in 30 days"],
  follow_up: { interval_days: 30, reason: "blood pressure recheck" },
};

describe("field-specific evaluator", () => {
  test("perfect prediction scores 1 across top-level fields", () => {
    const { scores, aggregate_f1 } = evaluateExtraction(GOLD, GOLD, TRANSCRIPT);
    expect(scores.chief_complaint).toBeCloseTo(1, 5);
    expect(scores.vitals).toBeCloseTo(1, 5);
    expect(scores.medications).toBeCloseTo(1, 5);
    expect(scores.diagnoses).toBeCloseTo(1, 5);
    expect(scores.plan).toBeCloseTo(1, 5);
    expect(scores.follow_up).toBeCloseTo(1, 5);
    expect(aggregate_f1).toBeCloseTo(1, 5);
  });

  test("vitals use exact/tolerant scoring, including temperature ±0.2F", () => {
    const pred: ClinicalExtraction = { ...GOLD, vitals: { ...GOLD.vitals, temp_f: 98.75 } };
    expect(evaluateExtraction(pred, GOLD).scores.details.vitals.temp_f).toBe(1);

    const bad: ClinicalExtraction = { ...GOLD, vitals: { ...GOLD.vitals, temp_f: 99.4 } };
    expect(evaluateExtraction(bad, GOLD).scores.details.vitals.temp_f).toBe(0);
  });

  test("fuzzy medication matching normalizes dose and frequency", () => {
    expect(medicationMatches(
      { name: "Lisinopril", dose: "10 mg", frequency: "QD", route: "oral" },
      { name: "lisinopril", dose: "10mg", frequency: "once daily", route: "PO" },
    )).toBe(true);
  });

  test("set-F1 correctness on a tiny synthetic case", () => {
    const metric = setF1(["a", "b"], ["a", "c", "d"], (x, y) => x === y);
    expect(metric.precision).toBeCloseTo(0.5, 5);
    expect(metric.recall).toBeCloseTo(1 / 3, 5);
    expect(metric.f1).toBeCloseTo(0.4, 5);
  });
});

describe("hallucination detector", () => {
  test("negative: grounded values are not flagged as hallucinated", () => {
    const flags = detectHallucinations(GOLD, TRANSCRIPT);
    expect(flags.filter((f) => !f.grounded)).toHaveLength(0);
  });

  test("positive: invented medication is flagged", () => {
    const pred: ClinicalExtraction = {
      ...GOLD,
      medications: [...GOLD.medications, { name: "zolpidem", dose: "10mg", frequency: "once daily", route: "PO" }],
    };
    const flags = detectHallucinations(pred, TRANSCRIPT);
    expect(flags.some((f) => f.value === "zolpidem" && !f.grounded)).toBe(true);
  });
});

describe("schema", () => {
  test("schema accepts nullable medication details and nullable ICD-10", () => {
    const parsed = ClinicalExtractionSchema.parse({
      ...GOLD,
      medications: [{ name: "metformin", dose: null, frequency: null, route: null }],
      diagnoses: [{ description: "diabetes", icd10: null }],
    });
    expect(parsed.medications[0].dose).toBeNull();
  });
});
