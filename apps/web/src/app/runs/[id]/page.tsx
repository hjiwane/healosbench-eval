"use client";

import { useEffect, useState, useRef } from "react";
import { useParams } from "next/navigation";
import { api } from "../../../lib/api";
import type { RunSummary, CaseResult, SSEEvent } from "@test-evals/shared";
import { toast } from "sonner";

function ScoreBadge({ score }: { score: number }) {
  const color =
    score >= 0.8 ? "text-green-700 bg-green-50" : score >= 0.5 ? "text-yellow-700 bg-yellow-50" : "text-red-700 bg-red-50";
  return <span className={`px-2 py-0.5 text-xs rounded font-mono ${color}`}>{score.toFixed(3)}</span>;
}

function FieldScoresRow({ scores }: { scores: CaseResult["scores"] }) {
  const fields = ["chief_complaint", "vitals", "medications", "diagnoses", "plan", "follow_up"] as const;
  return (
    <div className="flex gap-2 flex-wrap text-xs mt-1">
      {fields.map((k) => (
        <span key={k} className="flex gap-1 items-center">
          <span className="text-gray-400">{k.replace("_", " ")}:</span>
          <ScoreBadge score={scores[k]} />
        </span>
      ))}
    </div>
  );
}

function DiffViewer({ pred, gold, field }: { pred: unknown; gold: unknown; field: string }) {
  const predStr = JSON.stringify(pred, null, 2);
  const goldStr = JSON.stringify(gold, null, 2);
  return (
    <div className="grid grid-cols-2 gap-2 text-xs font-mono mt-2">
      <div>
        <div className="text-gray-400 mb-1">Predicted</div>
        <pre className="bg-gray-50 p-2 rounded border overflow-x-auto text-xs whitespace-pre-wrap">{predStr}</pre>
      </div>
      <div>
        <div className="text-gray-400 mb-1">Gold</div>
        <pre className="bg-green-50 p-2 rounded border overflow-x-auto text-xs whitespace-pre-wrap">{goldStr}</pre>
      </div>
    </div>
  );
}

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<RunSummary | null>(null);
  const [cases, setCases] = useState<CaseResult[]>([]);
  const [selected, setSelected] = useState<CaseResult | null>(null);
  const [expandedField, setExpandedField] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<string[]>([]);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const [runData, casesData] = await Promise.all([api.runs.get(id), api.runs.cases(id)]);
        setRun(runData);
        setCases(casesData);
        if (runData.status === "running" || runData.status === "pending") {
          startSSE(id);
        }
      } catch (e) {
        toast.error("Failed to load run");
      }
    };
    load();
    return () => esRef.current?.close();
  }, [id]);

  function startSSE(runId: string) {
    if (esRef.current) return;
    const es = new EventSource(api.runs.streamUrl(runId));
    esRef.current = es;
    es.onmessage = (e) => {
      const event = JSON.parse(e.data) as SSEEvent;
      if (event.type === "progress") {
        setCases((prev) => {
          const idx = prev.findIndex((c) => c.transcript_id === event.data.transcript_id);
          return idx >= 0
            ? [...prev.slice(0, idx), event.data.result, ...prev.slice(idx + 1)]
            : [...prev, event.data.result];
        });
        setLiveEvents((prev) => [`✓ ${event.data.transcript_id} F1=${event.data.result.aggregate_f1.toFixed(3)}`, ...prev.slice(0, 29)]);
      } else if (event.type === "complete") {
        setRun(event.data);
        es.close();
        toast.success("Run completed!");
      } else if (event.type === "error") {
        toast.error(event.data.message);
        es.close();
      }
    };
  }

  if (!run) return <div className="text-gray-400">Loading…</div>;

  const fields = ["chief_complaint", "vitals", "medications", "diagnoses", "plan", "follow_up"] as const;

  return (
    <div>
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <h1 className="text-xl font-bold">Run <span className="font-mono text-blue-600">{id.slice(0, 8)}</span></h1>
          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${run.status === "completed" ? "bg-green-100 text-green-700" : run.status === "running" ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"}`}>
            {run.status}
          </span>
        </div>
        <div className="flex gap-6 text-sm text-gray-600">
          <span>Strategy: <strong>{run.strategy}</strong></span>
          <span>Model: <strong>{run.model}</strong></span>
          <span>Cases: <strong>{run.completed_cases}/{run.total_cases}</strong></span>
          <span>Aggregate F1: <strong className="text-blue-700">{run.aggregate_f1.toFixed(4)}</strong></span>
          <span>Cost: <strong>${run.cost_usd.toFixed(5)}</strong></span>
        </div>
      </div>

      {/* Field scores summary */}
      {run.field_scores && (
        <div className="grid grid-cols-6 gap-2 mb-6">
          {fields.map((f) => (
            <div key={f} className="bg-white border rounded-lg p-3 text-center">
              <div className="text-xs text-gray-400 mb-1">{f.replace("_", " ")}</div>
              <div className="text-lg font-bold text-gray-800">{(run.field_scores![f] ?? 0).toFixed(3)}</div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-3 gap-4">
        {/* Cases list */}
        <div className="col-span-1 bg-white border rounded-lg overflow-hidden">
          <div className="px-4 py-2 border-b bg-gray-50 text-xs font-medium text-gray-500 uppercase">
            Cases ({cases.length})
          </div>
          <div className="divide-y overflow-y-auto max-h-[60vh]">
            {cases.map((c) => (
              <button
                key={c.transcript_id}
                onClick={() => { setSelected(c); setExpandedField(null); }}
                className={`w-full text-left px-4 py-3 hover:bg-blue-50 transition ${selected?.transcript_id === c.transcript_id ? "bg-blue-50" : ""}`}
              >
                <div className="flex justify-between items-center">
                  <span className="text-sm font-medium">{c.transcript_id}</span>
                  <ScoreBadge score={c.aggregate_f1} />
                </div>
                <div className="text-xs text-gray-400 mt-0.5">
                  {c.attempt_count} attempt{c.attempt_count > 1 ? "s" : ""}
                  {c.hallucination_count > 0 && <span className="ml-2 text-orange-500">⚠ {c.hallucination_count} halluc.</span>}
                  {!c.schema_valid && <span className="ml-2 text-red-500">✗ schema</span>}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Case detail */}
        <div className="col-span-2">
          {selected ? (
            <div className="bg-white border rounded-lg p-4 space-y-4">
              <div className="flex justify-between">
                <h2 className="font-semibold">{selected.transcript_id}</h2>
                <div className="flex gap-2 text-xs">
                  {!selected.schema_valid && <span className="text-red-600 font-medium">Schema invalid</span>}
                  {selected.hallucination_count > 0 && (
                    <span className="text-orange-600">{selected.hallucination_count} hallucination(s)</span>
                  )}
                </div>
              </div>

              <FieldScoresRow scores={selected.scores} />

              <div className="text-xs text-gray-500">
                Attempts: {selected.attempt_count} | Tokens: {selected.tokens.input + selected.tokens.output} | Cache read: {selected.tokens.cache_read} | Cost: ${selected.cost_usd.toFixed(6)}
              </div>

              {/* Field-by-field diff */}
              <div>
                <h3 className="text-sm font-medium mb-2">Field Comparison</h3>
                <div className="space-y-2">
                  {fields.map((f) => (
                    <div key={f} className="border rounded">
                      <button
                        className="w-full flex justify-between items-center px-3 py-2 hover:bg-gray-50 text-sm"
                        onClick={() => setExpandedField(expandedField === f ? null : f)}
                      >
                        <span className="capitalize">{f.replace("_", " ")}</span>
                        <div className="flex items-center gap-2">
                          <ScoreBadge score={selected.scores[f]} />
                          <span className="text-gray-400 text-xs">{expandedField === f ? "▲" : "▼"}</span>
                        </div>
                      </button>
                      {expandedField === f && (
                        <div className="px-3 pb-3">
                          <DiffViewer
                            pred={selected.prediction?.[f] ?? null}
                            gold={selected.gold[f]}
                            field={f}
                          />
                          {/* Hallucination flags for this field */}
                          {selected.grounding_flags.filter((g) => g.field.startsWith(f) && !g.grounded).length > 0 && (
                            <div className="mt-2 text-xs text-orange-600">
                              ⚠ Ungrounded values:{" "}
                              {selected.grounding_flags
                                .filter((g) => g.field.startsWith(f) && !g.grounded)
                                .map((g) => `"${g.value}"`)
                                .join(", ")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white border rounded-lg p-8 text-center text-gray-400">
              Select a case to see details
              {liveEvents.length > 0 && (
                <div className="mt-4 text-left">
                  <div className="text-xs font-medium text-gray-500 mb-2">Live events:</div>
                  {liveEvents.map((e, i) => (
                    <div key={i} className="text-xs text-gray-400">{e}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
