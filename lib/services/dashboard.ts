import { inSeries, type Db } from "../db";
import { D, money } from "../finance/decimal";
import { previousPeriod, resolvePeriod, type PeriodKey, addDays } from "../finance/periods";
import { formatMoney } from "../format";
import { activeBudgetFor, cashFlowSeries, categoryBreakdown, compare, metricsFromLines, periodLines, type BudgetView } from "./analytics";
import { creditCardSummaries, getProfile, listAccounts, netWorthHistory, netWorthSummary } from "./core";
import { listTransactions, TransactionFilter } from "./transactions";
import { upcomingPayments, type UpcomingPayment } from "./upcoming";

export interface Insight { id: string; tone: "positive" | "negative" | "neutral" | "warning"; text: string; href?: string }

export function buildInsights(input: {
  currency: string; locale: string;
  categories: { categoryId: string; name: string; amount: string; previous: string | null; changePct: string | null }[];
  savingsRateNow: string | null; savingsRatePrev: string | null; periodLabel: string;
  budget: BudgetView | null; upcoming: UpcomingPayment[];
  cards: { card_name: string; utilisation: string }[];
  expiringDocs: { document_name: string; expiry_date: string; days: number }[];
}): Insight[] {
  const out: Insight[] = [];
  const fmt = (v: string) => formatMoney(v, input.currency, input.locale, { dp: 0 });
  const movers = input.categories
    .filter((c) => c.changePct !== null && c.previous !== null && D(c.amount).minus(D(c.previous)).abs().gte(500))
    .sort((a, b) => D(b.changePct!).abs().comparedTo(D(a.changePct!).abs()));
  for (const c of movers.slice(0, 2)) {
    const pct = D(c.changePct!);
    const up = pct.gt(0);
    out.push({ id: `cat-${c.categoryId}`, tone: up ? "warning" : "positive", href: `/transactions?category=${c.categoryId}`,
      text: `Your ${c.name.toLowerCase()} expenses ${up ? "increased" : "decreased"} by ${pct.abs().toFixed(0)}% compared with the previous period (${fmt(c.previous!)} → ${fmt(c.amount)}).` });
  }
  if (input.savingsRateNow !== null && input.savingsRatePrev !== null) {
    const pp = D(input.savingsRateNow).minus(D(input.savingsRatePrev));
    if (pp.abs().gte(1)) out.push({ id: "savings-rate", tone: pp.gt(0) ? "positive" : "negative",
      text: `Your savings rate ${pp.gt(0) ? "improved" : "fell"} by ${pp.abs().toFixed(1)} percentage points to ${D(input.savingsRateNow).toFixed(1)}%.` });
  }
  if (input.budget) {
    for (const c of input.budget.categories.filter((x) => x.status !== "on_track").slice(0, 2)) {
      out.push({ id: `budget-${c.category_id}`, tone: c.status === "exceeded" ? "negative" : "warning", href: "/budgets",
        text: c.status === "exceeded"
          ? `${c.name} is over budget by ${fmt(D(c.remaining).neg().toString())} (${D(c.percent).toFixed(0)}% used).`
          : `${c.name} has used ${D(c.percent).toFixed(0)}% of its budget — ${fmt(c.remaining)} left.` });
    }
  }
  for (const p of input.upcoming.filter((u) => ["insurance", "credit_card_bill", "emi"].includes(u.kind) && u.days >= 0 && u.days <= 15).slice(0, 2)) {
    const what = p.kind === "insurance" ? "insurance renewal" : p.kind === "emi" ? "EMI" : "credit card bill";
    out.push({ id: `due-${p.key}`, tone: "neutral", href: "/recurring", text: `Your ${p.name} ${what} of ${fmt(p.amount)} is due in ${p.days} day${p.days === 1 ? "" : "s"}.` });
  }
  for (const p of input.upcoming.filter((u) => u.status === "overdue").slice(0, 1)) {
    out.push({ id: `overdue-${p.key}`, tone: "negative", href: "/recurring", text: `${p.name} (${fmt(p.amount)}) is overdue since ${p.due_date}.` });
  }
  for (const c of input.cards.filter((c) => D(c.utilisation).gte(30)).slice(0, 1)) {
    out.push({ id: `util-${c.card_name}`, tone: "warning", href: "/cards", text: `${c.card_name} utilisation is ${D(c.utilisation).toFixed(0)}% — keeping it under 30% helps your credit score.` });
  }
  for (const d of input.expiringDocs.slice(0, 1)) {
    out.push({ id: `doc-${d.document_name}`, tone: "neutral", href: "/documents", text: `${d.document_name} expires in ${d.days} days (${d.expiry_date}).` });
  }
  return out;
}

export async function expiringDocuments(db: Db, today: string, days = 30) {
  return (await db.query(
    `select id, document_name, expiry_date, (expiry_date - $1::date) as days from documents
      where expiry_date between $1::date and $1::date + $2::int order by expiry_date`, [today, days])).rows as { id: string; document_name: string; expiry_date: string; days: number }[];
}

export async function dashboardData(db: Db, today: string, periodKey: PeriodKey, custom?: { start?: string; end?: string }, granularity: "week" | "month" = "month") {
  const profile = await getProfile(db);
  const period = resolvePeriod(periodKey, today, profile.financial_year_start_month, custom);
  const prev = previousPeriod(period);
  const [cur, pre] = await inSeries([() => periodLines(db, period.start, period.end), () => periodLines(db, prev.start, prev.end)]);
  const m = metricsFromLines(cur);
  const p = metricsFromLines(pre);
  const [cashflow, categories, budget, accounts, recent, upcoming, nw, history, cards, docs] = [
    await cashFlowSeries(db, today, granularity, 12),
    await categoryBreakdown(db, period, prev),
    await activeBudgetFor(db, today),
    await listAccounts(db),
    await listTransactions(db, TransactionFilter.parse({ size: 8 })),
    await upcomingPayments(db, today, 30),
    await netWorthSummary(db),
    await netWorthHistory(db, 12, today),
    await creditCardSummaries(db),
    await expiringDocuments(db, today),
  ];
  // monthly movement: current net worth vs last month-end
  const lastMonthEnd = history.length >= 2 ? history[history.length - 2] : null;
  const movement = lastMonthEnd ? money(D(nw.netWorth).minus(D(lastMonthEnd.netWorth))) : null;
  const growth = lastMonthEnd && !D(lastMonthEnd.netWorth).isZero()
    ? D(nw.netWorth).minus(D(lastMonthEnd.netWorth)).div(D(lastMonthEnd.netWorth).abs()).times(100).toFixed(2) : null;
  const historyWithCurrent = history.map((h, i) => (i === history.length - 1 ? { ...h, netWorth: nw.netWorth } : h));

  return {
    profile, period, previous: prev,
    metrics: {
      income: compare(m.income, p.income), expenses: compare(m.expenses, p.expenses),
      savings: compare(m.savings, p.savings), savingsRate: compare(m.savingsRate, p.savingsRate),
    },
    cashflow, categories, budget, accounts, recent: recent.rows, upcoming,
    netWorth: { ...nw, movement, growth, history: historyWithCurrent },
    insights: buildInsights({
      currency: profile.base_currency, locale: profile.locale, categories, savingsRateNow: m.savingsRate, savingsRatePrev: p.savingsRate,
      periodLabel: period.label, budget, upcoming, cards, expiringDocs: docs,
    }),
  };
}

/** Lightweight data for the right-hand context panel (shown on every page). */
export async function contextPanelData(db: Db, today: string) {
  const profile = await getProfile(db);
  const [upcoming, recent, budget, unread] = await inSeries([
    () => upcomingPayments(db, today, 14),
    () => listTransactions(db, TransactionFilter.parse({ size: 5 })),
    () => activeBudgetFor(db, today),
    () => db.query("select count(*)::int as n from notifications where read_at is null and status <> 'dismissed'")]);
  const prevStart = addDays(today, -30);
  const [cur, prevLines] = await inSeries([() => periodLines(db, prevStart, today), () => periodLines(db, addDays(prevStart, -30), addDays(prevStart, -1))]);
  const c = metricsFromLines(cur);
  const pr = metricsFromLines(prevLines);
  return {
    profile, upcoming: upcoming.slice(0, 5), recent: recent.rows,
    alerts: budget ? budget.categories.filter((x) => x.status !== "on_track") : [],
    unread: unread.rows[0].n as number,
    insights: buildInsights({ currency: profile.base_currency, locale: profile.locale, categories: [], savingsRateNow: c.savingsRate, savingsRatePrev: pr.savingsRate,
      periodLabel: "30 days", budget, upcoming, cards: [], expiringDocs: [] }).slice(0, 3),
  };
}
