import { Plus, Trash2 } from "lucide-react";
import { createAssetAction, createLiabilityAction, deleteManualAction, revalueAssetAction } from "@/app/actions";
import { DonutChart, TrendLines } from "@/components/charts";
import { ActionButton, FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate, formatMoney } from "@/lib/format";
import { userQuery } from "@/lib/page";
import { listAccounts, netWorthHistory, netWorthSummary } from "@/lib/services/core";

export const metadata = { title: "Net worth" };

export default async function NetWorthPage() {
  const { nw, history, assets, liabilities, accounts, loans, ctx } = await userQuery(async (db, ctx) => ({
    nw: await netWorthSummary(db), history: await netWorthHistory(db, 24, ctx.today), ctx,
    assets: (await db.query("select a.*, acc.account_name as linked_name from assets a left join accounts acc on acc.id = a.linked_account_id order by a.current_value desc")).rows,
    liabilities: (await db.query("select l.*, ln.loan_name as linked_name from liabilities l left join loans ln on ln.id = l.linked_loan_id order by l.outstanding_amount desc")).rows,
    accounts: await listAccounts(db), loans: (await db.query("select id, loan_name from loans")).rows,
  }));
  const fmt = ctx.fmt;
  const hist = history.map((h, i) => (i === history.length - 1 ? { ...h, netWorth: nw.netWorth, assets: nw.totalAssets, liabilities: nw.totalLiabilities } : h));
  const first = hist.find((h) => !D(h.netWorth).isZero());
  const growth = first ? D(nw.netWorth).minus(D(first.netWorth)) : null;

  return (
    <>
      <PageHeader title="Net worth" sub="Assets minus liabilities. Bank, card and loan balances come from the ledger; investments at latest valuation." actions={
        <>
          <FormDrawerButton className="btn" label="Add liability" icon={<Plus size={16} />} title="Manual liability" action={createLiabilityAction} submitLabel="Add liability" fields={[
            { name: "liability_name", label: "Name", type: "text", required: true, full: true },
            { name: "liability_type", label: "Type", type: "select", required: true, options: ["informal_loan", "tax_payable", "payable", "other"].map((v) => ({ value: v, label: label(v) })) },
            { name: "outstanding_amount", label: "Outstanding", type: "money", required: true },
            { name: "valuation_date", label: "As of", type: "date", required: true, defaultValue: ctx.today },
            { name: "linked_loan_id", label: "Same as loan (excluded from totals)", type: "select", options: loans.map((l) => ({ value: l.id, label: l.loan_name })), placeholder: "Not linked" },
            { name: "notes", label: "Notes", type: "textarea", full: true },
          ]} />
          <FormDrawerButton label="Add asset" icon={<Plus size={16} />} title="Manual asset" action={createAssetAction} submitLabel="Add asset" intro="For property, vehicles, gold and other assets not held in an account." fields={[
            { name: "asset_name", label: "Name", type: "text", required: true, full: true },
            { name: "asset_type", label: "Type", type: "select", required: true, options: ["real_estate", "vehicle", "gold", "jewellery", "collectible", "business", "receivable", "other"].map((v) => ({ value: v, label: label(v) })) },
            { name: "current_value", label: "Current value", type: "money", required: true },
            { name: "valuation_date", label: "Valuation date", type: "date", required: true, defaultValue: ctx.today },
            { name: "purchase_cost", label: "Purchase cost", type: "money" },
            { name: "purchase_date", label: "Purchase date", type: "date" },
            { name: "linked_account_id", label: "Already tracked in account (excluded)", type: "select", options: accounts.map((a) => ({ value: a.account_id, label: a.account_name })), placeholder: "Not linked", full: true, hint: "Link only if this asset's value is already in a ledger account — avoids double counting." },
            { name: "notes", label: "Notes", type: "textarea", full: true },
          ]} />
        </>
      } />

      <div className="grid g3" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
        <div className="card metric"><div className="metric-label">Total assets</div><div className="metric-value pos"><Money value={nw.totalAssets} fmt={fmt} /></div></div>
        <div className="card metric"><div className="metric-label">Total liabilities</div><div className="metric-value neg"><Money value={nw.totalLiabilities} fmt={fmt} /></div></div>
        <div className="card metric"><div className="metric-label">Net worth</div><div className="metric-value" data-testid="nw-total"><Money value={nw.netWorth} fmt={fmt} /></div><div className="metric-foot">{growth ? <>{formatMoney(growth.toString(), fmt.currency, fmt.locale, { sign: true })} over the period shown</> : "Building history"}</div></div>
      </div>

      <Card title="Historical growth" action={<span className="meta">24 months, month-end</span>}>
        <TrendLines data={hist.map((h) => ({ date: h.date, assets: h.assets, liabilities: h.liabilities, netWorth: h.netWorth }))} series={[
          { key: "assets", label: "Assets", colour: "#159B73" }, { key: "liabilities", label: "Liabilities", colour: "#D95757" }, { key: "netWorth", label: "Net worth", colour: "#5267E8", area: true },
        ]} />
        <p className="meta" style={{ marginBottom: 0 }}>Past months value investments at cost unless a snapshot exists; manual assets use the valuation in force at each month-end.</p>
      </Card>

      <div className="grid g2">
        <Card title="Asset composition">{nw.assetComposition.length ? <DonutChart data={nw.assetComposition.map((a) => ({ label: a.label, value: a.value, percent: D(nw.totalAssets).isZero() ? "0" : D(a.value).div(D(nw.totalAssets)).times(100).toFixed(2) }))} /> : <EmptyState title="No assets yet" />}</Card>
        <Card title="Liability composition">{nw.liabilityComposition.length ? <DonutChart data={nw.liabilityComposition.map((a, i) => ({ label: a.label, value: a.value, colour: ["#D95757", "#E0607E", "#F2A541", "#D9825B"][i % 4], percent: D(nw.totalLiabilities).isZero() ? "0" : D(a.value).div(D(nw.totalLiabilities)).times(100).toFixed(2) }))} /> : <EmptyState title="Debt-free" text="No liabilities recorded." />}</Card>
      </div>

      <Card title="Manual assets">
        {assets.length === 0 ? <EmptyState title="No manual assets" text="Add property, vehicles or gold with a valuation date." /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Asset</th><th>Type</th><th className="money">Purchase cost</th><th className="money">Current value</th><th>Valued</th><th /></tr></thead>
            <tbody>{assets.map((a) => (
              <tr key={a.id}>
                <td><strong>{a.asset_name}</strong>{a.linked_name && <div className="meta">Linked to {a.linked_name} — excluded from totals</div>}</td>
                <td>{label(a.asset_type)}</td><td className="money">{a.purchase_cost ? <Money value={a.purchase_cost} fmt={fmt} /> : "—"}</td><td className="money"><Money value={a.current_value} fmt={fmt} /></td><td className="num">{formatDate(a.valuation_date)}</td>
                <td><div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                  <FormDrawerButton className="btn btn-sm" label="Revalue" title={`Revalue ${a.asset_name}`} action={revalueAssetAction} submitLabel="Save" fields={[{ name: "id", type: "hidden", defaultValue: a.id }, { name: "current_value", label: "Value", type: "money", required: true }, { name: "valuation_date", label: "Valuation date", type: "date", required: true, defaultValue: ctx.today }]} />
                  <ActionButton action={deleteManualAction} payload={{ id: a.id, kind: "asset" }} label="Remove" icon={<Trash2 size={13} />} className="btn btn-sm btn-danger" danger confirm={`Remove ${a.asset_name} and its valuation history?`} />
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {liabilities.length > 0 && (
        <Card title="Manual liabilities">
          <table className="table"><thead><tr><th>Liability</th><th>Type</th><th className="money">Outstanding</th><th>As of</th><th /></tr></thead>
            <tbody>{liabilities.map((l) => (
              <tr key={l.id}><td><strong>{l.liability_name}</strong>{l.linked_name && <div className="meta">Same as loan {l.linked_name} — excluded</div>}</td><td>{label(l.liability_type)}</td><td className="money"><Money value={l.outstanding_amount} fmt={fmt} /></td><td className="num">{formatDate(l.valuation_date)}</td>
                <td><ActionButton action={deleteManualAction} payload={{ id: l.id, kind: "liability" }} label="Remove" className="btn btn-sm btn-danger" danger confirm={`Remove ${l.liability_name}?`} /></td></tr>
            ))}</tbody></table>
        </Card>
      )}
    </>
  );
}
