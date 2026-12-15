# Nexus Finance

**Your Money. Your Life. Your Control.**

A personal and household finance app built on a real double-entry ledger: accounts, transactions,
credit cards, loans, investments, budgets, goals, recurring payments, net worth, 12 exportable
reports, documents and an idempotent automation engine.

Stack: Next.js 15 (App Router, server actions), React 19, TypeScript, PostgreSQL/Supabase with
row-level security, decimal.js for all money arithmetic.

## Quick start

```bash
npm install
cp .env.example .env.local          # set DATABASE_URL and AUTH_SECRET
npm run db:migrate                  # applies supabase/migrations
npm run db:seed                     # optional: a clearly labelled sample user
npm run dev                         # http://localhost:3000
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` / `typecheck` | ESLint / `tsc --noEmit` |
| `npm test` | Unit, accounting and automation tests (needs PostgreSQL; uses database `nexus_test`) |
| `npm run test:e2e` | Playwright against a production build (run `npm run build` first) |
| `npm run db:migrate` / `db:reset` | Apply migrations / drop and re-apply (destroys data) |
| `npm run automation:run` | Run scheduled jobs once (safe to repeat) |

## Documentation

- [Project plan](docs/PROJECT_PLAN.md) · [Architecture](docs/ARCHITECTURE.md) · [Database schema](docs/DATABASE_SCHEMA.md)
- [Accounting rules](docs/ACCOUNTING_RULES.md) · [Design system](docs/DESIGN_SYSTEM.md)
- [Deployment](docs/DEPLOYMENT.md) · [Implementation status](docs/IMPLEMENTATION_STATUS.md)

The legacy single-file app (`index.html`) is left as it was and is not part of Nexus Finance.
