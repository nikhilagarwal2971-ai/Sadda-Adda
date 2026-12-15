import { LineChart, Plus } from "lucide-react";
import { createHoldingAction, createInvestmentAccountAction, tradeAction, valuationAction } from "@/app/actions";
import { Bars, DonutChart, TrendLines } from "@/components/charts";
import { FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate, formatNumber } from "@/lib/format";
import { userQuery } from "@/lib/page";
import { listAccounts } from "@/lib/services/core";
import { portfolio } from "@/lib/services/wealth";

export const metadata = { title: "Investments" };
const CLASSES = ["mutual_fund", "equity", "etf", "fixed_deposit", "bond", "ppf", "epf", "nps", "gold", "real_estate", "other"];
const CLASS_LABEL: Record<string, string> = { mutual_fund: "Mutual funds", equity: "Equities", etf: "ETFs", fixed_deposit: "Fixed deposits", bond: "Bonds", ppf: "PPF", epf: "EPF", nps: "NPS", gold: "Gold", real_estate: "Real estate", other: "Other" };

export default async function InvestmentsPage() {
  const { p, banks, ctx } = await userQuery(async (db, ctx) => ({ p: await portfolio(db, ctx.today), banks: (await listAccounts(db)).filter((a) => ["savings", "current", "cash", "wallet"].includes(a.account_type)), ctx }));
  const fmt = ctx.fmt;
  const s = p.summary;
  const addAccount = (
    <FormDrawerButton className="btn" label="Investment account" icon={<Plus size={16} />} title="New investment account" action={createInvestmentAccountAction} submitLabel="Create" fields={[
      { name: "account_name", label: "Name", type: "text", required: true, placeholder: "e.g. Zerodha demat", full: true },
      { name: "institution", label: "Institution / platform", type: "text" },
      { name: "account_type", label: "Type", type: "select", required: true, options: ["demat", "mutual_fund", "ppf", "epf", "nps", "fixed_income", "gold", "real_estate", "other"].map((v) => ({ value: v, label: label(v) })) },
      { name: "opening_date", label: "Opened on", type: "date", required: true, defaultValue: ctx.today },
    ]} />
  );
  const addHolding = p.accounts.length > 0 && (
    <FormDrawerButton label="Add holding" icon={<Plus size={16} />} title="New holding" action={createHoldingAction} submitLabel="Add holding" intro="Create the holding, then record a buy to set its units and cost." fields={[
      { name: "investment_account_id", label: "Investment account", type: "select", required: true, options: p.accounts.map((a) => ({ value: a.id, label: a.account_name })) },
      { name: "asset_class", label: "Asset class", type: "select", required: true, options: CLASSES.map((c) => ({ value: c, label: CLASS_LABEL[c] })) },
      { name: "asset_name", label: "Name", type: "text", required: true, placeholder: "e.g. Parag Parikh Flexi Cap", full: true },
      { name: "isin_or_symbol", label: "ISIN / symbol", type: "text" },
    ]} />
  );

  return (
    <>
      <PageHeader title="Investments" sub="Purchases are transfers into your portfolio — never counted as spending. Returns use dated cash flows (XIRR)." actions={<>{addAccount}{addHolding}</>} />
      {p.holdings.length === 0 ? (
        <div className="card"><EmptyState icon={<LineChart size={20} />} title={p.accounts.length ? "No holdings yet" : "No investment accounts yet"} text={p.accounts.length ? "Add a holding and record your first buy." : "Create an investment account (demat, MF, PPF, EPF, NPS…) to start tracking."} /></div>
      ) : (
        <>
          <div className="grid g4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <div className="card metric"><div className="metric-label">Total invested</div><div className="metric-value"><Money value={s.totalInvested} fmt={fmt} /></div><div className="metric-foot">Cost of holdings <Money value={s.costBasis} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Current market value</div><div className="metric-value" data-testid="portfolio-value"><Money value={s.marketValue} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Unrealised gains</div><div className={`metric-value ${D(s.unrealised).lt(0) ? "neg" : "pos"}`}><Money value={s.unrealised} fmt={fmt} sign /></div></div>
            <div className="card metric"><div className="metric-label">Realised gains</div><div className={`metric-value ${D(s.realised).lt(0) ? "neg" : "pos"}`}><Money value={s.realised} fmt={fmt} sign /></div></div>
            <div className="card metric"><div className="metric-label">Portfolio return</div><div className="metric-value">{s.returnPct !== null ? `${D(s.returnPct).toFixed(2)}%` : "—"}</div><div className="metric-foot">XIRR {s.xirr !== null ? `${D(s.xirr).toFixed(2)}% p.a.` : "n/a"}</div></div>
          </div>
          <div className="grid g2">
            <Card title="Asset allocation"><DonutChart data={p.allocation.map((a) => ({ label: CLASS_LABEL[a.label] ?? a.label, value: a.value, percent: D(s.marketValue).isZero() ? "0" : D(a.value).div(D(s.marketValue)).times(100).toFixed(2) }))} /></Card>
            <Card title="Asset class performance"><Bars horizontal height={Math.max(160, p.classPerformance.length * 54)} data={p.classPerformance.map((c) => ({ label: CLASS_LABEL[c.label] ?? c.label, cost: c.cost, value: c.value }))} series={[{ key: "cost", label: "Invested", colour: "#A3ACBD" }, { key: "value", label: "Value", colour: "#5267E8" }]} /></Card>
          </div>
          <Card title="Portfolio growth" action={<span className="meta">Month-end, from trades and recorded valuations</span>}>
            <TrendLines data={p.growth} series={[{ key: "invested", label: "Invested (cost)", colour: "#A3ACBD", dashed: true }, { key: "value", label: "Market value", colour: "#5267E8", area: true }]} />
          </Card>
          <Card title="Holdings">
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Holding</th><th>Class</th><th className="money">Units</th><th className="money">Avg cost</th><th className="money">Price</th><th className="money">Invested</th><th className="money">Value</th><th className="money">Gain</th><th className="money">XIRR</th><th /></tr></thead>
              <tbody>{p.holdings.map((h) => (
                <tr key={h.id}>
                  <td><strong>{h.asset_name}</strong><div className="meta">{h.investment_account_name}{h.valuation_date ? ` · valued ${formatDate(h.valuation_date)}` : ""}</div></td>
                  <td><span className="badge">{CLASS_LABEL[h.asset_class]}</span></td>
                  <td className="money">{formatNumber(h.quantity, 4)}</td>
                  <td className="money"><Money value={h.average_cost} fmt={fmt} /></td>
                  <td className="money">{h.valuation_price ? <Money value={h.valuation_price} fmt={fmt} /> : "—"}</td>
                  <td className="money"><Money value={h.cost_basis} fmt={fmt} /></td>
                  <td className="money"><Money value={h.market_value} fmt={fmt} /></td>
                  <td className={`money ${D(h.unrealised).lt(0) ? "neg" : "pos"}`}><Money value={h.unrealised} fmt={fmt} sign />{h.return_pct && <div className="meta">{D(h.return_pct).toFixed(1)}%</div>}</td>
                  <td className="money">{h.xirr ? `${D(h.xirr).toFixed(1)}%` : "—"}</td>
                  <td>
                    <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                      <FormDrawerButton className="btn btn-sm" label="Trade" title={`Trade ${h.asset_name}`} action={tradeAction} submitLabel="Record trade" confirm="Recording a trade updates units and cost basis, and posts the cash leg to your ledger."
                        fields={[
                          { name: "holding_id", type: "hidden", defaultValue: h.id },
                          { name: "transaction_type", label: "Buy or sell", type: "select", required: true, options: [{ value: "buy", label: "Buy / SIP" }, { value: "sell", label: "Sell / redeem" }] },
                          { name: "transaction_date", label: "Date", type: "date", required: true, defaultValue: ctx.today },
                          { name: "quantity", label: "Units", type: "text", required: true },
                          { name: "price", label: "Price per unit", type: "text", required: true },
                          { name: "fees", label: "Fees & charges", type: "money", defaultValue: "0" },
                          { name: "cash_account_id", label: "Bank account (cash leg)", type: "select", options: banks.map((b) => ({ value: b.account_id, label: b.account_name })), placeholder: "Use investment account cash", full: true, hint: "Buys debit this account; sale proceeds are credited to it." },
                        ]} />
                      <FormDrawerButton className="btn btn-sm" label="Value" title={`Update valuation — ${h.asset_name}`} action={valuationAction} submitLabel="Save valuation"
                        intro="Manual valuation (NAV / price). Market-data integrations can feed the same table — none is configured."
                        fields={[{ name: "holding_id", type: "hidden", defaultValue: h.id }, { name: "valuation_date", label: "Valuation date", type: "date", required: true, defaultValue: ctx.today }, { name: "price", label: "Price / NAV per unit", type: "text", required: true, defaultValue: h.valuation_price ? D(h.valuation_price).toString() : "" }]} />
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>
          <Card title="Recent trades">
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Date</th><th>Holding</th><th>Type</th><th className="money">Units</th><th className="money">Price</th><th className="money">Amount</th><th className="money">Realised gain</th></tr></thead>
              <tbody>{p.trades.map((t) => (
                <tr key={t.id}><td className="num">{formatDate(t.transaction_date)}</td><td>{t.asset_name}</td><td><span className={`badge ${t.transaction_type === "buy" ? "accent" : "pos"}`}>{t.transaction_type}</span></td>
                  <td className="money">{formatNumber(t.quantity, 4)}</td><td className="money"><Money value={t.price} fmt={fmt} /></td><td className="money"><Money value={t.amount} fmt={fmt} /></td>
                  <td className={`money ${t.realised_gain && D(t.realised_gain).lt(0) ? "neg" : "pos"}`}>{t.realised_gain ? <Money value={t.realised_gain} fmt={fmt} sign /> : "—"}</td></tr>
              ))}</tbody>
            </table></div>
          </Card>
        </>
      )}
    </>
  );
}
