import { z } from "zod";
import type { Db } from "../db";
import { D, money } from "../finance/decimal";
import { monthKeys } from "../finance/periods";

export const ACCOUNT_TYPES = ["savings", "current", "cash", "wallet", "fixed_deposit", "investment", "credit_card", "loan"] as const;
export const moneyStr = z.string().trim().regex(/^-?\d{1,15}(\.\d{1,4})?$/, "Enter a valid amount");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");

export const AccountInput = z.object({
  account_name: z.string().trim().min(1, "Name is required").max(120),
  institution_name: z.string().trim().max(120).optional(),
  account_type: z.enum(ACCOUNT_TYPES),
  currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
  opening_balance: moneyStr.default("0"),
  opening_date: isoDate,
  account_number_masked: z.string().trim().regex(/^[X*•x0-9 -]{0,24}$/, "Use digits and X only (e.g. XXXX1234)").optional().or(z.literal("")),
});

export async function createAccount(db: Db, input: z.infer<typeof AccountInput>): Promise<string> {
  const r = await db.query(
    `insert into accounts(account_name, institution_name, account_type, currency, opening_balance, opening_date, account_number_masked)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [input.account_name, input.institution_name || null, input.account_type, input.currency, input.opening_balance, input.opening_date, input.account_number_masked || null]);
  return r.rows[0].id;
}

export async function updateAccount(db: Db, id: string, p: { account_name?: string; institution_name?: string; is_active?: boolean; opening_balance?: string; account_number_masked?: string }) {
  await db.query(
    `update accounts set account_name = coalesce($2, account_name), institution_name = coalesce($3, institution_name),
            is_active = coalesce($4, is_active), opening_balance = coalesce($5::numeric, opening_balance),
            account_number_masked = coalesce($6, account_number_masked) where id = $1`,
    [id, p.account_name ?? null, p.institution_name ?? null, p.is_active ?? null, p.opening_balance ?? null, p.account_number_masked ?? null]);
}

export async function accountDetail(db: Db, id: string, today: string) {
  const acc = (await db.query(
    `select b.*, a.opening_balance, a.opening_date, a.account_number_masked, a.last_reconciled_at, a.reconciled_balance
       from v_account_balances b join accounts a on a.id = b.account_id where b.account_id = $1`, [id])).rows[0];
  if (!acc) return null;
  const sign = acc.is_liability ? "jl.credit - jl.debit" : "jl.debit - jl.credit";
  const ledger = (await db.query(
    `select je.entry_date, je.status as entry_status, t.id as transaction_id, t.transaction_number, t.transaction_type, t.description, t.status,
            (${sign}) as amount,
            sum(${sign}) over (order by je.entry_date, je.created_at, jl.id rows unbounded preceding) as running_balance
       from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id left join transactions t on t.id = je.transaction_id
      where jl.account_id = $1 order by je.entry_date desc, je.created_at desc, jl.id desc limit 200`, [id])).rows;
  // monthly inflow / outflow through this account (12 months)
  const [y, m] = today.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 10);
  const inflow = acc.is_liability ? "jl.credit" : "jl.debit";
  const outflow = acc.is_liability ? "jl.debit" : "jl.credit";
  const rows = (await db.query(
    `select to_char(je.entry_date, 'YYYY-MM') as key, sum(${inflow}) as inflow, sum(${outflow}) as outflow
       from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id
      where jl.account_id = $1 and je.entry_date >= $2 group by 1`, [id, from])).rows;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const trend = monthKeys(from, today).map((key) => {
    const r = byKey.get(key);
    return { key, inflow: money(r?.inflow ?? 0), outflow: money(r?.outflow ?? 0), net: money(D(r?.inflow ?? 0).minus(D(r?.outflow ?? 0))) };
  });
  return { account: acc, ledger, trend };
}

/** Reconcile: compare the ledger balance as of a statement date with the bank's balance. */
export async function reconcileAccount(db: Db, id: string, statementDate: string, statementBalance: string) {
  const acc = (await db.query("select account_type from accounts where id = $1", [id])).rows[0];
  if (!acc) throw new Error("Validation: Account not found");
  const liab = ["credit_card", "loan"].includes(acc.account_type);
  const r = await db.query(
    `select coalesce(sum(${liab ? "jl.credit - jl.debit" : "jl.debit - jl.credit"}),0) as bal
       from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id where jl.account_id = $1 and je.entry_date <= $2`, [id, statementDate]);
  const ledger = D(r.rows[0].bal);
  const diff = D(statementBalance).minus(ledger);
  if (diff.isZero()) {
    await db.query("update accounts set last_reconciled_at = $2, reconciled_balance = $3 where id = $1", [id, statementDate, statementBalance]);
    await db.query("select mark_transactions_reconciled($1, $2)", [id, statementDate]);
  }
  return { ledgerBalance: money(ledger), statementBalance: money(statementBalance), difference: money(diff), reconciled: diff.isZero() };
}
