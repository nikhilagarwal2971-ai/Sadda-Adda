# Database schema

PostgreSQL 15+ (Supabase-compatible). Source of truth: `supabase/migrations/*.sql`, applied in
filename order by `npm run db:migrate` (tracked in `nexus_migrations`). Rollbacks:
`supabase/rollback/*.down.sql` (see its README).

## Conventions

- UUID primary keys (`gen_random_uuid()`); every user-owned table has `user_id uuid not null default auth.uid()`.
- Money is `numeric(18,2)` (quantities/prices `numeric(24,8)`); never floats. The pg driver returns
  NUMERIC, BIGINT and DATE as strings, and all arithmetic is done with `decimal.js`.
- Composite foreign keys `(id, user_id)` stop any row from referencing another user's row, even via
  SECURITY DEFINER functions.
- `created_at` / `updated_at` (trigger `set_updated_at`) on mutable tables.
- RLS is enabled **and forced** on every table; policies are `user_id = auth.uid()`.
- Ledger, snapshot, audit and job tables are read-only to the `authenticated` role; writes go only
  through SECURITY DEFINER functions that validate ownership.

## Tables by migration

### 0001 core
| Table | Purpose |
|---|---|
| profiles | One per user: name, base currency, locale (en-IN), timezone, financial-year start month. Created by trigger on `auth.users`. |
| user_preferences | Theme, dashboard options, `notification_preferences` jsonb (in_app, email, push, reminder_days). |
| accounts | savings, current, cash, wallet, fixed_deposit, investment (assets); credit_card, loan (liabilities). Opening balance + date, reconciliation fields. Type cannot change after creation. |
| account_balances | Cache refreshed by the net-worth snapshot job. Never the source of truth. |
| categories | Two-level tree (parent via composite FK). Types income, expense, equity. `system_key` marks system categories (opening_balance, investment_gains, loan_interest, transfer …), protected from rename/delete. Defaults seeded per user. |
| merchants | Unique per user by lower(name); optional default category. |

### 0002 ledger
| Table | Purpose |
|---|---|
| transactions | Business document: type, date, amount, account / counter account, category, merchant, payment method, beneficiary tag, status (posted/cleared/reconciled/void), source, `idempotency_key` (unique per user), `reversal_of`. |
| transaction_splits | Category splits that must sum to the transaction amount. |
| journal_entries | One per posting (or reversal). |
| journal_lines | Debit/credit lines against an account **or** a category (CHECK exactly one). Immutable. A deferred constraint trigger checks every entry balances per currency with ≥ 2 lines at COMMIT. |

Functions: `post_transaction(jsonb)`, `void_transaction(uuid, text)`, `update_transaction_details(…)`
(non-financial fields only), opening-balance trigger. Views (security_invoker):
`v_account_balances`, `v_ledger_lines`.

### 0003 planning
budgets (+revision chain), budget_categories (allocation, alert threshold), budget_revisions,
recurring_rules (frequency, interval, payment kind, auto_post), scheduled_occurrences (unique per
rule+date; status pending/posted/skipped/failed), financial_goals, goal_contributions (trigger keeps
goal current_amount in sync).

### 0004 liabilities & wealth
credit_cards (1:1 with a credit_card account), credit_card_statements, loans (1:1 with a loan account;
principal, rate, tenure, EMI day), loan_repayments + `post_loan_repayment(jsonb)`,
investment_accounts, investment_holdings, investment_transactions + `record_investment_trade(jsonb)`,
investment_valuations + `record_holding_valuation`, assets, asset_valuations, liabilities (manual,
off-ledger), net_worth_snapshots.

### 0005 ops & security
documents (storage path, mime, size, expiry, optional linked transaction), notifications
(unique `dedupe_key` per user), audit_logs (trigger-populated, append-only), job_runs (unique
`run_key`, attempts, error). RLS policies, grants, storage bucket policy (if the `storage` schema
exists).

### 0006 reconciliation
`mark_transactions_reconciled(account, through_date)`.

## Local development auth shim

`supabase/local/000_auth_shim.sql` (applied automatically when `auth.users` is missing) creates the
Supabase roles (`anon`, `authenticated`, `service_role`), `auth.users`, `auth.uid()` and
`auth.role()` so the same migrations and RLS policies run on plain PostgreSQL.
