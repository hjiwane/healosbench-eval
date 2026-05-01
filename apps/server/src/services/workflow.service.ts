import type { CaseResult } from "@test-evals/shared";
import type { DatasetEntry } from "../lib/dataset.js";

export function computePendingEntries(dataset: DatasetEntry[], completedTranscriptIds: Iterable<string>, force = false): DatasetEntry[] {
  if (force) return dataset;
  const completed = new Set(completedTranscriptIds);
  return dataset.filter((entry) => !completed.has(entry.id));
}

export function canReuseCachedCase(cached: CaseResult | null | undefined, force = false): cached is CaseResult {
  return Boolean(!force && cached && cached.status === "done" && cached.schema_valid);
}
