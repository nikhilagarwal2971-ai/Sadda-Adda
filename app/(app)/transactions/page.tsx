import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, Filter, Scale } from "lucide-react";
import { updateTransactionAction, voidTransactionAction } from "@/app/actions";
import { RouteDrawer } from "@/components/RouteDrawer";
import { AddTransactionButton } from "@/components/transactions/TransactionForm";
import { TransactionTable } from "@/components/transactions/TransactionTable";
import { ActionButton, ActionForm } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader, StatusBadge } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { loadLookups, userQuery, type SearchParams } from "@/lib/page";
import { getTransaction, listTransactions, parseFilter, transactionTotals } from "@/lib/services/transactions";

export const metadata = { title: "Transactions" };

export default async function TransactionsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const f = parseFilter(params);
  const txId = typeof params.tx === "string" && /^[0-9a-f-]{36}$/i.test(params.tx) ? params.tx : null;
  const { list, totals, lookups, detail, ctx } = await userQuery(async (db, ctx) => {
    const from = f.from ?? `${ctx.today.slice(0, 7)}-01`;
    const to = f.to ?? ctx.today;
    return {
      list: await listTransactions(db, f), totals: { ...(await transactionTotals(db, from, to, f.account)), from, to }, lookups: await loadLookups(db),
      detail: txId ? await getTransaction(db, txId) : null, ctx,
    };
  });
  const fmt = ctx.fmt;
  const qs = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (typeof v === "string" && k !== "tx") p.set(k, v);
    for (const [k, v] of Object.entries(extra)) { if (v === undefined) p.delete(k); else p.set(k, String(v)); }
    return `/transactions?${p.toString()}`;
  };
  const sortHref = (k: string) => qs({ sort: k, dir: f.sort === k && f.dir === "desc" ? "asc" : "desc", page: 1 });
  const activeFilters = ["q", "from", "to", "account", "category", "merchant", "type", "method", "min", "max", "status"].filter((k) => (f as Record<string, unknown>)[k]).length;

  return (
    <>
      <PageHeader title="Transactions" sub="Every posting in your ledger, searchable and auditable." actions={<AddTransactionButton lookups={lookups} />} />

      <div className="grid g3" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
        <div className="card metric"><div className="metric-label"><span className="metric-icon" aria-hidden><ArrowDownLeft size={16} /></span>Total income</div><div className="metric-value pos" data-testid="tx-income"><Money value={totals.income} fmt={fmt} /></div><div className="metric-foot">{formatDate(totals.from)} – {formatDate(totals.to)}</div></div>
        <div className="card metric"><div className="metric-label"><span className="metric-icon" aria-hidden><ArrowUpRight size={16} /></span>Total expenses</div><div className="metric-value" data-testid="tx-expenses"><Money value={totals.expenses} fmt={fmt} /></div><div className="metric-foot">Net of refunds</div></div>
        <div className="card metric"><div className="metric-label"><span className="metric-icon" aria-hidden><Scale size={16} /></span>Net cash flow</div><div className={`metric-value ${D(totals.net).lt(0) ? "neg" : "pos"}`}><Money value={totals.net} fmt={fmt} sign /></div><div className="metric-foot">Transfers excluded</div></div>
      </div>

      <Card>
        <details className="filters" open={activeFilters > 0}>
          <summary className="row-between">
            <span className="row"><Filter size={16} aria-hidden /> <strong>Filters</strong> {activeFilters > 0 && <span className="badge accent">{activeFilters} active</span>}</span>
            {activeFilters > 0 && <Link href="/transactions" className="card-link">Clear all</Link>}
          </summary>
          <form method="get" action="/transactions" className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", marginTop: 16 }} aria-label="Transaction filters">
            <div className="field"><label htmlFor="f-q">Search</label><input id="f-q" name="q" className="input" defaultValue={f.q} placeholder="Description, merchant…" /></div>
            <div className="field"><label htmlFor="f-from">From</label><input id="f-from" type="date" name="from" className="input" defaultValue={f.from} /></div>
            <div className="field"><label htmlFor="f-to">To</label><input id="f-to" type="date" name="to" className="input" defaultValue={f.to} /></div>
            <div className="field"><label htmlFor="f-acc">Account</label><select id="f-acc" name="account" className="input" defaultValue={f.account ?? ""}><option value="">All accounts</option>{lookups.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            <div className="field"><label htmlFor="f-cat">Category</label><select id="f-cat" name="category" className="input" defaultValue={f.category ?? ""}><option value="">All categories</option>{lookups.categories.map((c) => <option key={c.id} value={c.id}>{c.parent ? `${c.parent} › ${c.name}` : c.name}</option>)}</select></div>
            <div className="field"><label htmlFor="f-type">Type</label><select id="f-type" name="type" className="input" defaultValue={f.type ?? ""}><option value="">All types</option>{["income", "expense", "transfer", "refund", "loan_repayment", "investment_buy", "investment_sell", "opening_balance"].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></div>
            <div className="field"><label htmlFor="f-method">Payment method</label><select id="f-method" name="method" className="input" defaultValue={f.method ?? ""}><option value="">Any method</option>{["upi", "debit_card", "credit_card", "net_banking", "cash", "cheque", "auto_debit", "wallet", "other"].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></div>
            <div className="field"><label htmlFor="f-min">Min amount</label><input id="f-min" name="min" inputMode="decimal" className="input input-money" defaultValue={f.min} /></div>
            <div className="field"><label htmlFor="f-max">Max amount</label><input id="f-max" name="max" inputMode="decimal" className="input input-money" defaultValue={f.max} /></div>
            <div className="field"><label htmlFor="f-status">Status</label><select id="f-status" name="status" className="input" defaultValue={f.status ?? ""}><option value="">Active (excl. void)</option>{["posted", "cleared", "reconciled", "void"].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></div>
            {f.merchant && <input type="hidden" name="merchant" value={f.merchant} />}
            <div className="field" style={{ justifyContent: "flex-end" }}><button className="btn btn-primary" type="submit">Apply filters</button></div>
          </form>
        </details>
      </Card>

      <Card title={`${list.total.toLocaleString("en-IN")} transaction${list.total === 1 ? "" : "s"}`}>
        {list.rows.length === 0 ? (
          <EmptyState title={activeFilters ? "No transactions match these filters" : "No transactions yet"} text={activeFilters ? "Try widening the date range or clearing filters." : "Use “Add transaction” to post your first income or expense."}
            action={activeFilters ? <Link href="/transactions" className="btn btn-sm">Clear filters</Link> : undefined} />
        ) : (
          <>
            <TransactionTable rows={list.rows} fmt={fmt} sortHref={sortHref} sort={f.sort} dir={f.dir} />
            <nav className="pager" aria-label="Pagination">
              <span>Page {f.page} of {list.pages}</span>
              <div className="row">
                {f.page > 1 ? <Link className="btn btn-sm" href={qs({ page: f.page - 1 })} aria-label="Previous page"><ChevronLeft size={14} /> Prev</Link> : <span className="btn btn-sm" aria-disabled="true" style={{ opacity: 0.5 }}><ChevronLeft size={14} /> Prev</span>}
                {f.page < list.pages ? <Link className="btn btn-sm" href={qs({ page: f.page + 1 })} aria-label="Next page">Next <ChevronRight size={14} /></Link> : <span className="btn btn-sm" aria-disabled="true" style={{ opacity: 0.5 }}>Next <ChevronRight size={14} /></span>}
              </div>
            </nav>
          </>
        )}
      </Card>

      {txId && (
        <RouteDrawer param="tx" title="Transaction details">
          {!detail ? <EmptyState title="Transaction not found" /> : (
            <div className="stack-lg">
              <div>
                <div className="meta">{detail.transaction_number} · {label(detail.transaction_type)}</div>
                <div className="money" style={{ fontSize: 28, fontWeight: 700, margin: "4px 0" }}><Money value={detail.amount} fmt={{ currency: detail.currency, locale: fmt.locale }} /></div>
                <div className="row wrap"><StatusBadge status={detail.status} />{detail.source !== "manual" && <span className="badge">{label(detail.source)}</span>}</div>
              </div>
              <dl className="grid g2" style={{ margin: 0 }}>
                {[["Date", formatDate(detail.transaction_date)], ["Posted on", formatDate(detail.posting_date)], ["Account", detail.account_name], [detail.counter_account_name ? "Counter account" : "Category", detail.counter_account_name ?? detail.category_name ?? "—"],
                  ["Merchant", detail.merchant_name ?? "—"], ["Payment method", label(detail.payment_method)], ["For", detail.beneficiary ?? "—"], ["Currency / rate", `${detail.currency} × ${D(detail.exchange_rate).toString()}`]].map(([k, v]) => (
                  <div key={k}><dt className="meta">{k}</dt><dd style={{ margin: "2px 0 0", fontWeight: 600 }}>{v}</dd></div>
                ))}
              </dl>
              {detail.splits.length > 0 && (
                <div><h3 className="card-title" style={{ marginBottom: 8 }}>Splits</h3>
                  <table className="table"><tbody>{detail.splits.map((s: { id: string; category_name: string; amount: string }) => <tr key={s.id}><td>{s.category_name}</td><td className="money"><Money value={s.amount} fmt={fmt} /></td></tr>)}</tbody></table>
                </div>
              )}
              <div>
                <h3 className="card-title" style={{ marginBottom: 8 }}>Journal entries</h3>
                <table className="table">
                  <thead><tr><th>Ledger</th><th className="money">Debit</th><th className="money">Credit</th></tr></thead>
                  <tbody>{detail.journal.map((j: { entry_id: string; ledger_name: string; ledger_kind: string; debit: string; credit: string; entry_status: string }, i: number) => (
                    <tr key={j.entry_id + i}><td>{j.ledger_name} <span className="meta">({j.ledger_kind}{j.entry_status === "reversal" ? ", reversal" : ""})</span></td>
                      <td className="money">{D(j.debit).isZero() ? "" : <Money value={j.debit} fmt={fmt} />}</td><td className="money">{D(j.credit).isZero() ? "" : <Money value={j.credit} fmt={fmt} />}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              {detail.documents.length > 0 && (
                <div><h3 className="card-title" style={{ marginBottom: 8 }}>Attachments</h3>
                  {detail.documents.map((d: { id: string; document_name: string }) => <a key={d.id} className="card-link" href={`/api/documents/${d.id}`} target="_blank" rel="noopener">{d.document_name}</a>)}
                </div>
              )}
              {detail.status !== "void" && (
                <>
                  <div>
                    <h3 className="card-title" style={{ marginBottom: 8 }}>Edit details</h3>
                    <p className="meta" style={{ marginTop: 0 }}>Amounts and accounts are immutable once posted — void and re-post to change them.</p>
                    <ActionForm action={updateTransactionAction} submitLabel="Save details" fields={[
                      { name: "id", type: "hidden", defaultValue: detail.id },
                      { name: "description", label: "Description", type: "text", required: true, defaultValue: detail.description, full: true },
                      { name: "beneficiary", label: "For (family member)", type: "text", defaultValue: detail.beneficiary ?? "" },
                      { name: "status", label: "Status", type: "select", defaultValue: detail.status, options: [{ value: "posted", label: "Posted" }, { value: "cleared", label: "Cleared" }, { value: "reconciled", label: "Reconciled" }] },
                      { name: "notes", label: "Notes", type: "textarea", defaultValue: detail.notes ?? "", full: true },
                    ]} />
                  </div>
                  {["income", "expense", "transfer", "refund"].includes(detail.transaction_type) && (
                    <div className="row-between card card-tight" style={{ background: "var(--negative-soft)", borderColor: "transparent" }}>
                      <span className="meta">Voiding posts an exact reversing journal entry. This cannot be undone.</span>
                      <ActionButton action={voidTransactionAction} payload={{ id: detail.id, reason: "Voided by user" }} label="Void transaction" className="btn btn-danger btn-sm" danger confirm="This will post a reversing entry and mark the transaction as void. Balances and reports will update immediately." />
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </RouteDrawer>
      )}
    </>
  );
}
