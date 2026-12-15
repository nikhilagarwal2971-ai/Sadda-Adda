# Implementation status

_Last updated: 15 Dec 2026_

## Verification (executed in the development container)

| Check | Command | Result |
|---|---|---|
| Migrations on real PostgreSQL 16 | `npm run db:reset` | Pass: all 6 migrations apply cleanly |
| Type check | `npm run typecheck` | Pass, 0 errors |
| Lint | `npm run lint` | Pass, 0 errors, 0 warnings |
| Unit + accounting + automation tests | `npm test` | **60 / 60 pass** (4 files; integration tests run against a real `nexus_test` database) |
| Production build | `npm run build` | Pass (24 routes) |
| End-to-end (Playwright, Chromium, production build) | `npm run test:e2e -- --trace off` | **7 / 7 pass** |
| Seed + automation CLI | `npm run db:seed`, `npm run automation:run` | Pass; all jobs `succeeded`, a re-run is skipped by run key |

E2E covers: anonymous redirect, registration → empty dashboard, add account → post expense through
the confirm dialog → balance updates (₹1,00,000.00 − ₹1,234.50 = ₹98,765.50), search filter, all 13
pages render with HTTP 200 and no error boundary, CSV report download, mobile bottom navigation.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 1 Foundations | Schema, RLS, double-entry posting functions, auth (local + Supabase), calculation engine | Done |
| 2 Core money | Accounts, transactions (splits, void, idempotency, receipts), reconciliation, categories, merchants | Done |
| 3 Planning | Budgets (revisions, alerts, rollover), recurring rules/occurrences, goals | Done |
| 4 Liabilities & wealth | Credit cards + statements, loans + amortisation + repayments, investments (trades, valuations, XIRR), assets, manual liabilities, net worth + snapshots | Done |
| 5 Insight & ops | Dashboard, context panel, insights, 12 reports with CSV/XLSX/PDF, documents, notifications, global search, automation engine + cron | Done |
| 6 Hardening | Tests, docs, deployment guide, theme, accessibility pass | Done, see outstanding items |

## Requires external credentials (implemented, not exercised against live services)

- **Supabase Auth and Storage**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
  Tested only with the local provider and local disk storage.
- **Email (Resend)**: `RESEND_API_KEY`, `NOTIFY_FROM_EMAIL`. Without them, email notifications are recorded as not delivered.
- **Push**: `PUSH_WEBHOOK_URL` (your relay). Same behaviour when unset.
- **Scheduled cron**: needs a scheduler that calls `/api/cron` with `CRON_SECRET`.

## Known limitations / next steps

- Single currency per user for totals; foreign-currency accounts are stored but not FX-converted.
- No bank-statement import (CSV/OFX) yet; the `import` transaction source is reserved for it.
- Investment prices are entered manually (no market-data feed).
- E2E runs only on desktop Chromium plus a mobile-viewport check; no visual-regression suite.
- Charts show zero-valued months before the first transaction instead of starting at the first month with data.
- The "system" theme is resolved when the page loads; it doesn't change live if the OS switches mode.
