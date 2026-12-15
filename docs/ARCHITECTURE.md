# Architecture

```
Browser (React 19, App Router client components, Recharts)
   │  server actions / route handlers (zod-validated)
Next.js 15 server
   ├─ lib/auth      session (JWT cookie) — Supabase Auth or local auth provider
   ├─ lib/db        pg pool; every user query runs in a transaction as role `authenticated`
   │                with request.jwt.claims set → PostgreSQL RLS enforces ownership
   ├─ lib/services  data access + orchestration (transactions, budgets, reports, …)
   ├─ lib/finance   pure, decimal.js-based calculation engine (unit tested)
   ├─ lib/automation idempotent scheduled jobs (run via /api/cron or npm run automation:run)
   └─ lib/storage   document storage (Supabase Storage or local disk)
PostgreSQL (Supabase)
   ├─ tables with RLS            (supabase/migrations)
   ├─ posting functions          post_transaction, void_transaction, record_investment_trade, …
   ├─ deferred balance trigger   every journal entry must balance at COMMIT
   └─ append-only audit log
```

## Key decisions

* **Ledger is authoritative.** Balances, income, expenses and net worth are derived from
  `journal_lines`. `account_balances` / `net_worth_snapshots` are caches for reporting only.
* **No client-side journal writes.** `journal_entries` / `journal_lines` have no INSERT/UPDATE/DELETE
  grants for `authenticated`; only `SECURITY DEFINER` posting functions write them, after checking
  ownership against `auth.uid()`.
* **RLS everywhere.** Even the server talks to Postgres as the signed-in user, so a bug in a
  service cannot read another user's data.
* **Decimal money.** `NUMERIC(20,4)` in the DB, strings over the wire, `decimal.js` in
  calculations; JS `number` is used only to feed charts.
* **Auth providers.** With `NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_ANON_KEY` set, sign-in uses Supabase Auth.
  Otherwise the local provider authenticates against the `auth.users` shim
  (`supabase/local/000_auth_shim.sql`) — for development, CI and self-hosting on plain Postgres.
* **Idempotent automation.** Each job run is keyed (`job_runs.run_key` unique); recurring occurrences
  are unique per `(rule, date)` and transactions are unique per `(user, idempotency_key)`.

## Directory layout

```
app/                 routes (dashboard, transactions, accounts, cards, budgets, investments, loans,
                     net-worth, goals, recurring, reports, documents, settings, login, api/*)
components/ui        design-system primitives
components/*         feature components
lib/                 auth, db, finance, services, automation, storage, format
supabase/migrations  ordered SQL migrations (+ rollback/ directory)
supabase/local       auth shim for non-Supabase Postgres
scripts/             migrate, seed, run-automation
tests/unit           calculation engine tests
tests/integration    accounting tests against real Postgres
tests/e2e            Playwright workflows
```

## Deployment

See [DEPLOYMENT.md](./DEPLOYMENT.md).
