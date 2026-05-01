import type { ClinicalExtraction, Diagnosis, FieldScores, GroundingFlag, Medication, PRF } from "@test-evals/shared";
import { EMPTY_FIELD_SCORES } from "@test-evals/shared";

// ── Normalization/fuzzy helpers ──────────────────────────────────────────────

export function normalize(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).toLowerCase().replace(/[^a-z0-9.\s/]/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeCompact(value: string | number | null | undefined): string {
  return normalize(value).replace(/\s+/g, "");
}

const FREQ_MAP: Record<string, string> = {
  qd: "once daily",
  qday: "once daily",
  od: "once daily",
  "once a day": "once daily",
  "once daily": "once daily",
  daily: "once daily",
  bid: "twice daily",
  "b.i.d": "twice daily",
  "twice a day": "twice daily",
  "twice daily": "twice daily",
  tid: "three times daily",
  "three times a day": "three times daily",
  "three times daily": "three times daily",
  qid: "four times daily",
  "four times a day": "four times daily",
  prn: "as needed",
  "as needed": "as needed",
  qhs: "at bedtime",
  hs: "at bedtime",
};

export function normalizeFrequency(value: string | null | undefined): string {
  const n = normalize(value).replace(/\./g, "");
  return FREQ_MAP[n] ?? n;
}

function normalizeDose(value: string | null | undefined): string {
  return normalizeCompact(value).replace(/milligrams?/g, "mg").replace(/micrograms?/g, "mcg");
}

function tokenSet(value: string | number | null | undefined): Set<string> {
  return new Set(normalize(value).split(" ").filter(Boolean));
}

export function tokenSetRatio(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const aSet = tokenSet(a);
  const bSet = tokenSet(b);
  if (aSet.size === 0 && bSet.size === 0) return 1;
  if (aSet.size === 0 || bSet.size === 0) return 0;
  const intersection = [...aSet].filter((t) => bSet.has(t)).length;
  const union = new Set([...aSet, ...bSet]).size;
  return intersection / union;
}

function fuzzyMatch(a: string | null | undefined, b: string | null | undefined, threshold = 0.6): boolean {
  return tokenSetRatio(a, b) >= threshold || normalize(a).includes(normalize(b)) || normalize(b).includes(normalize(a));
}

export function setF1<T>(predicted: T[], gold: T[], matches: (pred: T, gold: T) => boolean): PRF {
  if (predicted.length === 0 && gold.length === 0) return { precision: 1, recall: 1, f1: 1 };
  if (predicted.length === 0) return { precision: 1, recall: 0, f1: 0 };
  if (gold.length === 0) return { precision: 0, recall: 1, f1: 0 };

  const matchedGold = new Set<number>();
  let truePositive = 0;

  for (const pred of predicted) {
    for (let i = 0; i < gold.length; i++) {
      if (!matchedGold.has(i) && matches(pred, gold[i]!)) {
        matchedGold.add(i);
        truePositive++;
        break;
      }
    }
  }

  const precision = truePositive / predicted.length;
  const recall = truePositive / gold.length;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

// ── Field evaluators ─────────────────────────────────────────────────────────

function evalVitals(prediction: ClinicalExtraction["vitals"], gold: ClinicalExtraction["vitals"]): FieldScores["details"]["vitals"] {
  const bp = prediction.bp === null && gold.bp === null ? 1 : normalizeCompact(prediction.bp) === normalizeCompact(gold.bp) && gold.bp !== null ? 1 : 0;
  const hr = prediction.hr === null && gold.hr === null ? 1 : prediction.hr !== null && gold.hr !== null && Math.abs(prediction.hr - gold.hr) <= 2 ? 1 : 0;
  const temp_f = prediction.temp_f === null && gold.temp_f === null ? 1 : prediction.temp_f !== null && gold.temp_f !== null && Math.abs(prediction.temp_f - gold.temp_f) <= 0.2 ? 1 : 0;
  const spo2 = prediction.spo2 === null && gold.spo2 === null ? 1 : prediction.spo2 !== null && gold.spo2 !== null && Math.abs(prediction.spo2 - gold.spo2) <= 1 ? 1 : 0;
  return { bp, hr, temp_f, spo2 };
}

export function medicationMatches(pred: Medication, gold: Medication): boolean {
  const nameMatch = fuzzyMatch(pred.name, gold.name, 0.65);
  const doseMatch = normalizeDose(pred.dose) === normalizeDose(gold.dose);
  const freqMatch = normalizeFrequency(pred.frequency) === normalizeFrequency(gold.frequency);
  return nameMatch && doseMatch && freqMatch;
}

function diagnosisMatches(pred: Diagnosis, gold: Diagnosis): boolean {
  const predCode = normalizeCompact(pred.icd10 ?? null);
  const goldCode = normalizeCompact(gold.icd10 ?? null);
  if (predCode && goldCode && predCode === goldCode) return true;
  return fuzzyMatch(pred.description, gold.description, 0.55);
}

function evaluateFollowUp(prediction: ClinicalExtraction["follow_up"], gold: ClinicalExtraction["follow_up"]): FieldScores["details"]["follow_up"] {
  const interval_days = prediction.interval_days === null && gold.interval_days === null ? 1 : prediction.interval_days === gold.interval_days && gold.interval_days !== null ? 1 : 0;
  const reason = prediction.reason === null && gold.reason === null ? 1 : tokenSetRatio(prediction.reason, gold.reason);
  return { interval_days, reason };
}

export function evaluateExtraction(
  prediction: ClinicalExtraction,
  gold: ClinicalExtraction,
  _transcript?: string,
): { scores: FieldScores; aggregate_f1: number } {
  const chiefComplaint = tokenSetRatio(prediction.chief_complaint, gold.chief_complaint);
  const vitalsDetails = evalVitals(prediction.vitals, gold.vitals);
  const vitals = (vitalsDetails.bp + vitalsDetails.hr + vitalsDetails.temp_f + vitalsDetails.spo2) / 4;
  const medications = setF1(prediction.medications, gold.medications, medicationMatches);
  const diagnosesBase = setF1(prediction.diagnoses, gold.diagnoses, diagnosisMatches);
  const matchingCodes = prediction.diagnoses.filter((pred) => gold.diagnoses.some((g) => pred.icd10 && g.icd10 && normalizeCompact(pred.icd10) === normalizeCompact(g.icd10))).length;
  const icd10Bonus = gold.diagnoses.length ? Math.min(0.05, matchingCodes / gold.diagnoses.length * 0.05) : 0;
  const diagnoses = { ...diagnosesBase, icd10_bonus: icd10Bonus };
  const plan = setF1(prediction.plan, gold.plan, (a, b) => fuzzyMatch(a, b, 0.55));
  const followUpDetails = evaluateFollowUp(prediction.follow_up, gold.follow_up);
  const followUp = (followUpDetails.interval_days + followUpDetails.reason) / 2;

  const scores: FieldScores = {
    chief_complaint: chiefComplaint,
    vitals,
    medications: medications.f1,
    diagnoses: Math.min(1, diagnoses.f1 + diagnoses.icd10_bonus),
    plan: plan.f1,
    follow_up: followUp,
    details: {
      vitals: vitalsDetails,
      medications,
      diagnoses,
      plan,
      follow_up: followUpDetails,
    },
  };

  const aggregate_f1 = (scores.chief_complaint + scores.vitals + scores.medications + scores.diagnoses + scores.plan + scores.follow_up) / 6;
  return { scores, aggregate_f1 };
}

export function evaluate(prediction: ClinicalExtraction, gold: ClinicalExtraction): FieldScores {
  return evaluateExtraction(prediction, gold).scores;
}

// ── Hallucination / grounding check ──────────────────────────────────────────

function isGrounded(value: string | number | null | undefined, transcript: string): boolean {
  const normalizedValue = normalize(value);
  if (!normalizedValue) return true;

  const normalizedTranscript = normalize(transcript);
  if (normalizedTranscript.includes(normalizedValue)) return true;

  const compactValue = normalizeCompact(value);
  const compactTranscript = normalizeCompact(transcript);
  if (compactValue && compactTranscript.includes(compactValue)) return true;

  const words = normalizedValue.split(" ").filter((word) => word.length >= 3);
  if (words.length === 0) return true;
  const found = words.filter((word) => normalizedTranscript.includes(word)).length;
  return found / words.length >= 0.6;
}

function flag(field: string, value: string | number | null | undefined, transcript: string): GroundingFlag {
  const grounded = isGrounded(value, transcript);
  return {
    field,
    value: value === null || value === undefined ? "" : String(value),
    grounded,
    reason: grounded ? "substring_or_fuzzy_match" : "not_found_in_transcript",
  };
}

export function detectHallucinations(prediction: ClinicalExtraction, transcript: string): GroundingFlag[] {
  const flags: GroundingFlag[] = [];

  flags.push(flag("chief_complaint", prediction.chief_complaint, transcript));
  for (const [key, value] of Object.entries(prediction.vitals) as Array<[keyof typeof prediction.vitals, string | number | null]>) {
    if (value !== null) flags.push(flag(`vitals.${key}`, value, transcript));
  }
  prediction.medications.forEach((med, index) => {
    flags.push(flag(`medications.${index}.name`, med.name, transcript));
    if (med.dose) flags.push(flag(`medications.${index}.dose`, med.dose, transcript));
    if (med.frequency) flags.push(flag(`medications.${index}.frequency`, normalizeFrequency(med.frequency), transcript));
    // Route values such as PO/oral/by mouth are often normalized rather than quoted verbatim.
    // Skip route grounding to avoid noisy false positives while medication scoring remains name+dose+frequency based.
  });
  prediction.diagnoses.forEach((dx, index) => {
    flags.push(flag(`diagnoses.${index}.description`, dx.description, transcript));
    // ICD-10 can be derivable from diagnosis text and is not always spoken in the transcript.
  });
  prediction.plan.forEach((item, index) => flags.push(flag(`plan.${index}`, item, transcript)));
  if (prediction.follow_up.reason) flags.push(flag("follow_up.reason", prediction.follow_up.reason, transcript));

  return flags;
}

export function emptyEvaluation(): { scores: FieldScores; aggregate_f1: number } {
  return { scores: EMPTY_FIELD_SCORES, aggregate_f1: 0 };
}
