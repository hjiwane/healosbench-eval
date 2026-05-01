"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { RunSummary, CompareResult } from "@test-evals/shared";
import { toast } from "sonner";

const FIELDS = ["chief_complaint", "vitals", "medications", "diagnoses", "plan", "follow_up"] as const;

function Delta({ delta }: { delta: number }) {
  const abs = Math.abs(delta);
  const color = abs < 0.005 ? "text-gray-400" : delta > 0 ? "text-green-600" : "text-red-500";
  const sign = delta > 0 ? "+" : delta < 0 ? "" : "±";
  return <span className={`font-mono font-medium ${color}`}>{sign}{delta.toFixed(4)}</span>;
}

function WinnerBadge({ winner }: { winner: "a" | "b" | "tie" }) {
  if (winner === "tie") return <span className="text-gray-400 text-xs">tie</span>;
  return (
    <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${winner === "a" ? "bg-blue-100 text-blue-700" : "bg-purple-100 text-purple-700"}`}>
      {winner === "a" ? "A wins" : "B wins"}
    </span>
  );
}

export default function ComparePage() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [runA, setRunA] = useState("");
  const [runB, setRunB] = useState("");
  const [result, setResult] = useState<CompareResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.runs.list().then((data) => {
      const completed = data.filter((r) => r.status === "completed").sort((a, b) => b.created_at.localeCompare(a.created_at));
      setRuns(completed);
      if (completed.length >= 2) { setRunA(completed[0].id); setRunB(completed[1].id); }
    });
  }, []);

  const handleCompare = async () => {
    if (!runA || !runB || runA === runB) { toast.error("Select two different runs"); return; }
    setLoading(true);
    try {
      const r = await api.compare(runA, runB);
      setResult(r);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Failed to compare");
    } finally {
      setLoading(false);
    }
  };

  const runLabel = (id: string) => {
    const r = runs.find((x) => x.id === id);
    return r ? `${r.strategy} (${r.id.slice(0, 6)})` : id.slice(0, 6);
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">Compare Runs</h1>

      {/* Selector */}
      <div className="bg-white border rounded-lg p-4 flex items-center gap-4 mb-6">
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Run A</label>
          <select className="w-full border rounded px-3 py-2 text-sm" value={runA} onChange={(e) => setRunA(e.target.value)}>
            <option value="">— select —</option>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>{r.strategy} · {r.model.split("-").slice(0,2).join("-")} · F1={r.aggregate_f1.toFixed(3)} · {r.id.slice(0,8)}</option>
            ))}
          </select>
        </div>
        <div className="text-gray-400 font-bold">vs</div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Run B</label>
          <select className="w-full border rounded px-3 py-2 text-sm" value={runB} onChange={(e) => setRunB(e.target.value)}>
            <option value="">— select —</option>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>{r.strategy} · {r.model.split("-").slice(0,2).join("-")} · F1={r.aggregate_f1.toFixed(3)} · {r.id.slice(0,8)}</option>
            ))}
          </select>
        </div>
        <button
          onClick={handleCompare}
          disabled={loading}
          className="px-5 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50 transition self-end"
        >
          {loading ? "Comparing…" : "Compare →"}
        </button>
      </div>

      {result && (
        <div className="space-y-6">
          {/* Aggregate summary */}
          <div className="grid grid-cols-2 gap-4">
            {(["run_a", "run_b"] as const).map((key, i) => {
              const run = result[key];
              return (
                <div key={key} className={`bg-white border-2 rounded-lg p-4 ${i === 0 ? "border-blue-200" : "border-purple-200"}`}>
                  <div className={`text-xs font-bold uppercase mb-1 ${i === 0 ? "text-blue-600" : "text-purple-600"}`}>
                    {i === 0 ? "Run A" : "Run B"}
                  </div>
                  <div className="font-semibold">{run.strategy}</div>
                  <div className="text-xs text-gray-400">{run.model}</div>
                  <div className="text-3xl font-bold mt-2">{run.aggregate_f1.toFixed(4)}</div>
                  <div className="text-xs text-gray-500">Aggregate F1 · {run.completed_cases} cases</div>
                  <div className="text-xs text-gray-400 mt-1">
                    Hallucinations: {run.hallucination_count} · Schema fails: {run.schema_failure_count} · Cost: ${run.cost_usd.toFixed(5)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Field-level deltas — THE KEY COMPARE VIEW */}
          <div className="bg-white border rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b bg-gray-50">
              <h2 className="font-semibold text-sm">Per-Field Score Comparison</h2>
              <p className="text-xs text-gray-400">Δ = A − B (positive means A is better)</p>
            </div>
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-500 uppercase bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-left">Field</th>
                  <th className="px-4 py-3 text-right">Run A Score</th>
                  <th className="px-4 py-3 text-right">Run B Score</th>
                  <th className="px-4 py-3 text-right">Δ</th>
                  <th className="px-4 py-3 text-center">Winner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {FIELDS.map((f) => {
                  const scoreA = result.run_a.field_scores?.[f] ?? 0;
                  const scoreB = result.run_b.field_scores?.[f] ?? 0;
                  return (
                    <tr key={f} className="hover:bg-gray-50">
                      <td className="px-4 py-3 font-medium capitalize">{f.replace("_", " ")}</td>
                      <td className="px-4 py-3 text-right font-mono text-blue-700">{scoreA.toFixed(4)}</td>
                      <td className="px-4 py-3 text-right font-mono text-purple-700">{scoreB.toFixed(4)}</td>
                      <td className="px-4 py-3 text-right"><Delta delta={result.field_deltas[f]} /></td>
                      <td className="px-4 py-3 text-center"><WinnerBadge winner={result.winner_per_field[f]} /></td>
                    </tr>
                  );
                })}
                {/* Aggregate row */}
                <tr className="bg-gray-50 font-semibold">
                  <td className="px-4 py-3">AGGREGATE F1</td>
                  <td className="px-4 py-3 text-right font-mono text-blue-700">{result.run_a.aggregate_f1.toFixed(4)}</td>
                  <td className="px-4 py-3 text-right font-mono text-purple-700">{result.run_b.aggregate_f1.toFixed(4)}</td>
                  <td className="px-4 py-3 text-right">
                    <Delta delta={result.run_a.aggregate_f1 - result.run_b.aggregate_f1} />
                  </td>
                  <td className="px-4 py-3 text-center">
                    <WinnerBadge winner={
                      Math.abs(result.run_a.aggregate_f1 - result.run_b.aggregate_f1) < 0.005
                        ? "tie"
                        : result.run_a.aggregate_f1 > result.run_b.aggregate_f1 ? "a" : "b"
                    } />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Per-case delta table */}
          <div className="bg-white border rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b bg-gray-50">
              <h2 className="font-semibold text-sm">Per-Case Deltas</h2>
            </div>
            <div className="overflow-y-auto max-h-64">
              <table className="w-full text-sm">
                <thead className="text-xs text-gray-500 uppercase bg-gray-50 sticky top-0">
                  <tr>
                    <th className="px-4 py-2 text-left">Case</th>
                    <th className="px-4 py-2 text-right">A</th>
                    <th className="px-4 py-2 text-right">B</th>
                    <th className="px-4 py-2 text-right">Δ</th>
                    <th className="px-4 py-2 text-center">Winner</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {result.case_deltas
                    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
                    .map((c) => (
                      <tr key={c.transcript_id} className="hover:bg-gray-50">
                        <td className="px-4 py-2 font-mono text-xs">{c.transcript_id}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs text-blue-700">{c.score_a.toFixed(3)}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs text-purple-700">{c.score_b.toFixed(3)}</td>
                        <td className="px-4 py-2 text-right"><Delta delta={c.delta} /></td>
                        <td className="px-4 py-2 text-center"><WinnerBadge winner={c.winner} /></td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
