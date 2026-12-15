import { z } from "zod";
import type { Db } from "../db";
import { D, money } from "../finance/decimal";
import { requiredMonthlyContribution } from "../finance/calculations";
import { monthsBetween, nextOccurrence } from "../finance/periods";
import { budgetView } from "./analytics";
import { postTransaction } from "./transactions";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const posMoney = z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/, "Enter a valid amount");
const uuid = z.string().uuid();

// ---------------------------------------------------------------- budgets
export const BudgetInput = z.object({
  budget_name: z.string().trim().min(1).max(100),
  period_type: z.enum(["monthly", "annual", "custom"]),
  start_date: isoDate,
  end_date: isoDate,
  total_budget: posMoney,
  rollover_enabled: z.boolean().default(false),
  allocations: z.array(z.object({ category_id: uuid, allocated_amount: posMoney, alert_threshold: z.coerce.number().min(1).max(200).default(80) })).default([]),
}).refine((b) => b.end_date >= b.start_date, { path: ["end_date"], message: "End date must be after start date" })
  .refine((b) => b.allocations.reduce((a, x) => a.plus(D(x.allocated_amount)), D(0)).lte(D(b.total_budget)), { path: ["allocations"], message: "Category allocations exceed the total budget" })
  .refine((b) => new Set(b.allocations.map((a) => a.category_id)).size === b.allocations.length, { path: ["allocations"], message: "Each category can only be allocated once" });
export type BudgetInput = z.infer<typeof BudgetInput>;

export async function createBudget(db: Db, b: BudgetInput): Promise<string> {
  const id = (await db.query(
    `insert into budgets(budget_name, period_type, start_date, end_date, total_budget, rollover_enabled) values ($1,$2,$3,$4,$5,$6) returning id`,
    [b.budget_name, b.period_type, b.start_date, b.end_date, b.total_budget, b.rollover_enabled])).rows[0].id;
  for (const a of b.allocations) {
    await db.query("insert into budget_categories(budget_id, category_id, allocated_amount, alert_threshold) values ($1,$2,$3,$4)", [id, a.category_id, a.allocated_amount, a.alert_threshold]);
  }
  await db.query("insert into budget_revisions(user_id, budget_id, revision, total_budget, allocations, note) values (auth.uid(), $1, 1, $2, $3, 'Created')", [id, b.total_budget, JSON.stringify(b.allocations)]);
  return id;
}

/** Revise in place, recording the prior figures in budget_revisions. */
export async function reviseBudget(db: Db, id: string, b: Pick<BudgetInput, "total_budget" | "allocations">, note?: string) {
  const cur = (await db.query("select revision from budgets where id = $1 for update", [id])).rows[0];
  if (!cur) throw new Error("Validation: Budget not found");
  const rev = cur.revision + 1;
  await db.query("update budgets set total_budget = $2, revision = $3 where id = $1", [id, b.total_budget, rev]);
  await db.query("delete from budget_categories where budget_id = $1 and not (category_id = any($2::uuid[]))", [id, b.allocations.map((a) => a.category_id)]);
  for (const a of b.allocations) {
    await db.query(
      `insert into budget_categories(budget_id, category_id, allocated_amount, alert_threshold) values ($1,$2,$3,$4)
       on conflict (budget_id, category_id) do update set allocated_amount = excluded.allocated_amount, alert_threshold = excluded.alert_threshold`,
      [id, a.category_id, a.allocated_amount, a.alert_threshold]);
  }
  await db.query("insert into budget_revisions(user_id, budget_id, revision, total_budget, allocations, note) values (auth.uid(), $1, $2, $3, $4, $5)", [id, rev, b.total_budget, JSON.stringify(b.allocations), note ?? null]);
}

export async function listBudgets(db: Db) {
  const ids = (await db.query("select id from budgets order by status = 'active' desc, start_date desc limit 24")).rows;
  const out = [];
  for (const r of ids) out.push((await budgetView(db, r.id))!);
  return out;
}

export async function budgetHistory(db: Db, id: string) {
  return (await db.query("select revision, total_budget, allocations, note, created_at from budget_revisions where budget_id = $1 order by revision desc", [id])).rows;
}

/** Create next period's budget from `id` (used by monthly reset automation and the UI). Rollover adds unspent amounts. */
export async function rollBudgetForward(db: Db, id: string): Promise<string | null> {
  const v = await budgetView(db, id);
  if (!v) return null;
  const nextStart = new Date(v.end_date + "T00:00:00Z");
  nextStart.setUTCDate(nextStart.getUTCDate() + 1);
  const start = nextStart.toISOString().slice(0, 10);
  const end = v.period_type === "annual"
    ? new Date(Date.UTC(nextStart.getUTCFullYear() + 1, nextStart.getUTCMonth(), 0)).toISOString().slice(0, 10)
    : v.period_type === "monthly" ? new Date(Date.UTC(nextStart.getUTCFullYear(), nextStart.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
    : new Date(nextStart.getTime() + (Date.parse(v.end_date) - Date.parse(v.start_date))).toISOString().slice(0, 10);
  const exists = await db.query("select id from budgets where period_type = $1 and start_date = $2 and status = 'active'", [v.period_type, start]);
  if (exists.rowCount) return exists.rows[0].id;
  const carry = (x: { remaining: string }) => (v.rollover_enabled && D(x.remaining).gt(0) ? D(x.remaining) : D(0));
  const allocations = v.categories.map((c) => ({ category_id: c.category_id, allocated_amount: money(D(c.allocated).plus(carry(c)), 2), alert_threshold: Number(c.alert_threshold) }));
  const allocated = allocations.reduce((a, x) => a.plus(D(x.allocated_amount)), D(0));
  const rolled = D(v.total_budget).plus(carry({ remaining: v.remaining }));
  const total = rolled.gt(allocated) ? rolled : allocated;
  const newId = await createBudget(db, BudgetInput.parse({
    budget_name: v.budget_name, period_type: v.period_type, start_date: start, end_date: end, total_budget: money(total, 2),
    rollover_enabled: v.rollover_enabled, allocations,
  }));
  await db.query("update budgets set status = 'closed' where id = $1", [id]);
  await db.query("update budgets set previous_budget_id = $2 where id = $1", [newId, id]);
  return newId;
}

// ---------------------------------------------------------------- recurring
export const RecurringInput = z.object({
  rule_name: z.string().trim().min(1).max(100),
  transaction_type: z.enum(["income", "expense", "transfer"]),
  payment_kind: z.enum(["credit_card_bill", "emi", "insurance", "rent", "utility", "subscription", "sip", "salary", "other"]),
  amount: posMoney.refine((v) => D(v).gt(0), "Amount must be greater than zero"),
  category_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  account_id: uuid,
  counter_account_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  merchant_name: z.string().trim().max(120).optional(),
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]),
  interval_value: z.coerce.number().int().min(1).max(52).default(1),
  start_date: isoDate,
  end_date: isoDate.optional().or(z.literal("")).transform((v) => v || undefined),
  auto_post: z.boolean().default(false),
}).superRefine((r, ctx) => {
  if (r.transaction_type === "transfer" && !r.counter_account_id) ctx.addIssue({ code: "custom", path: ["counter_account_id"], message: "Choose the destination account" });
  if (r.transaction_type !== "transfer" && !r.category_id) ctx.addIssue({ code: "custom", path: ["category_id"], message: "Choose a category" });
  if (r.end_date && r.end_date < r.start_date) ctx.addIssue({ code: "custom", path: ["end_date"], message: "End date must be after start date" });
});
export type RecurringInput = z.infer<typeof RecurringInput>;

export async function createRecurringRule(db: Db, r: RecurringInput): Promise<string> {
  return (await db.query(
    `insert into recurring_rules(rule_name, transaction_type, payment_kind, amount, category_id, account_id, counter_account_id, merchant_name,
       frequency, interval_value, start_date, end_date, next_run_date, auto_post)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$11,$13) returning id`,
    [r.rule_name, r.transaction_type, r.payment_kind, r.amount, r.category_id ?? null, r.account_id, r.counter_account_id ?? null, r.merchant_name || null,
      r.frequency, r.interval_value, r.start_date, r.end_date ?? null, r.auto_post])).rows[0].id;
}

export async function listRecurringRules(db: Db) {
  return (await db.query(
    `select r.*, a.account_name, ca.account_name as counter_account_name, c.name as category_name
       from recurring_rules r join accounts a on a.id = r.account_id left join accounts ca on ca.id = r.counter_account_id
       left join categories c on c.id = r.category_id order by r.is_active desc, r.next_run_date`)).rows;
}

export async function listOccurrences(db: Db, limit = 50) {
  return (await db.query(
    `select o.*, r.rule_name, r.amount, r.payment_kind from scheduled_occurrences o join recurring_rules r on r.id = o.recurring_rule_id
      order by o.scheduled_date desc limit $1`, [limit])).rows;
}

export function occurrenceKey(ruleId: string, date: string) { return `rec:${ruleId}:${date}`; }

/**
 * Materialise every due occurrence (scheduled_date <= asOf) of a rule. Idempotent:
 * unique (rule, date) on occurrences + unique idempotency key on transactions.
 * auto_post rules post immediately; others stay pending for confirmation.
 */
export async function materialiseRule(db: Db, ruleId: string, asOf: string): Promise<{ created: number; posted: number; failed: number }> {
  const rule = (await db.query("select * from recurring_rules where id = $1 for update", [ruleId])).rows[0];
  const res = { created: 0, posted: 0, failed: 0 };
  if (!rule || !rule.is_active) return res;
  const anchor = Number(String(rule.start_date).slice(8, 10));
  let date: string = rule.next_run_date;
  let guard = 0;
  while (date <= asOf && (!rule.end_date || date <= rule.end_date) && guard++ < 400) {
    const key = occurrenceKey(rule.id, date);
    const ins = await db.query(
      `insert into scheduled_occurrences(recurring_rule_id, scheduled_date, idempotency_key) values ($1,$2,$3)
       on conflict (recurring_rule_id, scheduled_date) do nothing returning id`, [rule.id, date, key]);
    if (ins.rowCount) res.created++;
    if (rule.auto_post) {
      const occ = (await db.query("select id, status from scheduled_occurrences where recurring_rule_id = $1 and scheduled_date = $2", [rule.id, date])).rows[0];
      if (occ.status === "pending" || occ.status === "failed") {
        await db.query("savepoint occ");
        try {
          await postOccurrenceInternal(db, rule, occ.id, date);
          await db.query("release savepoint occ");
          res.posted++;
        } catch (e) {
          await db.query("rollback to savepoint occ");
          await db.query("update scheduled_occurrences set status = 'failed', error = $2 where id = $1", [occ.id, (e as Error).message.slice(0, 500)]);
          res.failed++;
        }
      }
    }
    date = nextOccurrence(date, rule.frequency, rule.interval_value, rule.frequency === "weekly" || rule.frequency === "daily" ? undefined : anchor);
  }
  const done = rule.end_date && date > rule.end_date;
  await db.query("update recurring_rules set next_run_date = $2, is_active = $3 where id = $1", [rule.id, date, !done]);
  return res;
}

async function postOccurrenceInternal(db: Db, rule: Record<string, string>, occurrenceId: string, date: string) {
  const txId = await postTransaction(db, {
    transaction_type: rule.transaction_type as "income" | "expense" | "transfer", transaction_date: date, amount: money(rule.amount),
    description: rule.rule_name, account_id: rule.account_id, counter_account_id: rule.counter_account_id ?? undefined,
    category_id: rule.category_id ?? undefined, merchant_name: rule.merchant_name ?? undefined, payment_method: "auto_debit",
    status: "posted", idempotency_key: occurrenceKey(rule.id, date), source: "recurring",
  });
  await db.query("update scheduled_occurrences set status = 'posted', generated_transaction_id = $2, error = null where id = $1", [occurrenceId, txId]);
  return txId;
}

/** User confirms a pending occurrence (optionally with a different amount). */
export async function postOccurrence(db: Db, occurrenceId: string, amount?: string) {
  const occ = (await db.query("select * from scheduled_occurrences where id = $1 for update", [occurrenceId])).rows[0];
  if (!occ) throw new Error("Validation: Occurrence not found");
  if (occ.status === "posted") return occ.generated_transaction_id;
  const rule = (await db.query("select * from recurring_rules where id = $1", [occ.recurring_rule_id])).rows[0];
  return postOccurrenceInternal(db, { ...rule, amount: amount ?? rule.amount }, occ.id, occ.scheduled_date);
}

export async function skipOccurrence(db: Db, occurrenceId: string) {
  await db.query("update scheduled_occurrences set status = 'skipped' where id = $1 and status in ('pending','failed')", [occurrenceId]);
}

/** "Pay now" for a rule's upcoming date: materialise that date then post it. */
export async function postRuleNow(db: Db, ruleId: string) {
  const rule = (await db.query("select next_run_date from recurring_rules where id = $1", [ruleId])).rows[0];
  if (!rule) throw new Error("Validation: Rule not found");
  await db.query(
    `insert into scheduled_occurrences(recurring_rule_id, scheduled_date, idempotency_key) values ($1,$2,$3) on conflict (recurring_rule_id, scheduled_date) do nothing`,
    [ruleId, rule.next_run_date, occurrenceKey(ruleId, rule.next_run_date)]);
  const occ = (await db.query("select id from scheduled_occurrences where recurring_rule_id = $1 and scheduled_date = $2", [ruleId, rule.next_run_date])).rows[0];
  const tx = await postOccurrence(db, occ.id);
  const r = (await db.query("select * from recurring_rules where id = $1", [ruleId])).rows[0];
  const anchor = Number(String(r.start_date).slice(8, 10));
  await db.query("update recurring_rules set next_run_date = $2 where id = $1", [ruleId, nextOccurrence(r.next_run_date, r.frequency, r.interval_value, ["weekly", "daily"].includes(r.frequency) ? undefined : anchor)]);
  return tx;
}

// ---------------------------------------------------------------- goals
export const GoalInput = z.object({
  goal_name: z.string().trim().min(1).max(100),
  goal_type: z.enum(["emergency_fund", "home", "car", "vacation", "retirement", "wealth", "education", "custom"]),
  target_amount: posMoney.refine((v) => D(v).gt(0), "Target must be greater than zero"),
  target_date: isoDate,
  expected_return: z.coerce.number().min(-50).max(100).default(0),
  priority: z.enum(["high", "medium", "low"]).default("medium"),
  linked_account_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
});

export async function createGoal(db: Db, g: z.infer<typeof GoalInput>) {
  return (await db.query(
    `insert into financial_goals(goal_name, goal_type, target_amount, target_date, expected_return, priority, linked_account_id)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [g.goal_name, g.goal_type, g.target_amount, g.target_date, g.expected_return, g.priority, g.linked_account_id ?? null])).rows[0].id as string;
}

export async function addGoalContribution(db: Db, goalId: string, amount: string, date: string, note?: string) {
  await db.query("insert into goal_contributions(goal_id, amount, contribution_date, note) values ($1,$2,$3,$4)", [goalId, amount, date, note ?? null]);
}

export async function listGoals(db: Db, today: string) {
  const rows = (await db.query(
    `select g.*, (select coalesce(json_agg(c order by c.contribution_date desc), '[]') from (select contribution_date, amount, note from goal_contributions where goal_id = g.id order by contribution_date desc limit 5) c) as recent
       from financial_goals g order by g.status = 'active' desc, g.priority, g.target_date`)).rows;
  return rows.map((g) => {
    const months = Math.max(0, monthsBetween(today, g.target_date));
    const required = requiredMonthlyContribution(g.target_amount, g.current_amount, months, g.expected_return);
    const pct = D(g.current_amount).div(D(g.target_amount)).times(100);
    return { ...g, months_left: months, required_monthly: money(required), completion: pct.toFixed(2) };
  });
}
