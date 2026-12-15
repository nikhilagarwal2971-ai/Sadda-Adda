# Accounting Rules

Nexus Finance keeps a personal **double-entry ledger**. Every financial event produces one
`journal_entries` row with ≥2 `journal_lines` whose debits equal credits (per currency).
A deferred constraint trigger rejects any unbalanced entry at COMMIT.

## Ledger elements

| Element | Table | Normal balance | Balance formula |
| --- | --- | --- | --- |
| Asset accounts (savings, current, cash, wallet, fixed_deposit, investment) | `accounts` | Debit | Σdebit − Σcredit |
| Liability accounts (credit_card, loan) | `accounts` | Credit | Σcredit − Σdebit (amount owed) |
| Income categories | `categories` (`income`) | Credit | Σcredit − Σdebit |
| Expense categories | `categories` (`expense`) | Debit | Σdebit − Σcredit |
| Opening balance equity / investment gains | system categories (`equity`, `income`) | Credit | — |

A journal line references **either** an account **or** a category (CHECK constraint).

## Transaction posting

| Type | Debit | Credit | Effect |
| --- | --- | --- | --- |
| `income` | account | income category (per split) | ↑ income, ↑ net worth |
| `expense` | expense category (per split) | account | ↑ expense, ↓ net worth |
| `refund` | account | expense category | ↓ expense (offsets, never counted as income) |
| `transfer` | destination account | source account | no income/expense, net worth unchanged |
| Credit-card payment | credit-card account | bank account | a transfer: reduces liability, **not** an expense (the purchases were already expensed) |
| Investment purchase | investment account | bank account | a transfer: not consumption |
| Investment sale | bank (proceeds) | investment account (avg. cost) + gains category (difference) | realised gain → income |
| Loan repayment | loan account (principal) + interest category + charges category | bank | only interest/charges are expenses |
| Opening balance | asset account / equity | equity / liability account | establishes starting net worth |

Expense purchases on a credit card credit the credit-card (liability) account, so the expense is
recognised at purchase. Paying the bill later is a transfer — no double counting.

## Corrections

Posted entries are immutable. `void_transaction` posts an exact reversing entry (same date) and marks
the transaction `void`. Editing a transaction = void + repost.

## Valuation & net worth

```
net worth = Σ asset account values − Σ liability account values
          + Σ manual assets (without linked_account_id)
          − Σ manual liabilities (without linked_loan_id)
```

* Investment-type account value = Σ holdings market value + uninvested cash, where
  uninvested cash = ledger balance − Σ holdings cost basis. The ledger therefore holds cost; the
  market uplift is an **unrealised gain**, reported separately and never booked as income.
* Manual assets linked to an account, and manual liabilities linked to a loan, are informational
  only — the linked ledger account is already counted (no duplication).

## Splits

A split transaction carries `transaction_splits` rows whose amounts must sum exactly to the
transaction amount; each split produces its own category journal line.

## Currency

Amounts are stored with explicit currency codes; `base_amount = amount × exchange_rate`.
v1 posts transactions in the account's currency; balancing is enforced per currency.

## Rounding

All money is `NUMERIC(20,4)` in storage; calculations use decimal.js (ROUND_HALF_EVEN for
display). Derived ratios are rounded only at presentation.
