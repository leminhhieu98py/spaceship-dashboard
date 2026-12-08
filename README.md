# Spaceship Logistics Intelligence

An operations console for investigating delivery performance and planning demand from one read-only dataset.

## Run locally

Use Node.js 22.13+ or 24 LTS.

```bash
npm ci
test -f .env.local || cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. The embedded 2025 mock snapshot works without a provider key, database setup, or sign-in. Add `GROQ_API_KEY` to ignored `.env.local` and restart the server to use Groq with `openai/gpt-oss-120b`. Set `AI_PROVIDER=groq` to select Groq explicitly. `GROQ_MODEL` is optional. Use `AI_PROVIDER=demo` for deterministic mode, `AI_PROVIDER=gemini` with `GEMINI_API_KEY` for Gemini, or `AI_PROVIDER=openai` with `OPENAI_API_KEY` and `OPENAI_MODEL` for OpenAI. Use a distinct random `SESSION_SIGNING_SECRET` for a stable local conversation session.

## Reviewer walkthrough

1. Inspect the five KPIs and three chart views. Filter to UPS, then reset.
2. Ask **Show delayed orders by week in the last 3 months**, then **Only UPS**. Open **View data** to inspect the dates, metric definition and grouped values.
3. Ask **How many orders were delivered late last month?** The expected result is **4** for December 2025 by delivery date.
4. Run a four-month forecast for category **CRAYON**. Inspect candidate errors and compare history with the projection. Try SKU **CRAYON-0008** to see the sparse-history feedback.
5. Validate a CSV, JSON array or named envelope, or NDJSON file in **Data sources**. A production import is a separately authorized command.
6. Ask **Draft an operations report** to generate a downloadable draft built from verified aggregates.
7. Ask **Which carrier has the lowest delay rate?** or **How is the on-time delivery rate calculated?** Open a citation to reproduce the result and move focus to the indicated chart or table.

The demo fixture contains 400 canonical orders, 304 tagged on time, 55 tagged late, and 359 completed deliveries. On-time rate is 84.68% and average completion time is 3.69 days. The source offers no promised-delivery date, so source status is the proxy. An exception, in-transit or canceled order is outside the completed denominator. A completed count requires a delivery date. A quantity forecast excludes canceled orders. The demo assumes complete calendar-year 2025 order coverage. A managed import can provide a verified order coverage cutoff with `--order-through`; otherwise forecasting uses the last observed order date.

## How it works

- **Web.** Next.js App Router renders the starting overview and serves JSON via Node.js. Recharts renders the appropriate line, bar, composition or scalar result. Driver.js guides an optional, repeatable walkthrough. Shared styles apply the workspace palette to navigation, forms, tables, charts and evidence.
- **Analysis.** Both the dashboard and assistant use shared metric definitions. Demo computation uses the embedded sample. Managed mode uses scoped Postgres aggregates, static allowlisted SQL expressions, bound values, bounded dimensional results and indexed dates. The browser receives only the returned groups.
- **Assistant.** The model maps the question and verified filter context to a typed plan. The assistant obtains the catalog, queries and forecasts through an MCP client using the 2026-07-28 Streamable HTTP protocol. The MCP host owns dataset selection and data access. Browser progress and computed answers use a separate cancellable SSE stream. Buttons reopen version-pinned citations with the same date basis, filters and grouping. The signed continuation belongs to one session and dataset version and expires in four hours. Raw conversation content is not persisted by the app. Only prompts and approved scope metadata reach the model provider. Review the provider's retention settings separately.
- **Forecast.** Monthly demand comes from complete historical periods. A resource-limited Node worker fits a naïve baseline, 3- and 6-month moving averages, and a linear trend. It chooses the lowest mean absolute error across rolling chronological holdouts. The worker receives only monthly totals and an integer horizon. The projection and diagnostics use the same model. Planning quantity rounds the sum of predicted units up. A reorder suggestion would additionally need on-hand stock, inbound purchase orders, lead time and a service target.
- **Integrations.** The MCP tools are also available through local stdio against the demo snapshot. A Supabase/Postgres reporting schema exposes aggregate grains for Power BI with its own database account. Follow [Operations](docs/operations.md) for data import, deployment, and BI configuration.

The assistant covers order volumes, delivery service, carrier and regional breakdowns, recorded USD order values, promotions and demand planning. It explains questions that require fields the snapshot lacks, such as actual shipping cost or profit. Groups are capped at 60. The deterministic fallback covers documented English prompts and selected Vietnamese phrasings. When a provider cannot produce a valid plan, the UI shows the error without executing one. The public app is a read-only demo for one explicitly selected synthetic snapshot. Report drafts download locally. See the operations notes for private-workspace boundaries and deployment requirements.

## Verification

```bash
npm run typecheck
npm test
npm run build
npx playwright install chromium
E2E_PRODUCTION=1 npm run test:e2e -- --workers=2
npm run benchmark -- 1000000
```

Tests cover normalization, metric reconciliation, date boundaries, invalid model actions, session memory tampering, model selection, warehouse isolation and read permissions, streaming intake and a live local MCP client. Playwright exercises desktop and mobile viewport flows on Chromium. The benchmark runs the SQL adapter with an unprivileged role on a generated PGlite dataset. It measures local database timing, with hosted network and model latency measured separately during deployment validation.

## Assumptions and evolution

The normalized grain is one order per client/order identifier. Sources with item lines or status events need an explicit upstream mapping or fact table before using this model. The default BI integration is an Import semantic model refreshed against an immutable version. The data lake path is object storage for source objects, Parquet/Delta for historical facts, and Fabric or another warehouse when retention or concurrency warrants decoupling. Add signed-in private workspaces and per-user entitlements before exposing customer data. Add verified delivery SLA timestamps, a denser series, and stock/lead-time inputs before using forecasts to automate replenishment.

AI assistance was used in requirements analysis, implementation and test development. Functional claims are tied to executable verification; hosted credentials are external to the repository.
