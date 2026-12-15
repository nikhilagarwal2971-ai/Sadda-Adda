import Link from "next/link";
import { CreditCard, Plus } from "lucide-react";
import { createCardAction, generateStatementAction, postTransactionAction } from "@/app/actions";
import { FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, Money, PageHeader, Progress, StatusBadge } from "@/components/ui";
import { D, sum } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { sp, userQuery, type SearchParams } from "@/lib/page";
import { listAccounts } from "@/lib/services/core";
import { cardsOverview } from "@/lib/services/wealth";
import { nextDayOfMonth } from "@/lib/services/upcoming";

export const metadata = { title: "Credit cards" };

export default async function CardsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const { cards, banks, ctx } = await userQuery(async (db, ctx) => ({
    cards: await cardsOverview(db), banks: (await listAccounts(db)).filter((a) => ["savings", "current", "cash", "wallet"].includes(a.account_type)), ctx,
  }));
  const fmt = ctx.fmt;
  const limit = sum(cards.map((c) => c.credit_limit));
  const out = sum(cards.map((c) => c.outstanding));
  const util = limit.isZero() ? D(0) : out.div(limit).times(100);

  return (
    <>
      <PageHeader title="Credit cards" sub="Purchases are expensed when made; paying the bill is a transfer, so nothing is counted twice." actions={
        <FormDrawerButton label="Add card" icon={<Plus size={16} />} title="New credit card" action={createCardAction} submitLabel="Add card" defaultOpen={sp(params, "new") === "1"} fields={[
          { name: "card_name", label: "Card nickname", type: "text", required: true, placeholder: "e.g. Regalia Gold", full: true },
          { name: "issuer", label: "Issuer", type: "text", required: true, placeholder: "e.g. HDFC Bank" },
          { name: "network", label: "Network", type: "select", options: ["visa", "mastercard", "rupay", "amex", "diners", "other"].map((v) => ({ value: v, label: v.toUpperCase() })), placeholder: "Select" },
          { name: "last_four", label: "Last 4 digits", type: "text", placeholder: "1234" },
          { name: "credit_limit", label: "Credit limit", type: "money", required: true },
          { name: "statement_day", label: "Statement day (1–28)", type: "number", required: true, min: "1", max: "28", defaultValue: "15" },
          { name: "due_day", label: "Due day (1–28)", type: "number", required: true, min: "1", max: "28", defaultValue: "5" },
          { name: "current_outstanding", label: "Current outstanding", type: "money", defaultValue: "0", hint: "Amount owed today; posted as the opening balance." },
          { name: "opening_date", label: "As of", type: "date", required: true, defaultValue: ctx.today },
          { name: "annual_fee", label: "Annual fee", type: "money", defaultValue: "0" },
          { name: "rewards_program", label: "Rewards programme", type: "text" },
        ]} />
      } />

      {cards.length === 0 ? <div className="card"><EmptyState icon={<CreditCard size={20} />} title="No credit cards yet" text="Add a card to track utilisation, statements and due dates." /></div> : (
        <>
          <div className="grid g4">
            <div className="card metric"><div className="metric-label">Total limit</div><div className="metric-value"><Money value={limit.toString()} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Outstanding</div><div className="metric-value neg"><Money value={out.toString()} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Available</div><div className="metric-value pos"><Money value={limit.minus(out).toString()} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Overall utilisation</div><div className="metric-value">{util.toFixed(1)}%</div><Progress percent={util.toString()} status={util.gte(30) ? "warning" : "on_track"} label="Overall utilisation" /></div>
          </div>
          {cards.map((c, i) => {
            const nextDue = nextDayOfMonth(ctx.today, c.due_day);
            const nextStmt = nextDayOfMonth(ctx.today, c.statement_day);
            return (
              <Card key={c.id}>
                <div className="grid g2" style={{ alignItems: "start" }}>
                  <div className={`cc-visual v${(i % 4) + 1}`} aria-label={`${c.card_name} card`}>
                    <div className="row-between"><strong>{c.issuer}</strong><span style={{ fontSize: 12, opacity: 0.8, textTransform: "uppercase" }}>{c.network ?? ""}</span></div>
                    <div className="cc-chip" aria-hidden />
                    <div className="cc-number">•••• •••• •••• {c.last_four ?? "••••"}</div>
                    <div className="row-between"><span>{c.card_name}</span><span className="money" style={{ fontWeight: 700 }}><Money value={c.outstanding} fmt={fmt} /></span></div>
                  </div>
                  <div className="stack">
                    <div className="row-between"><h2 className="section-title">{c.card_name}</h2><Link className="card-link" href={`/accounts/${c.account_id}`}>Ledger</Link></div>
                    <div className="grid g2">
                      <div><div className="meta">Credit limit</div><strong className="money"><Money value={c.credit_limit} fmt={fmt} /></strong></div>
                      <div><div className="meta">Available</div><strong className="money pos"><Money value={c.available} fmt={fmt} /></strong></div>
                      <div><div className="meta">Statement date</div><strong>{formatDate(nextStmt)}</strong></div>
                      <div><div className="meta">Payment due</div><strong>{formatDate(nextDue)}</strong></div>
                      <div><div className="meta">Spent this month</div><strong className="money"><Money value={c.month_spend} fmt={fmt} /></strong></div>
                      <div><div className="meta">Annual fee</div><strong className="money"><Money value={c.annual_fee} fmt={fmt} /></strong></div>
                    </div>
                    <div className="row-between meta"><span>Utilisation</span><span>{D(c.utilisation).toFixed(1)}%</span></div>
                    <Progress percent={c.utilisation} status={D(c.utilisation).gte(75) ? "exceeded" : D(c.utilisation).gte(30) ? "warning" : "on_track"} label={`${c.card_name} utilisation`} />
                    <div className="row wrap">
                      <FormDrawerButton className="btn btn-primary btn-sm" label="Pay bill" title={`Pay ${c.card_name}`} action={postTransactionAction} submitLabel="Post payment"
                        confirm="This records a transfer from your bank account to the card. It reduces the card balance and is not counted as an expense."
                        fields={[
                          { name: "transaction_type", type: "hidden", defaultValue: "transfer" },
                          { name: "counter_account_id", type: "hidden", defaultValue: c.account_id },
                          { name: "description", type: "hidden", defaultValue: `${c.card_name} bill payment` },
                          { name: "account_id", label: "Pay from", type: "select", required: true, options: banks.map((b) => ({ value: b.account_id, label: b.account_name })), placeholder: "Select account" },
                          { name: "amount", label: "Amount", type: "money", required: true, defaultValue: D(c.outstanding).gt(0) ? D(c.outstanding).toFixed(2) : "" },
                          { name: "transaction_date", label: "Payment date", type: "date", required: true, defaultValue: ctx.today },
                          { name: "payment_method", type: "hidden", defaultValue: "net_banking" },
                        ]} />
                      <FormDrawerButton className="btn btn-sm" label="Generate statement" title="Statement reconciliation" action={generateStatementAction} submitLabel="Generate"
                        intro="The statement amount is computed from the ledger for the most recent closed cycle. Enter the issuer's figure to reconcile."
                        fields={[{ name: "id", type: "hidden", defaultValue: c.id }, { name: "as_of", label: "As of", type: "date", required: true, defaultValue: ctx.today }, { name: "issuer_amount", label: "Issuer statement amount (optional)", type: "money" }]} />
                    </div>
                  </div>
                </div>
                {c.statements.length > 0 && (
                  <div className="table-wrap" style={{ marginTop: 20 }}>
                    <table className="table">
                      <thead><tr><th>Cycle</th><th>Due</th><th className="money">Statement</th><th className="money">Issuer</th><th className="money">Paid</th><th className="money">Outstanding</th><th>Status</th></tr></thead>
                      <tbody>{c.statements.map((s) => (
                        <tr key={s.id}><td className="num">{formatDate(s.statement_start)} – {formatDate(s.statement_end)}</td><td className="num">{formatDate(s.due_date)}</td>
                          <td className="money"><Money value={s.statement_amount} fmt={fmt} /></td><td className="money">{s.issuer_statement_amount ? <Money value={s.issuer_statement_amount} fmt={fmt} /> : "—"}</td>
                          <td className="money"><Money value={s.payment_amount} fmt={fmt} /></td><td className="money"><Money value={s.outstanding_amount} fmt={fmt} /></td><td><StatusBadge status={s.status} /></td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </Card>
            );
          })}
        </>
      )}
    </>
  );
}
