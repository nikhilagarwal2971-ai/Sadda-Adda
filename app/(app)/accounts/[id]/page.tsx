import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { reconcileAccountAction, updateAccountAction } from "@/app/actions";
import { Bars } from "@/components/charts";
import { ActionButton, FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader, StatusBadge } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { userQuery } from "@/lib/page";
import { accountDetail } from "@/lib/services/accounts";

export const metadata = { title: "Account" };

export default async function AccountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { d, ctx } = await userQuery(async (db, ctx) => ({ d: await accountDetail(db, id, ctx.today), ctx }));
  if (!d) notFound();
  const a = d.account;
  const fmt = { currency: a.currency, locale: ctx.fmt.locale };
  const inflow = d.trend.reduce((s, t) => s.plus(D(t.inflow)), D(0));
  const outflow = d.trend.reduce((s, t) => s.plus(D(t.outflow)), D(0));

  return (
    <>
      <Link href="/accounts" className="card-link row" style={{ gap: 4 }}><ArrowLeft size={14} /> All accounts</Link>
      <PageHeader title={a.account_name} sub={`${label(a.account_type)} · ${a.institution_name ?? "No institution"}${a.account_number_masked ? ` · ${a.account_number_masked}` : ""}`} actions={
        <>
          <FormDrawerButton className="btn" label="Reconcile" title="Reconcile with statement" action={reconcileAccountAction} submitLabel="Reconcile"
            intro="Enter the closing balance shown on your bank statement. If it matches the ledger, all postings up to that date are marked reconciled."
            fields={[{ name: "id", type: "hidden", defaultValue: a.account_id }, { name: "statement_date", label: "Statement date", type: "date", required: true, defaultValue: ctx.today }, { name: "statement_balance", label: a.is_liability ? "Statement amount owed" : "Statement closing balance", type: "text", required: true }]} />
          <FormDrawerButton className="btn" label="Edit" title="Edit account" action={updateAccountAction} submitLabel="Save"
            fields={[{ name: "id", type: "hidden", defaultValue: a.account_id }, { name: "account_name", label: "Name", type: "text", required: true, defaultValue: a.account_name, full: true }, { name: "institution_name", label: "Institution", type: "text", defaultValue: a.institution_name ?? "" }]} />
          <ActionButton action={updateAccountAction} payload={{ id: a.account_id, is_active: a.is_active ? "false" : "true" }} label={a.is_active ? "Deactivate" : "Reactivate"} className="btn btn-danger"
            confirm={a.is_active ? "Inactive accounts are hidden from forms. History and balances are kept." : undefined} />
        </>
      } />

      <div className="grid g4">
        <div className="card metric"><div className="metric-label">Current balance</div><div className={`metric-value ${a.is_liability && D(a.balance).gt(0) ? "neg" : ""}`} data-testid="account-balance"><Money value={a.balance} fmt={fmt} /></div><div className="metric-foot">{a.is_liability ? "Amount owed" : "Ledger-derived"}</div></div>
        <div className="card metric"><div className="metric-label">Opening balance</div><div className="metric-value"><Money value={a.opening_balance} fmt={fmt} /></div><div className="metric-foot">{formatDate(a.opening_date)}</div></div>
        <div className="card metric"><div className="metric-label">12-month cash flow</div><div className="metric-value" style={{ fontSize: 18 }}><span className="pos">+<Money value={inflow.toString()} fmt={fmt} /></span></div><div className="metric-foot">Out <Money value={outflow.toString()} fmt={fmt} /></div></div>
        <div className="card metric"><div className="metric-label">Reconciliation</div>
          <div className="metric-value" style={{ fontSize: 18 }}>{a.last_reconciled_at ? <span className="pos row" style={{ gap: 6 }}><CheckCircle2 size={18} /> {formatDate(a.last_reconciled_at)}</span> : <span className="muted">Not reconciled</span>}</div>
          <div className="metric-foot">{a.reconciled_balance ? <>At <Money value={a.reconciled_balance} fmt={fmt} /></> : "Use Reconcile to match a statement"}</div></div>
      </div>

      <Card title="Monthly trend">
        <Bars data={d.trend.map((t) => ({ key: t.key, inflow: t.inflow, outflow: t.outflow }))} series={[{ key: "inflow", label: a.is_liability ? "Charges" : "Money in", colour: "#159B73" }, { key: "outflow", label: a.is_liability ? "Payments" : "Money out", colour: "#D95757" }]} />
      </Card>

      <Card title="Ledger history" action={<Link className="card-link" href={`/transactions?account=${a.account_id}`}>Filter in transactions</Link>}>
        {d.ledger.length === 0 ? <EmptyState title="No postings yet" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Date</th><th>Reference</th><th>Description</th><th>Type</th><th className="money">Amount</th><th className="money">Balance</th><th>Status</th></tr></thead>
              <tbody>
                {d.ledger.map((l, i) => (
                  <tr key={i}>
                    <td className="num">{formatDate(l.entry_date)}</td>
                    <td className="meta">{l.transaction_id ? <Link href={`/transactions?tx=${l.transaction_id}`}>{l.transaction_number}</Link> : "—"}</td>
                    <td className="truncate" style={{ maxWidth: 240 }}>{l.description}{l.entry_status === "reversal" && <span className="meta"> (reversal)</span>}</td>
                    <td className="meta">{label(l.transaction_type)}</td>
                    <td className={`money ${D(l.amount).gt(0) ? (a.is_liability ? "neg" : "pos") : ""}`}><Money value={l.amount} fmt={fmt} sign /></td>
                    <td className="money"><Money value={l.running_balance} fmt={fmt} /></td>
                    <td>{l.status && <StatusBadge status={l.status} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
