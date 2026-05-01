const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

import type { RunSummary, CaseResult, CompareResult, Strategy, Model } from "@test-evals/shared";

export const api = {
  runs: {
    list: () => apiFetch<RunSummary[]>("/api/v1/runs"),
    get: (id: string) => apiFetch<RunSummary>(`/api/v1/runs/${id}`),
    cases: (id: string) => apiFetch<CaseResult[]>(`/api/v1/runs/${id}/cases`),
    create: (body: { strategy: Strategy; model?: Model; force?: boolean }) =>
      apiFetch<{ run_id: string }>("/api/v1/runs", { method: "POST", body: JSON.stringify(body) }),
    resume: (id: string) =>
      apiFetch<{ ok: boolean }>(`/api/v1/runs/${id}/resume`, { method: "POST" }),
    streamUrl: (id: string) => `${API_BASE}/api/v1/runs/${id}/stream`,
  },
  compare: (a: string, b: string) =>
    apiFetch<CompareResult>(`/api/v1/runs/compare/result?a=${a}&b=${b}`),
};
