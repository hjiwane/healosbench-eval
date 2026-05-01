# HealOS Bench

LLM evaluation harness for structured clinical extraction from synthetic doctor-patient transcripts. The project keeps the required assessment stack: Bun workspaces + Turborepo, TypeScript, Hono server, Next.js dashboard, Postgres/Drizzle, and an Anthropic tool-use extractor.

## Stack

- `apps/server` — Hono API on port `8787`, CLI runner, evaluator, resumable run logic
- `apps/web` — Next.js dashboard for runs, run details, and compare view
- `packages/llm` — Anthropic SDK wrapper with tool use, prompt strategies, retry-with-feedback, prompt caching, prompt hashing, and token/cost tracking
- `packages/shared` — shared Zod schema, DTOs, model/strategy constants
- `packages/db` — Drizzle schema and Postgres client
- `packages/env` — typed environment loading with Zod
- `data/` — transcripts, gold JSON, and `schema.json`

## Exact commands to run locally

```bash
# 1. Install dependencies from a clean clone/unzip
bun install

# 2. Configure Anthropic for CLI evals and server runs
cp .env.example apps/server/.env
# then edit apps/server/.env and set ANTHROPIC_API_KEY=sk-ant-...

# 3. Run tests that do not call Anthropic or Postgres
bun test

# 4. Typecheck
bun run typecheck

# 5. Required assessment CLI command
bun run eval -- --strategy=zero_shot

# 6. Full 3-strategy run for final submission notes/results
bun run eval -- --strategy=zero_shot
bun run eval -- --strategy=few_shot
bun run eval -- --strategy=cot
```

Each CLI run writes:

```text
results/<strategy>.txt
results/<strategy>.json
```

## What requires `ANTHROPIC_API_KEY`

Required:

- `bun run eval -- --strategy=zero_shot`
- `bun run eval -- --strategy=few_shot`
- `bun run eval -- --strategy=cot`
- Hono API/dashboard runs that actually call the extractor

Not required:

- `bun test`
- Pure evaluator tests
- Prompt hash tests
- Workflow/idempotency/resume helper tests

## What requires Postgres

Required:

- `bun run db:push`
- `bun run dev` if using the dashboard/server run persistence
- Hono API run endpoints that persist run/case rows

Not required:

- `bun run eval -- --strategy=zero_shot` — the CLI path reads `data/` and writes `results/` without Postgres
- `bun test` — current tests are designed to avoid a live DB connection

Example local Postgres env:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/healosbench
```

## CLI usage

```bash
bun run eval -- --strategy=zero_shot
bun run eval -- --strategy=few_shot --model=claude-haiku-4-5-20251001
bun run eval -- --strategy=cot --limit=10
```

Supported strategies:

- `zero_shot`
- `few_shot`
- `cot`

Supported default model:

- `claude-haiku-4-5-20251001`

## API routes

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/v1/runs` | Start a persisted eval run |
| `GET` | `/api/v1/runs` | List runs |
| `GET` | `/api/v1/runs/:id` | Get run summary |
| `GET` | `/api/v1/runs/:id/cases` | Get case results |
| `POST` | `/api/v1/runs/:id/resume` | Resume incomplete run |
| `GET` | `/api/v1/runs/:id/stream` | Stream progress via SSE |
| `GET` | `/api/v1/runs/compare/result?a=:id&b=:id` | Compare two runs |

## Evaluator metrics

| Field | Metric |
|---|---|
| `chief_complaint` | normalized token-set fuzzy score |
| `vitals` | per-field exact/tolerant scoring; temp has ±0.2°F tolerance |
| `medications` | set-F1 with fuzzy name and normalized dose/frequency |
| `diagnoses` | set-F1 with fuzzy description and ICD-10 bonus |
| `plan` | set-F1 with fuzzy item matching |
| `follow_up` | exact `interval_days` plus fuzzy `reason` |

## Hallucination detection

The detector checks predicted values against the transcript using normalized substring, compact substring, and token-overlap grounding. It intentionally favors transparency over sophistication and flags values that deserve manual review.

## Prompt caching

The Anthropic request applies `cache_control: { type: "ephemeral" }` to the system prompt. Token usage captures `cache_read_input_tokens` and `cache_creation_input_tokens` when returned by the SDK and surfaces them in case/run summaries.

## Known limitations

- This ZIP contains only the 10 cases provided in the attached project. The upstream assessment says `data/` normally contains 50 transcripts/gold files. Do not fabricate data; replace/add the full official dataset before final employer submission if your local assessment starter repo has all 50.
- I could not run Bun commands inside this container because Bun is not installed and external package installation/network access is unavailable here.
- The dashboard is functional but intentionally not heavily polished; the priority was the core CLI/evaluator/LLM/test path.
- The grounding detector may produce false positives for heavily paraphrased values.

## Final submission checklist

- [ ] `bun install` succeeds from a clean clone/unzip.
- [ ] `bun test` passes.
- [ ] `bun run typecheck` passes.
- [ ] `ANTHROPIC_API_KEY` is set in `apps/server/.env`.
- [ ] `bun run eval -- --strategy=zero_shot` succeeds.
- [ ] `bun run eval -- --strategy=few_shot` succeeds.
- [ ] `bun run eval -- --strategy=cot` succeeds.
- [ ] `results/zero_shot.txt`, `results/few_shot.txt`, and `results/cot.txt` are present.
- [ ] `NOTES.md` contains the real 3-strategy results table.
- [ ] No `.env`, `node_modules`, `.next`, `dist`, temp files, or `.DS_Store` are included.
