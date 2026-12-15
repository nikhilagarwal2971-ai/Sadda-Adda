import { inSeries, type Db } from "../db";
import { D, money } from "../finance/decimal";
import {
  calculateBudgetUtilisation, calculateCashFlow, calculateCategoryBreakdown, calculateMonthlyExpenses, calculateMonthlyIncome,
  calculateSavings, calculateSavingsRate, percentChange, type Granularity,
} from "../finance/calculations";
import { addDays, monthKeys } from "../finance/periods";

export async function periodLines(db: Db, from: string, to: string) {
  return (await db.query(
    `select entry_date, category_type, root_category_id, debit, credit from v_ledger_lines
      where entry_date between $1 and $2 and category_type in ('income','expense')`, [from, to])).rows as
    { entry_date: string; category_type: string; root_category_id: string; debit: string; credit: string }[];
}

export interface PeriodMetrics { income: string; expenses: string; savings: string; savingsRate: string | null }

export function metricsFromLines(lines: Awaited<ReturnType<typeof periodLines>>): PeriodMetrics {
  const income = calculateMonthlyIncome(lines);
  const expenses = calculateMonthlyExpenses(lines);
  const rate = calculateSavingsRate(income, expenses);
  return { income: money(income), expenses: money(expenses), savings: money(calculateSavings(income, expenses)), savingsRate: rate ? rate.toFixed(2) : null };
}

export interface MetricComparison { current: string | null; previous: string | null; change: string | null; changePct: string | null }

export function compare(cur: string | null, prev: string | null): MetricComparison {
  if (cur === null || prev === null) return { current: cur, previous: prev, change: null, changePct: null };
  const pc = percentChange(cur, prev);
  return { current: cur, previous: prev, change: money(D(cur).minus(D(prev))), changePct: pc ? pc.toFixed(2) : null };
}

export async function cashFlowSeries(db: Db, today: string, g: Granularity, count = 12) {
  let from: string;
  let keys: string[];
  if (g === "month") {
    const [y, m] = today.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - count, 1)).toISOString().slice(0, 10);
    from = start;
    keys = monthKeys(start, today);
  } else {
    const d = new Date(today + "T00:00:00Z");
    const monday = addDays(today, -((d.getUTCDay() + 6) % 7));
    from = addDays(monday, -7 * (count - 1));
    keys = Array.from({ length: count }, (_, i) => addDays(from, 7 * i));
  }
  const lines = await periodLines(db, from, today);
  return calculateCashFlow(lines, g, keys).map((b) => ({ key: b.key, income: money(b.income), expenses: money(b.expenses), net: money(b.net) }));
}

export async function categoryBreakdown(db: Db, cur: { start: string; end: string }, prev: { start: string; end: string }) {
  const [curLines, prevLines, cats] = await inSeries([
    () => periodLines(db, cur.start, cur.end), () => periodLines(db, prev.start, prev.end),
    () => db.query("select id, name, colour from categories where parent_id is null and category_type = 'expense'")]);
  const prevMap = new Map(calculateCategoryBreakdown(prevLines.filter((l) => l.category_type === "expense")).map((r) => [r.categoryId, r.amount]));
  const catMap = new Map(cats.rows.map((c) => [c.id, c]));
  return calculateCategoryBreakdown(curLines.filter((l) => l.category_type === "expense")).map((r) => {
    const p = prevMap.get(r.categoryId);
    const pc = p ? percentChange(r.amount, p) : null;
    return {
      categoryId: r.categoryId, name: catMap.get(r.categoryId)?.name ?? "Uncategorised", colour: catMap.get(r.categoryId)?.colour ?? "#A3ACBD",
      amount: money(r.amount), percent: r.percent.toFixed(2), previous: p ? money(p) : null, changePct: pc ? pc.toFixed(2) : null,
    };
  });
}

/** Expense actuals per category (children roll into parents) for a date range. */
export async function categoryActuals(db: Db, from: string, to: string): Promise<Map<string, string>> {
  const r = await db.query(
    `select c.id, coalesce(sum(l.debit - l.credit), 0) as actual
       from categories c
       left join v_ledger_lines l on (l.category_id = c.id or l.category_parent_id = c.id) and l.entry_date between $1 and $2
      where c.category_type = 'expense' group by c.id`, [from, to]);
  return new Map(r.rows.map((x) => [x.id, money(x.actual)]));
}

export interface BudgetView {
  id: string; budget_name: string; period_type: string; start_date: string; end_date: string; total_budget: string; status: string;
  rollover_enabled: boolean; revision: number; actual: string; remaining: string; percent: string; overallStatus: string;
  categories: { id: string; category_id: string; name: string; colour: string | null; allocated: string; actual: string; remaining: string; percent: string; status: string; alert_threshold: string }[];
}

export async function budgetView(db: Db, budgetId: string): Promise<BudgetView | null> {
  const b = (await db.query("select * from budgets where id = $1", [budgetId])).rows[0];
  if (!b) return null;
  const actuals = await categoryActuals(db, b.start_date, b.end_date);
  const total = await periodLines(db, b.start_date, b.end_date);
  const actual = calculateMonthlyExpenses(total);
  const cats = (await db.query(
    `select bc.*, c.name, c.colour from budget_categories bc join categories c on c.id = bc.category_id where bc.budget_id = $1 order by bc.allocated_amount desc`, [budgetId])).rows;
  const u = calculateBudgetUtilisation(b.total_budget, actual, 90);
  return {
    ...b, actual: money(actual), remaining: money(u.remaining), percent: u.percent.toFixed(2), overallStatus: u.status,
    categories: cats.map((c) => {
      const cu = calculateBudgetUtilisation(c.allocated_amount, actuals.get(c.category_id) ?? 0, c.alert_threshold);
      return { id: c.id, category_id: c.category_id, name: c.name, colour: c.colour, allocated: money(cu.allocated), actual: money(cu.actual), remaining: money(cu.remaining), percent: cu.percent.toFixed(2), status: cu.status, alert_threshold: c.alert_threshold };
    }),
  };
}

export async function activeBudgetFor(db: Db, date: string): Promise<BudgetView | null> {
  const r = await db.query(
    `select id from budgets where status = 'active' and $1 between start_date and end_date
      order by case period_type when 'monthly' then 0 when 'custom' then 1 else 2 end, start_date desc limit 1`, [date]);
  return r.rows[0] ? budgetView(db, r.rows[0].id) : null;
}
