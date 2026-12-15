import { z } from "zod";
import type { Db } from "../db";
import { D, money } from "../finance/decimal";

const uuid = z.string().uuid();
const amount = z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/, "Enter a valid amount (up to 4 decimals)").refine((v) => D(v).gt(0), "Amount must be greater than zero");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");

export const TransactionInput = z.object({
  transaction_type: z.enum(["income", "expense", "transfer", "refund"]),
  transaction_date: isoDate,
  amount,
  description: z.string().trim().min(1, "Description is required").max(300),
  account_id: uuid,
  counter_account_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  category_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  merchant_name: z.string().trim().max(120).optional(),
  payment_method: z.enum(["upi", "debit_card", "credit_card", "net_banking", "cash", "cheque", "auto_debit", "wallet", "other"]).optional().or(z.literal("")).transform((v) => v || undefined),
  notes: z.string().max(2000).optional(),
  beneficiary: z.string().trim().max(80).optional(),
  status: z.enum(["posted", "cleared"]).default("posted"),
  idempotency_key: z.string().max(100).optional(),
  source: z.enum(["manual", "recurring", "import"]).optional(),
  splits: z.array(z.object({ category_id: uuid, amount, description: z.string().max(200).optional() })).optional(),
}).superRefine((v, ctx) => {
  if (v.transaction_type === "transfer") {
    if (!v.counter_account_id) ctx.addIssue({ code: "custom", path: ["counter_account_id"], message: "Choose the destination account" });
    else if (v.counter_account_id === v.account_id) ctx.addIssue({ code: "custom", path: ["counter_account_id"], message: "Source and destination must differ" });
  } else if (!(v.splits && v.splits.length) && !v.category_id) {
    ctx.addIssue({ code: "custom", path: ["category_id"], message: "Choose a category" });
  }
  if (v.splits && v.splits.length) {
    const total = v.splits.reduce((a, s) => a.plus(D(s.amount)), D(0));
    if (!total.eq(D(v.amount))) ctx.addIssue({ code: "custom", path: ["splits"], message: `Splits total ${total.toFixed(2)} must equal ${D(v.amount).toFixed(2)}` });
  }
});
export type TransactionInput = z.infer<typeof TransactionInput>;

export async function postTransaction(db: Db, input: TransactionInput): Promise<string> {
  const r = await db.query("select post_transaction($1::jsonb) as id", [JSON.stringify(input)]);
  return r.rows[0].id;
}

export async function voidTransaction(db: Db, id: string, reason?: string) {
  await db.query("select void_transaction($1, $2)", [id, reason ?? null]);
}

export async function updateTransactionDetails(db: Db, id: string, p: { description?: string; notes?: string; beneficiary?: string; status?: string }) {
  await db.query("select update_transaction_details($1, $2::jsonb)", [id, JSON.stringify(p)]);
}

export const TransactionFilter = z.object({
  q: z.string().max(100).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  account: uuid.optional(),
  category: uuid.optional(),
  merchant: uuid.optional(),
  type: z.enum(["income", "expense", "transfer", "refund", "loan_repayment", "investment_buy", "investment_sell", "opening_balance"]).optional(),
  method: z.string().max(20).optional(),
  min: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  max: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  status: z.enum(["posted", "cleared", "reconciled", "void"]).optional(),
  sort: z.enum(["date", "amount", "description"]).default("date"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(5).max(200).default(25),
  includeVoid: z.coerce.boolean().default(false),
});
export type TransactionFilter = z.infer<typeof TransactionFilter>;

export function parseFilter(params: Record<string, string | string[] | undefined>): TransactionFilter {
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const s = Array.isArray(v) ? v[0] : v;
    if (s !== undefined && s !== "") flat[k] = s;
  }
  const r = TransactionFilter.safeParse(flat);
  return r.success ? r.data : TransactionFilter.parse({});
}

function buildWhere(f: TransactionFilter) {
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replaceAll("$?", `$${args.length}`)); };
  if (f.q) add("(t.description ilike $? or m.merchant_name ilike $? or c.name ilike $? or t.transaction_number ilike $? or coalesce(t.notes,'') ilike $?)", `%${f.q.replace(/[%_]/g, "\\$&")}%`);
  if (f.from) add("t.transaction_date >= $?", f.from);
  if (f.to) add("t.transaction_date <= $?", f.to);
  if (f.account) add("(t.account_id = $? or t.counter_account_id = $?)", f.account);
  if (f.category) add("(t.category_id = $? or c.parent_id = $? or exists (select 1 from transaction_splits s join categories sc on sc.id = s.category_id where s.transaction_id = t.id and (s.category_id = $? or sc.parent_id = $?)))", f.category);
  if (f.merchant) add("t.merchant_id = $?", f.merchant);
  if (f.type) add("t.transaction_type = $?", f.type);
  if (f.method) add("t.payment_method = $?", f.method);
  if (f.min) add("t.amount >= $?", f.min);
  if (f.max) add("t.amount <= $?", f.max);
  if (f.status) add("t.status = $?", f.status);
  else if (!f.includeVoid) where.push("t.status <> 'void'");
  return { where: where.length ? "where " + where.join(" and ") : "", args };
}

export interface TransactionListRow {
  id: string; transaction_number: string; transaction_type: string; transaction_date: string; description: string;
  merchant_name: string | null; merchant_id: string | null; category_name: string | null; category_id: string | null; category_colour: string | null;
  account_name: string; account_id: string; counter_account_name: string | null; payment_method: string | null; amount: string;
  currency: string; status: string; split_count: number; beneficiary: string | null; notes: string | null; signed_amount: string;
}

const SORT: Record<string, string> = { date: "t.transaction_date", amount: "t.amount", description: "t.description" };

/** signed_amount: + inflow / − outflow from the user's point of view (transfers neutral sign = −). */
const SIGNED = `case when t.transaction_type in ('income','refund','investment_sell') then t.amount
                     when t.transaction_type in ('transfer','opening_balance') then t.amount
                     else -t.amount end`;

export async function listTransactions(db: Db, f: TransactionFilter) {
  const { where, args } = buildWhere(f);
  const base = `from transactions t
      left join merchants m on m.id = t.merchant_id
      left join categories c on c.id = t.category_id
      join accounts a on a.id = t.account_id
      left join accounts ca on ca.id = t.counter_account_id ${where}`;
  const total = Number((await db.query(`select count(*) ${base}`, args)).rows[0].count);
  const dir = f.dir === "asc" ? "asc" : "desc";
  const rows = (await db.query(
    `select t.id, t.transaction_number, t.transaction_type, t.transaction_date, t.description, m.merchant_name, t.merchant_id,
            c.name as category_name, t.category_id, c.colour as category_colour, a.account_name, t.account_id, ca.account_name as counter_account_name,
            t.payment_method, t.amount, t.currency, t.status, t.beneficiary, t.notes,
            (select count(*)::int from transaction_splits s where s.transaction_id = t.id) as split_count,
            ${SIGNED} as signed_amount
     ${base} order by ${SORT[f.sort]} ${dir}, t.created_at ${dir} limit ${f.size} offset ${(f.page - 1) * f.size}`, args)).rows as TransactionListRow[];
  return { rows, total, pages: Math.max(1, Math.ceil(total / f.size)) };
}

/** Ledger-based totals for the filtered period (income/expense categories only). */
export async function transactionTotals(db: Db, from: string, to: string, accountId?: string) {
  const r = await db.query(
    `select coalesce(sum(case when category_type = 'income' then credit - debit end),0) as income,
            coalesce(sum(case when category_type = 'expense' then debit - credit end),0) as expenses
       from v_ledger_lines l
      where l.entry_date between $1 and $2 and l.category_type in ('income','expense')
        and ($3::uuid is null or exists (select 1 from journal_lines x where x.journal_entry_id = l.journal_entry_id and x.account_id = $3))`,
    [from, to, accountId ?? null]);
  const { income, expenses } = r.rows[0];
  return { income: money(income), expenses: money(expenses), net: money(D(income).minus(D(expenses))) };
}

export async function getTransaction(db: Db, id: string) {
  const t = (await db.query(
    `select t.*, m.merchant_name, c.name as category_name, a.account_name, ca.account_name as counter_account_name
       from transactions t left join merchants m on m.id = t.merchant_id left join categories c on c.id = t.category_id
       join accounts a on a.id = t.account_id left join accounts ca on ca.id = t.counter_account_id where t.id = $1`, [id])).rows[0];
  if (!t) return null;
  const splits = (await db.query(
    "select s.*, c.name as category_name from transaction_splits s join categories c on c.id = s.category_id where s.transaction_id = $1", [id])).rows;
  const journal = (await db.query(
    `select je.id as entry_id, je.entry_date, je.status as entry_status, jl.debit, jl.credit, jl.currency,
            coalesce(a.account_name, c.name) as ledger_name, case when a.id is not null then 'account' else c.category_type end as ledger_kind
       from journal_entries je join journal_lines jl on jl.journal_entry_id = je.id
       left join accounts a on a.id = jl.account_id left join categories c on c.id = jl.category_id
      where je.transaction_id = $1 order by je.created_at, jl.debit desc`, [id])).rows;
  const documents = (await db.query("select id, document_name, document_type from documents where linked_transaction_id = $1", [id])).rows;
  return { ...t, splits, journal, documents };
}

export async function search(db: Db, q: string) {
  const like = `%${q.replace(/[%_]/g, "\\$&")}%`;
  const [tx, accounts, categories, merchants] = await Promise.all([
    db.query(`select t.id, t.description, t.transaction_date, t.amount, t.transaction_type, m.merchant_name
                from transactions t left join merchants m on m.id = t.merchant_id
               where t.status <> 'void' and (t.description ilike $1 or m.merchant_name ilike $1 or t.transaction_number ilike $1)
               order by t.transaction_date desc limit 8`, [like]),
    db.query("select id, account_name, account_type, institution_name from accounts where account_name ilike $1 or institution_name ilike $1 limit 5", [like]),
    db.query("select id, name, category_type from categories where name ilike $1 and is_active limit 5", [like]),
    db.query("select id, merchant_name from merchants where merchant_name ilike $1 limit 5", [like]),
  ]);
  return { transactions: tx.rows, accounts: accounts.rows, categories: categories.rows, merchants: merchants.rows };
}
