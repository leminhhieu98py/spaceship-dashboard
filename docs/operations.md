# Operations and integration

## Configure environments

Local values go into ignored `.env.local`. Keep Development, Preview and Production credentials distinct. The two example files contain placeholders only. For a public demo on Vercel, connect the assignment repository, choose the Next.js preset and set Project Settings → Environment Variables for the applicable environment. Set `APP_ORIGIN` to the exact HTTPS origin used by that environment. Deploy or redeploy after changing values.

| Name | Set where | Purpose |
|---|---|---|
| `DATA_MODE` | Config | `demo` uses the sample. `postgres` uses an explicitly approved public snapshot. |
| `APP_ORIGIN` | Config | Canonical browser origin such as `https://your-project.vercel.app`. |
| `AI_PROVIDER` | Config | Optional. Use `groq`, `gemini`, `openai`, or `demo`. Automatic selection prefers Groq when a key is available. |
| `SESSION_SIGNING_SECRET` | Secret | At least 32 cryptographically random bytes. Generate in a password manager or with `openssl rand -hex 32`. |
| `GROQ_API_KEY` | Secret | Project key created in GroqCloud. Keep it on the server and configure project spending limits for paid use. |
| `GROQ_MODEL` | Config | Optional. Defaults to `openai/gpt-oss-20b`. A replacement must support strict structured outputs and low reasoning effort. |
| `GROQ_FALLBACK_MODEL` | Config | Optional. Defaults to `openai/gpt-oss-120b`, tried only when the first model returns an invalid plan. Set `none` to disable. |
| `GEMINI_API_KEY` | Secret | Project key created in Google AI Studio. Limit it to Gemini API access. |
| `GEMINI_MODEL` | Config | Optional. Defaults to `gemini-3.1-flash-lite`. |
| `OPENAI_API_KEY` | Secret | Dedicated OpenAI Project key for this application. Set provider budget and rate limits. |
| `OPENAI_MODEL` | Config | A project-approved Responses API model supporting strict structured outputs. |
| `UPSTASH_REDIS_REST_URL` | Config | HTTPS URL for a dedicated rate-limit database. |
| `UPSTASH_REDIS_REST_TOKEN` | Secret | Token for that Redis database. External AI on Vercel requires distributed limits and a shared signing key. |
| `DATABASE_URL` | Secret | Scoped Postgres login with `spaceship_reader` rights for one approved snapshot. |
| `APP_WORKSPACE_ID`, `APP_DATASET_ID` | Config | IDs selected server-side. Produce them during managed import. |
| `ALLOW_PUBLIC_SNAPSHOT` | Config | Set to `true` only for a dataset explicitly approved for this public demo. |
| `INGEST_DATABASE_URL` | Local one-off Secret | Import/migration identity. Keep it out of Vercel and separate from the reader. |

Use Vercel **Secret** or **Sensitive** storage for secret names, depending on the dashboard version displayed by your team. Never use a `NEXT_PUBLIC_` prefix for these values. Keep service-role, owner, CI and runtime credentials separate. The app uses a narrow Postgres login and needs no Supabase `service_role` API key. Apply Vercel firewall limits to public routes when enabling the managed database. A hosted Redis limiter coordinates request budgets across functions. If a key is exposed, revoke and replace it at the provider, update Vercel, redeploy, and inspect access logs. Rotating the signing key intentionally ends existing conversation continuations.

The hosted demo is deliberately public read-only. A reviewed private deployment needs authentication, per-user membership, and another app entry point that authorizes private datasets before calling the shared server modules. The existing Postgres reader may query only snapshots explicitly assigned to its login. The database connection and administrator schedules are never exposed to the agent.

Sources: [Vercel Config and Secret types](https://vercel.com/changelog/environment-variables-now-use-config-and-secret-types), [Vercel environment settings](https://vercel.com/docs/environment-variables), [Supabase API keys](https://supabase.com/docs/guides/api/api-keys), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [OWASP prompt injection](https://genai.owasp.org/llm2026/llm012026-prompt-injection/), [OWASP tool misuse](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/).

## Supabase and managed inputs

1. Apply `supabase/migrations/202612070001_warehouse.sql` with a migration identity. Keep `logistics` and `warehouse` out of Supabase's public Data API exposed schemas.
2. For a production-sized import, set a short-lived `INGEST_DATABASE_URL` locally for a trusted migration/import identity and choose a workspace UUID. Import with the command below. CSV and NDJSON are streamed into a transaction-local staging table with PostgreSQL COPY. JSON accepts an array or a recognized envelope and is bounded to 20 MiB.
3. Review accepted row count, identical duplicates, date coverage and source authorization. The import returns the immutable dataset ID and version. A repeated file with the same mapping reuses its version. Conflicting records abort the snapshot. Original raw data stays in the authorized source bucket if a real integration needs retention.
4. Create dedicated login roles for the app and Power BI and grant only the corresponding named group. Scope each login to its approved dataset in `logistics.reader_scopes`. In psql, set passwords interactively with `\password`; use strong distinct passwords. Connect through a direct IPv6 or a compatible Supabase pooler endpoint and verify TLS. Use the scoped login's URL in Vercel.
5. Set the production Config/Secret variables, deploy, and verify the production URL from an independent browser session.

```bash
npm run ingest -- data/demo.csv --workspace '<workspace-uuid>' --name '2025 public demo' --order-through 2025-12-31
npm run ingest -- orders.ndjson --workspace '<workspace-uuid>' --name 'Warehouse Q4' \
  --mapping '{"orderId":"shipment_ref","orderDate":"booked_on","quantity":"pieces"}'
```

```sql
CREATE ROLE reviewer_app LOGIN NOSUPERUSER NOBYPASSRLS;
GRANT spaceship_reader TO reviewer_app;
CREATE ROLE logistics_powerbi LOGIN NOSUPERUSER NOBYPASSRLS;
GRANT spaceship_bi_reader TO logistics_powerbi;
INSERT INTO logistics.reader_scopes (login_role, workspace_id, dataset_id)
VALUES ('reviewer_app', '<workspace-uuid>', '<dataset-uuid>'),
       ('logistics_powerbi', '<workspace-uuid>', '<dataset-uuid>');
```

Do not put passwords in SQL editor history or in connection strings passed on the command line. A dataset version is immutable and changing the configured dataset requires a new server deployment.

## Power BI

Use the PostgreSQL connector. Select `warehouse.daily_logistics` for order-date cohorts or `warehouse.daily_deliveries` for delivery-date cohorts. Both views use carrier, region, warehouse, category, workspace and dataset as grouping dimensions. Prefer Import mode with a scheduled refresh for historical operations. Build on-time delivery rate with `DIVIDE(SUM(on_time_count), SUM(completed_count))`, and average delivery duration with `DIVIDE(SUM(completed_transit_days), SUM(completed_count))`. Preserve the date basis and dataset version to avoid averaging pre-aggregated rates across unlike populations.

DirectQuery is available when freshness justifies it. Benchmark gateway and network latency, concurrent readers, and database capacity before enabling it. For private endpoints configure the applicable gateway and TLS. Validate an actual Power BI Service refresh with its dedicated role. For larger historical retention, keep encrypted raw data and lineage in object storage, materialize normalized fact partitions as Parquet/Delta, and expose curated aggregate tables through a warehouse. Keep the web and BI metric contracts versioned together.

Sources: [PostgreSQL connector](https://learn.microsoft.com/en-us/power-query/connectors/postgresql), [Microsoft star schema guidance](https://learn.microsoft.com/en-us/power-bi/guidance/star-schema), [Power BI refresh](https://learn.microsoft.com/en-us/power-bi/connect-data/refresh-data), [Fabric storage](https://learn.microsoft.com/en-us/fabric/fundamentals/store-data).

## Model and MCP checks

Use `npm run mcp` interactively or configure the client to run `node --import tsx scripts/mcp.ts` from this checkout. The server uses stdio and the demo fixture. The web assistant and citation route call the same tool definitions with an internal MCP client and a private Streamable HTTP handler. The handler exchanges protocol frames in the Node process and opens no public MCP route. An external browser only receives the app's SSE endpoint and versioned evidence API. For remote MCP, add authenticated transport and an explicit permission mapping before exposing tools over HTTP.

For model-provider smoke testing, open the public demo, verify the assistant shows model-assisted interpretation, then ask the documented December-late question and one unsupported question. Check the model usage, output schema rejection and rate-limit telemetry in the provider dashboards. Log structured status and request identifiers with low retention, without logging prompts or uploaded records. Provider errors return a user-visible recovery state. Stop cancels the stream and forecast fitting. A SQL statement already accepted by PostgreSQL can run through its configured five-second server deadline. Tool authorization, input bounds, timeouts and invariant checks remain in application code.

Use synthetic fixture questions when testing with a free Gemini project. Review Google's data-use terms before sending private questions or business scope metadata.

[Gemini API keys](https://aistudio.google.com/docs/api-key) · [Gemini Structured Outputs](https://aistudio.google.com/docs/structured-output) · [Gemini pricing and data use](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite) · [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data) · [MCP Streamable HTTP](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions) · [Server-sent event framing](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events).
