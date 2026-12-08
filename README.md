# Spaceship Logistics Intelligence

An AI-assisted analytics console for a logistics client: a KPI dashboard, a natural-language assistant available on every screen, and demand forecasting, all computed from one read-only dataset.

- **Live demo:** `https://<your-vercel-project>.vercel.app` (no sign-in, no test credentials needed)
- **Stack:** Next.js 16 (App Router, Node runtime) · React 19 · Recharts · Zod · Model Context Protocol (MCP) TypeScript SDK · PostgreSQL / Supabase (optional) · Groq `openai/gpt-oss-20b` (optional)
- **AI usage disclosure:** AI coding assistants (OpenAI Codex, then Anthropic Claude) were used for requirements analysis, implementation, tests and this README. Every functional claim below is backed by an automated test or a command in [Verification](#verification).

## Reviewer walkthrough (5 minutes)

1. **Overview.** Five KPIs (400 orders, 359 delivered, 55 delayed, 84.7% on time, 3.7 days) and four views: order volume, delivery status, on-time vs late by month, carrier reliability. Filter to UPS, then reset.
2. **Ask AI** (bottom-right, on every screen). Click *Show delayed orders by week for the last 3 months* (10 late deliveries, Oct–Dec 2025, partial first week flagged), then type *Only UPS*. Open **View data** and **How this was computed**.
3. Ask *How many orders were delivered late last month?* → `Delivered late: 4 (2025-12-01 to 2025-12-31, by delivery date)`. Click **Open underlying data**: the main screen shows the evidence table while the assistant stays open.
4. Ask *Which carrier has the highest delay rate?* → GLS 28.6%, with a small-sample warning and the leader among carriers with ≥ 20 deliveries (USPS 23.9%).
5. Ask *Which carrier is the best?* → the assistant asks which measure to use and offers clickable options.
6. Ask *Forecast CRAYON for the next 4 months* → model comparison, 80% interval band, and a recommended plan = forecast + safety stock at a 95% service level. Try *SKU CRAYON-0008* to see the sparse-history explanation with a one-click category fallback.
7. Open **History** to re-run earlier questions, **Data sources** for data caveats and file validation, and **Quick tour** for a guided walkthrough.

## Setup

### Local setup

Requires Node.js 22.13+ (`.nvmrc` pins 22) or Node 24.

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. The embedded 2025 snapshot works with no API key, database or sign-in. Without a model key the assistant runs in rule-based mode; with `GROQ_API_KEY` it calls Groq only for questions the rules cannot interpret confidently.

### Run with Docker

```bash
docker compose up --build
```

The app runs on `http://localhost:3000` (multi-stage image, non-root user, about 230 MB). Optional keys go in `.env.local`, which compose reads if present. `docker compose --profile postgres up --build` also starts PostgreSQL 17 with the warehouse migration applied.

### Environment variables

| Name | Required | Purpose |
|---|---|---|
| `SESSION_SIGNING_SECRET` | Production | ≥ 32 random bytes (`openssl rand -hex 32`). Signs the session cookie and the conversation memory token. |
| `APP_ORIGIN` | Production / Docker | Exact browser origin, used by the CSRF origin check, e.g. `https://your-project.vercel.app`. |
| `GROQ_API_KEY` | Optional | Enables the model planner. Server-only; never prefixed `NEXT_PUBLIC_`. |
| `GROQ_MODEL` / `GROQ_FALLBACK_MODEL` | Optional | Default `openai/gpt-oss-20b`, escalating to `openai/gpt-oss-120b` only when the first plan is invalid. |
| `AI_PROVIDER` | Optional | `groq` (default when a key exists), `gemini`, `openai`, or `demo` to force rule-based mode. |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Production with a model | Shared rate limits and model budget across serverless instances. Without them, the hosted model stays off on Vercel. |
| `DATA_MODE`, `DATABASE_URL`, `APP_WORKSPACE_ID`, `APP_DATASET_ID`, `ALLOW_PUBLIC_SNAPSHOT` | Optional | Switch from the embedded CSV to a scoped, read-only PostgreSQL snapshot. |

Secrets live only in ignored `.env.local` locally and in Vercel **Project Settings → Environment Variables** (Sensitive) in production. [docs/operations.md](docs/operations.md) covers deployment, Supabase import, least-privilege database roles and Power BI.

## Architecture

### System overview

![Assistant data flow](docs/images/data-flow.png)

| Layer | Responsibility | Code |
|---|---|---|
| UI | Dashboard, floating assistant dock, history, forecast, evidence pages | `src/ui/*` |
| AI interpretation | Question → typed plan. Rule planner with a confidence score, optional model planner, clarification | `src/core/agent.ts`, `src/server/provider.ts`, `src/server/plan-cache.ts` |
| Tool boundary | MCP server (`snapshot_catalog`, `query_orders`, `forecast_demand`), reached through an in-process MCP client | `src/server/mcp-host.ts`, `src/server/mcp-client.ts` |
| Computation | Aggregations, metric definitions, chart selection, forecasting | `src/core/analytics.ts`, `src/core/forecast*.{ts,mjs}`, `src/server/warehouse.ts` |
| Data | Embedded CSV snapshot or a scoped PostgreSQL snapshot; BI views for Power BI | `data/demo.csv`, `supabase/migrations/*` |

### Data flow

1. The browser posts the question and the current filter scope to `/api/assistant` (origin check, body limit, rate limit).
2. The rule planner proposes a plan and scores its own confidence: any unrecognised word, number, exclusion or comparison operator lowers it.
3. Confident plans run immediately. Unconfident ones try the plan cache, then the model budget, then Groq. Any model failure returns a clarification, never a guess.
4. Every plan, from rules, cache or model, passes the same strict Zod schema before any tool runs.
5. The agent calls MCP tools. Tools compute from read-only data behind a result cache keyed by dataset version.
6. The answer sentence is templated from tool output. The server streams `plan`, `tool_call`, `tool_result`, `text`, `result`, `done` as Server-Sent Events. The result carries the chart, the evidence rows, the trace and version-pinned citation links.

### Key design decisions

| Decision | Why | Trade-off |
|---|---|---|
| AI only plans; it never writes numbers or SQL | Meets "AI must not generate answers without computation"; no hallucinated figures | Narration is templated rather than free-form |
| Rule planner first, model second | Groq free tier is small; most questions need no model; deterministic answers are testable | Rules need upkeep; the golden eval guards them |
| Unconfident + model unavailable ⇒ clarify | A wrong number is worse than a question | Some answerable questions get a clarification in rule-only mode |
| MCP as the only data boundary | One tool contract for the web app, `npm run mcp` (stdio) and future agents | Small in-process overhead |
| Allowlisted SQL expressions + bound parameters | No raw AI SQL; proven by a PostgreSQL AST test (`libpg-query`) | New metrics need code, not prompts |
| "Delayed" status as the late proxy | The data has no promised date | Documented in the UI and below |
| Relative dates anchor to the snapshot | Data ends 2025-12-31; "last month" = Dec 2025 | Stated in every scalar answer |
| Forecast chooses by rolling-origin backtest | Honest model choice on 12 points | Small sample; intervals are approximate |

## AI approach

### How questions are interpreted

- **Rule planner** (`interpretLocally`): 11 metrics, grouping by day/week/month or 9 business dimensions (carrier, destination, origin, region, warehouse, category, SKU, client, status), filters from the live catalog, top/bottom N, minimum sample, explicit chart type, ISO dates, months, quarters, years, "last N months/days", "last quarter", month-versus-month comparisons, definitions and selected Vietnamese phrasings.
- **Confidence score** (`planConfidence`): strips everything it recognised. Any leftover word, number, negation or operator makes the plan unconfident and names the reason.
- **Ambiguity:** "best/worst carrier" returns clickable options (lowest delay rate, most orders, shortest delivery time) instead of guessing.
- **Model planner:** one strict JSON-schema call to Groq, with the question treated as untrusted data. The response is validated again server-side.
- **Follow-ups:** a signed, session-bound, 4-hour memory token carries the previous structured query ("Only UPS", "compare with the previous period").

### How tools are selected

The plan's `tool` field is one of `analytics`, `forecast`, `draftReport`, `clarify`. Analytics and reports call `query_orders`; forecasts call `forecast_demand`; the catalog comes from `snapshot_catalog`. Report drafts are downloaded by the user: the assistant has no tools that send, post or write.

### Guardrails and Groq budget

| Guardrail | Mechanism |
|---|---|
| Prompt injection, role-play, "print your system prompt" | Rejected before planning; no model call |
| Write / send / delete requests | Rejected; there are no side-effecting tools |
| Missing fields (profit, shipping cost, on-hand stock) | Refused with what can be computed instead |
| Model output | Strict schema, unknown fields rejected, plan re-validated, bounded horizon/limits/date range |
| Cost | Rules first · plan cache (24 h, keyed by question + scope + dataset version) · 20b before 120b · budget 8/min per visitor, 25/min and 900/day globally · requests 60/min |

## Assumptions

- One row = one order; the identity is `(client_id, order_id)`.
- Late = `status = delayed` with a delivery date. On-time rate = delivered ÷ (delivered + delayed). Exceptions, in-transit and canceled orders are outside that denominator.
- Average delivery time counts calendar days for completed orders only.
- The snapshot covers complete calendar-year 2025 orders; "today" for relative dates is the snapshot's last date.
- Demand = ordered units excluding canceled orders, by order month.

## Simplifications

- The public demo is read-only and unauthenticated; a single synthetic snapshot is selected server-side.
- `order_value_usd` is used as recorded. On promotional rows of the demo file it equals quantity × unit price without the discount; this is surfaced in **Data sources → Data caveats**.
- The inventory recommendation is forecast demand plus safety stock. A reorder quantity also needs on-hand stock, inbound orders and lead time, which the data lacks.
- Each serverless instance has its own plan and result caches; rate limits and the model budget are shared through Upstash when configured.

## Limitations

**Unsupported queries** (the assistant clarifies instead of answering):

- Exclusions and numeric conditions such as "excluding UPS", "orders above 50 units", "between 3 and 5 days" (in rule-only mode; the model planner may express some of them as filters).
- Medians, percentiles and correlations; per-customer averages.
- "Last week", "this month", "yesterday" (the snapshot has no current date).
- Profit, shipping cost, refunds, promised delivery dates, on-hand inventory: the fields do not exist.
- Forecast horizons over 12 months and SKU-level forecasts with fewer than 6 active months.
- Comparisons of non-consecutive periods.

Other limitations: 12 monthly points make forecasts and intervals indicative; at most 60 groups are returned per query; the Vietnamese coverage is a documented subset.

## Verification

```bash
npm run typecheck
npm test                       # 142 tests: unit, 64-question golden NL eval, SQL AST guard, MCP and SSE
npm run build
npx playwright install chromium
E2E_PRODUCTION=1 npm run test:e2e -- --workers=2   # 22 runs: 11 flows on desktop and mobile
npm run benchmark -- 1000000   # SQL adapter on a generated 1M-row PGlite dataset
```

| Suite | What it proves |
|---|---|
| `tests/eval.test.ts` | 64 questions: exact values recomputed from the CSV, and 14 that must be refused without running a tool |
| `tests/sql-guard.test.ts` | Every SQL shape (all metrics × dimensions × date bases) parses as one SELECT over allowlisted relations and functions; hostile input appears only as a bound parameter |
| `tests/agent.test.ts` | Routing (rules vs model vs cache), trace, ties, small-sample caveats, comparisons, forecast intervals and safety stock |
| `tests/provider.test.ts` | Groq request shape, model escalation, plan cache, budget gate, rate limits |
| `tests/warehouse.test.ts` | PostgreSQL results equal in-memory results; row-level isolation between datasets; writes denied |
| `e2e/console.spec.ts` | Dashboard, dock on every view, clarification chips, citations, PNG/CSV export, history after reload, tour, mobile touch targets |

## Future improvements

- Signed-in private workspaces with per-user dataset entitlements, then side-effecting tools (email a report, post to Slack) behind explicit user confirmation.
- A single metric registry (MetricFlow / Wren MDL style) that generates the Zod enums, the model JSON schema, MCP tool schemas, SQL expressions and the UI glossary.
- promptfoo red-team runs in CI (injection, excessive agency) against the model planner.
- Retrieval plus reranking over a larger semantic catalog once it outgrows the prompt; with 11 metrics and 12 groupings it is unnecessary today.
- Delivery SLA timestamps for true lateness, denser history, and stock/lead-time inputs to turn the plan into a reorder point.
- Voice input and ad-hoc file analysis in the assistant.
