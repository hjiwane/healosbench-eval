"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "../../lib/api";
import type { RunSummary, Strategy, Model } from "@test-evals/shared";
import { toast } from "sonner";

const STRATEGIES: Strategy[] = ["zero_shot", "few_shot", "cot"];
const MODELS: Model[] = ["claude-haiku-4-5-20251001"];

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    pending: "bg-gray-100 text-gray-600",
    running: "bg-blue-100 text-blue-700",
    completed: "bg-green-100 text-green-700",
    failed: "bg-red-100 text-red-700",
    partial: "bg-yellow-100 text-yellow-700",
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status] ?? "bg-gray-100"}`}>
      {status}
    </span>
  );
}

export default function RunsPage() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [strategy, setStrategy] = useState<Strategy>("zero_shot");
  const [model, setModel] = useState<Model>("claude-haiku-4-5-20251001");

  const fetchRuns = async () => {
    try {
      const data = await api.runs.list();
      setRuns(data.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    } catch (e) {
      toast.error("Failed to load runs");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRuns();
    const interval = setInterval(fetchRuns, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const { run_id } = await api.runs.create({ strategy, model });
      toast.success(`Run started: ${run_id.slice(0, 8)}`);
      await fetchRuns();
    } catch (e: unknown) {
      toast.error(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Eval Runs</h1>
        <div className="flex gap-2 items-center">
          <select
            className="border rounded px-3 py-1.5 text-sm"
            value={strategy}
            onChange={(e) => setStrategy(e.target.value as Strategy)}
          >
            {STRATEGIES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            className="border rounded px-3 py-1.5 text-sm"
            value={model}
            onChange={(e) => setModel(e.target.value as Model)}
          >
            {MODELS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <button
            onClick={handleCreate}
            disabled={creating}
            className="px-4 py-1.5 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50 transition"
          >
            {creating ? "Starting…" : "▶ New Run"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-gray-400">Loading…</div>
      ) : runs.length === 0 ? (
        <div className="text-gray-400 py-12 text-center">No runs yet. Start one above!</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                {["ID", "Strategy", "Model", "Status", "Cases", "F1", "Cost", "Created"].map((h) => (
                  <th key={h} className="px-4 py-3 text-left font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {runs.map((run) => (
                <tr key={run.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <Link href={`/runs/${run.id}`} className="text-blue-600 hover:underline font-mono text-xs">
                      {run.id.slice(0, 8)}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-medium">{run.strategy}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{run.model.split("-").slice(0, 2).join("-")}</td>
                  <td className="px-4 py-3"><StatusBadge status={run.status} /></td>
                  <td className="px-4 py-3">{run.completed_cases}/{run.total_cases}</td>
                  <td className="px-4 py-3 font-mono">{run.aggregate_f1.toFixed(3)}</td>
                  <td className="px-4 py-3 text-gray-500">${run.cost_usd.toFixed(5)}</td>
                  <td className="px-4 py-3 text-gray-400 text-xs">
                    {new Date(run.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
