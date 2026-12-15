import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, CalendarClock, CreditCard, Landmark, Lightbulb, PiggyBank, Percent, Plus, Wallet } from "lucide-react";
import { CashFlowChart, DonutChart, Sparkline } from "@/components/charts";
import { PeriodSelector } from "@/components/PeriodSelector";
import { TransactionTable } from "@/components/transactions/TransactionTable";
import { AddTransactionButton } from "@/components/transactions/TransactionForm";
import { Card, EmptyState, label, MetricCard, Money, Progress, StatusBadge, Trend } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import type { PeriodKey } from "@/lib/finance/periods";
import { formatDate, formatMoney } from "@/lib/format";
import { loadLookups, sp, userQuery, type SearchParams } from "@/lib/page";
import { dashboardData } from "@/lib/services/dashboard";

export const metadata = { title: "Dashboard" };
const PERIODS = ["this_month", "last_month", "this_quarter", "this_fy", "last_fy", "custom"];

function greeting(tz: string) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

const ACCOUNT_ICON: Record<string, typeof Wallet> = { credit_card: CreditCard, loan: Landmark, investment: ArrowUpRight, fixed_deposit: PiggyBank };

export default async function DashboardPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const periodKey = (PERIODS.includes(sp(params, "period") ?? "") ? sp(params, "period") : "this_month") as PeriodKey;
  const g = sp(params, "g") === "week" ? "week" : "month";
  const { d, ctx, lookups } = await userQuery(async (db, ctx) => ({
    d: await dashboardData(db, ctx.today, periodKey, { start: sp(params, "start"), end: sp(params, "end") }, g), ctx, lookups: await loadLookups(db),
  }));
  const fmt = ctx.fmt;
  const first = (d.profile.full_name || "there").split(" ")[0];
  const q = (extra: Record<string, string>) => {
    const p = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
    Object.entries(extra).forEach(([k, v]) => p.set(k, v));
    return `/?${p.toString()}`;
  };
  const totalExpense = d.categories.reduce((a, c) => a.plus(D(c.amount)), D(0));

  if (d.accounts.length === 0) {
    return (
      <>
        <div><h1 className="page-title">{greeting(d.profile.timezone)}, {first}</h1><p className="page-sub">Here is your financial overview.</p></div>
        <div className="card">
          <EmptyState icon={<Wallet size={20} />} title="Let's set up your first account" text="Add a bank account, cash wallet or credit card with its opening balance. Every figure on this dashboard is derived from your own ledger."
            action={<Link className="btn btn-primary" href="/accounts?new=1"><Plus size={16} /> Add an account</Link>} />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{greeting(d.profile.timezone)}, {first}</h1>
          <p className="page-sub">Here is your financial overview · {d.period.label} ({formatDate(d.period.start)} – {formatDate(d.period.end)})</p>
        </div>
        <PeriodSelector value={periodKey} start={d.period.start} end={d.period.end} />
      </div>

      <section className="hero" aria-label="Net worth">
        <Link href="/net-worth" className="cover" aria-label="Open net worth analysis" />
        <div>
          <div className="micro">Total net worth</div>
          <div className="hero-figure" data-testid="net-worth">{formatMoney(d.netWorth.netWorth, fmt.currency, fmt.locale)}</div>
          <div className="hero-stats">
            <div><span>Total assets</span><strong>{formatMoney(d.netWorth.totalAssets, fmt.currency, fmt.locale)}</strong></div>
            <div><span>Total liabilities</span><strong>{formatMoney(d.netWorth.totalLiabilities, fmt.currency, fmt.locale)}</strong></div>
            <div><span>This month</span><strong>{d.netWorth.movement ? formatMoney(d.netWorth.movement, fmt.currency, fmt.locale, { sign: true }) : "—"}</strong></div>
          </div>
        </div>
        <div className="stack" style={{ position: "relative", zIndex: 0 }}>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <span className="hero-chip">{d.netWorth.growth !== null ? `${D(d.netWorth.growth).gt(0) ? "▲" : D(d.netWorth.growth).lt(0) ? "▼" : ""} ${D(d.netWorth.growth).abs().toFixed(2)}% vs last month-end` : "Growth: not enough history"}</span>
          </div>
          <Sparkline data={d.netWorth.history.map((h) => ({ date: h.date, value: h.netWorth }))} height={96} />
        </div>
      </section>

      <div className="grid g4">
        <MetricCard testId="metric-income" label="Total income" icon={<ArrowDownLeft size={16} />} fmt={fmt} value={d.metrics.income.current} previous={d.metrics.income.previous} change={d.metrics.income.change} changePct={d.metrics.income.changePct} />
        <MetricCard testId="metric-expenses" label="Total expenses" icon={<ArrowUpRight size={16} />} fmt={fmt} value={d.metrics.expenses.current} previous={d.metrics.expenses.previous} change={d.metrics.expenses.change} changePct={d.metrics.expenses.changePct} inverse />
        <MetricCard testId="metric-savings" label="Net savings" icon={<PiggyBank size={16} />} fmt={fmt} value={d.metrics.savings.current} previous={d.metrics.savings.previous} change={d.metrics.savings.change} changePct={d.metrics.savings.changePct} />
        <MetricCard testId="metric-rate" label="Savings rate" icon={<Percent size={16} />} fmt={fmt} value={d.metrics.savingsRate.current} previous={d.metrics.savingsRate.previous} change={d.metrics.savingsRate.change} changePct={null} isPercent />
      </div>

      <Card title="Cash flow analysis" action={
        <div className="segmented" role="group" aria-label="Granularity">
          <Link href={q({ g: "week" })} aria-current={g === "week"}>Weekly</Link>
          <Link href={q({ g: "month" })} aria-current={g === "month"}>Monthly</Link>
        </div>}>
        <CashFlowChart data={d.cashflow} granularity={g} />
      </Card>

      <div className="grid g-2-1">
        <Card title="Expense breakdown" action={<span className="meta">{d.period.label}</span>}>
          {d.categories.length === 0 ? <EmptyState title="No expenses in this period" text="Expenses you post will be grouped by category here." /> : (
            <DonutChart centerLabel="Total spent" centerValue={formatMoney(totalExpense.toString(), fmt.currency, fmt.locale, { dp: 0 })}
              data={d.categories.map((c) => ({
                label: c.name, value: c.amount, colour: c.colour, percent: c.percent,
                sub: c.changePct !== null ? `${D(c.changePct).gt(0) ? "+" : ""}${D(c.changePct).toFixed(0)}% vs prev` : c.previous === null ? "new" : undefined,
                href: `/transactions?category=${c.categoryId}&from=${d.period.start}&to=${d.period.end}`,
              }))} />
          )}
        </Card>
        <Card title="Budget performance" action={<Link className="card-link" href="/budgets">Manage</Link>}>
          {!d.budget ? <EmptyState icon={<PiggyBank size={20} />} title="No active budget" text="Create a monthly budget to track spending against plan." action={<Link className="btn btn-sm" href="/budgets">Create budget</Link>} /> : (
            <div className="stack">
              <div className="row-between"><span className="meta">Spent</span><span className="meta">{D(d.budget.percent).toFixed(0)}% used</span></div>
              <div className="row-between"><strong className="money" style={{ fontSize: 20 }}>{formatMoney(d.budget.actual, fmt.currency, fmt.locale)}</strong><span className="meta">of <Money value={d.budget.total_budget} fmt={fmt} /></span></div>
              <Progress percent={d.budget.percent} status={d.budget.overallStatus} label="Overall budget used" />
              <div className="meta">{D(d.budget.remaining).gte(0) ? <>Remaining <Money value={d.budget.remaining} fmt={fmt} className="pos" /></> : <>Over by <Money value={D(d.budget.remaining).neg().toString()} fmt={fmt} className="neg" /></>}</div>
              <div className="stack" style={{ marginTop: 6 }}>
                {d.budget.categories.slice(0, 5).map((c) => (
                  <div key={c.id} className="stack" style={{ gap: 5 }}>
                    <div className="row-between" style={{ fontSize: 13 }}><span>{c.name} {c.status !== "on_track" && <StatusBadge status={c.status} />}</span><span className="money meta">{formatMoney(c.actual, fmt.currency, fmt.locale, { dp: 0 })} / {formatMoney(c.allocated, fmt.currency, fmt.locale, { dp: 0 })}</span></div>
                    <Progress percent={c.percent} status={c.status} label={`${c.name} budget used`} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card title="Accounts" action={<Link className="card-link" href="/accounts">All accounts</Link>}>
        <div className="grid g-auto">
          {d.accounts.map((a) => {
            const Icon = ACCOUNT_ICON[a.account_type] ?? Wallet;
            return (
              <Link key={a.account_id} href={`/accounts/${a.account_id}`} className="card card-tight acct-card" style={{ boxShadow: "none" }}>
                <div className="row-between"><span className={`icon-tile ${a.is_liability ? "neg" : ""}`} aria-hidden><Icon size={16} /></span><span className="badge">{label(a.account_type)}</span></div>
                <div><div style={{ fontWeight: 600 }} className="truncate">{a.account_name}</div><div className="meta">{a.institution_name ?? "—"}</div></div>
                <div className={`money ${a.is_liability && D(a.balance).gt(0) ? "neg" : ""}`} style={{ fontSize: 18, fontWeight: 700 }}>{a.is_liability && D(a.balance).gt(0) ? "−" : ""}{formatMoney(D(a.balance).abs().toString(), a.currency, fmt.locale)}</div>
              </Link>
            );
          })}
        </div>
      </Card>

      <div className="grid g-2-1">
        <Card title="Recent transactions" action={<div className="row"><Link className="card-link" href="/transactions">View all</Link><AddTransactionButton lookups={lookups} label="Add" className="btn btn-sm" /></div>}>
          {d.recent.length === 0 ? <EmptyState title="No transactions yet" text="Post your first income or expense to see it here." /> : <TransactionTable rows={d.recent} fmt={fmt} compact />}
        </Card>
        <div className="stack-lg">
          <Card title="Upcoming payments" action={<Link className="card-link" href="/recurring">Schedule</Link>}>
            {d.upcoming.length === 0 ? <p className="meta">No payments due in the next 30 days.</p> : (
              <div className="list">
                {d.upcoming.slice(0, 6).map((u) => (
                  <div key={u.key} className="list-item">
                    <span className={`icon-tile ${u.status === "overdue" ? "neg" : u.status === "due_soon" ? "warn" : ""}`} aria-hidden><CalendarClock size={16} /></span>
                    <div className="grow"><div className="truncate" style={{ fontWeight: 600, fontSize: 13 }}>{u.name}</div><div className="meta">{formatDate(u.due_date)} · {u.account_name}</div></div>
                    <div className="right"><Money value={u.amount} fmt={fmt} /><div><StatusBadge status={u.status} /></div></div>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card title="Financial insights">
            {d.insights.length === 0 ? <p className="meta">Insights appear as your history builds up — we compare each period with the one before.</p> : (
              <div className="stack">
                {d.insights.map((i) => {
                  const body = <><Lightbulb size={16} className={i.tone === "positive" ? "pos" : i.tone === "negative" ? "neg" : i.tone === "warning" ? "warn" : "muted"} style={{ flex: "none", marginTop: 1 }} aria-hidden /><span>{i.text}</span></>;
                  return i.href ? <Link key={i.id} href={i.href} className="insight">{body}</Link> : <div key={i.id} className="insight">{body}</div>;
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
      <p className="meta">Savings rate change shown in percentage points (pp). <Trend pct={null} /> means no comparable previous figure.</p>
    </>
  );
}
