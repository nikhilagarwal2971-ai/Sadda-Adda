# Nexus Finance — Project Plan

> Your Money. Your Life. Your Control.

Nexus Finance is a single-profile personal & household finance platform: a double-entry
ledger underneath a premium banking-style interface.

## Scope

| Area | In scope |
| --- | --- |
| Ledger | Accounts, categories, merchants, transactions, splits, double-entry journal, voids/reversals |
| Planning | Budgets (monthly/annual/custom, category allocations, alert thresholds, revisions), goals |
| Liabilities | Credit cards (limits, statements, reconciliation, payments), loans (EMI, schedule, repayments) |
| Wealth | Investments (holdings, trades, valuations, XIRR), manual assets & liabilities, net worth history |
| Automation | Recurring rules, reminders, due-date alerts, budget alerts, monthly summaries, snapshots, document expiry |
| Output | Dashboard, insights, 12 reports exported to CSV / Excel / PDF |
| Out of scope | Shared-house settlement, multi-user households (optional beneficiary tag only), bank aggregation |

## Phases

1. Project setup & design system
2. Database architecture & authentication
3. Accounting engine & transactions
4. Premium dashboard
5. Accounts, income & expenses
6. Budgets & recurring transactions
7. Credit cards & loans
8. Investments & net worth
9. Reports & goals
10. Notifications & automation
11. Documents & insights
12. Security, QA & deployment

Progress, files and outstanding issues per phase are tracked in
[IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md).

## Quality gates

`npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run test:e2e`.
Integration tests run against a real PostgreSQL database with every migration applied.
