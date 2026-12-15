import Link from "next/link";
import { PiggyBank } from "lucide-react";
import { rollBudgetAction } from "@/app/actions";
import { BudgetDrawerButton } from "@/components/BudgetForm";
import { ActionButton } from "@/components/ui/client";
import { Card, EmptyState, Money, PageHeader, Progress, StatusBadge } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { userQuery } from "@/lib/page";
import { listCategories } from "@/lib/services/core";
import { budgetHistory, listBudgets } from "@/lib/services/planning";

export const metadata = { title: "Budgets" };

export default async function BudgetsPage() {
  const { budgets, categories, history, ctx } = await userQuery(async (db, ctx) => {
    const budgets = await listBudgets(db);
    const current = budgets.find((b) => b.status === "active" && b.start_date <= ctx.today && b.end_date >= ctx.today);
    return {
      budgets, ctx, history: current ? await budgetHistory(db, current.id) : [],
      categories: (await listCategories(db)).filter((c) => c.category_type === "expense" && c.is_active).map((c) => ({ id: c.id, name: c.parent_name ? `${c.parent_name} › ${c.name}` : c.name })),
    };
  });
  const fmt = ctx.fmt;
  const current = budgets.find((b) => b.status === "active" && b.start_date <= ctx.today && b.end_date >= ctx.today) ?? null;
  const others = budgets.filter((b) => b !== current);

  return (
    <>
      <PageHeader title="Budgets" sub="Plan spending by category; actuals come straight from your expense ledger, net of refunds." actions={<BudgetDrawerButton label="New budget" categories={categories} />} />
      {!current ? (
        <div className="card"><EmptyState icon={<PiggyBank size={20} />} title="No budget covers today" text="Create a monthly or annual budget with category allocations and alert thresholds." /></div>
      ) : (
        <>
          <div className="grid g4">
            <div className="card metric"><div className="metric-label">{current.budget_name}</div><div className="metric-value"><Money value={current.total_budget} fmt={fmt} /></div><div className="metric-foot">{formatDate(current.start_date)} – {formatDate(current.end_date)} · rev {current.revision}</div></div>
            <div className="card metric"><div className="metric-label">Actual expenditure</div><div className="metric-value" data-testid="budget-actual"><Money value={current.actual} fmt={fmt} /></div><div className="metric-foot">All expense categories</div></div>
            <div className="card metric"><div className="metric-label">Remaining</div><div className={`metric-value ${D(current.remaining).lt(0) ? "neg" : "pos"}`}><Money value={current.remaining} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Utilised</div><div className="metric-value">{D(current.percent).toFixed(1)}%</div><Progress percent={current.percent} status={current.overallStatus} label="Overall budget utilised" /></div>
          </div>
          <Card title="Category budgets" action={<div className="row">
            <BudgetDrawerButton className="btn btn-sm" label="Revise" categories={categories} existing={{ id: current.id, total_budget: current.total_budget, allocations: current.categories.map((c) => ({ category_id: c.category_id, allocated_amount: D(c.allocated).toFixed(2), alert_threshold: Number(c.alert_threshold) })) }} />
            <ActionButton action={rollBudgetAction} payload={{ id: current.id }} label="Start next period" confirm="This closes the current budget and creates the next period's budget with the same allocations (plus rollover if enabled)." />
          </div>}>
            {current.categories.length === 0 ? <EmptyState title="No category allocations" text="Revise the budget to allocate amounts to categories." /> : (
              <div className="grid g-auto">
                {current.categories.map((c) => (
                  <Link key={c.id} href={`/transactions?category=${c.category_id}&from=${current.start_date}&to=${current.end_date}`} className="card card-tight stack" style={{ boxShadow: "none", gap: 10 }}>
                    <div className="row-between"><span className="row" style={{ gap: 8 }}><span className="dot" style={{ background: c.colour ?? "#A3ACBD" }} /><strong>{c.name}</strong></span><StatusBadge status={c.status} /></div>
                    <div className="row-between"><span className="money" style={{ fontSize: 18, fontWeight: 700 }}><Money value={c.actual} fmt={fmt} /></span><span className="meta">of <Money value={c.allocated} fmt={fmt} /></span></div>
                    <Progress percent={c.percent} status={c.status} label={`${c.name} utilisation`} />
                    <div className="row-between meta"><span>{D(c.percent).toFixed(0)}% used · alert at {D(c.alert_threshold).toFixed(0)}%</span><span className={D(c.remaining).lt(0) ? "neg" : ""}>{D(c.remaining).lt(0) ? "Over " : "Left "}<Money value={D(c.remaining).abs().toString()} fmt={fmt} /></span></div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
          {history.length > 0 && (
            <Card title="Revision history">
              <table className="table"><thead><tr><th>Revision</th><th>Date</th><th className="money">Total</th><th>Categories</th><th>Note</th></tr></thead>
                <tbody>{history.map((h) => <tr key={h.revision}><td>#{h.revision}</td><td className="num">{String(h.created_at).slice(0, 10)}</td><td className="money"><Money value={h.total_budget} fmt={fmt} /></td><td>{(h.allocations as unknown[]).length}</td><td className="meta">{h.note ?? "—"}</td></tr>)}</tbody></table>
            </Card>
          )}
        </>
      )}
      {others.length > 0 && (
        <Card title="Budget history">
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Budget</th><th>Period</th><th className="money">Budget</th><th className="money">Actual</th><th className="money">Variance</th><th>Status</th></tr></thead>
            <tbody>{others.map((b) => (
              <tr key={b.id}><td>{b.budget_name}</td><td className="num">{formatDate(b.start_date)} – {formatDate(b.end_date)}</td><td className="money"><Money value={b.total_budget} fmt={fmt} /></td><td className="money"><Money value={b.actual} fmt={fmt} /></td>
                <td className={`money ${D(b.remaining).lt(0) ? "neg" : "pos"}`}><Money value={b.remaining} fmt={fmt} sign /></td><td><StatusBadge status={b.status === "active" ? b.overallStatus : b.status} /></td></tr>
            ))}</tbody>
          </table></div>
        </Card>
      )}
    </>
  );
}
