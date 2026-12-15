import Link from "next/link";
import { Building2, CreditCard, Landmark, LineChart, Plus, Wallet } from "lucide-react";
import { createAccountAction } from "@/app/actions";
import { FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader } from "@/components/ui";
import { D, sum } from "@/lib/finance/decimal";
import { formatDate, formatMoney } from "@/lib/format";
import { sp, userQuery, type SearchParams } from "@/lib/page";
import { listAccounts } from "@/lib/services/core";

export const metadata = { title: "Accounts" };

const GROUPS: { title: string; types: string[]; icon: typeof Wallet }[] = [
  { title: "Bank accounts", types: ["savings", "current"], icon: Building2 },
  { title: "Cash & wallets", types: ["cash", "wallet"], icon: Wallet },
  { title: "Deposits & investments", types: ["fixed_deposit", "investment"], icon: LineChart },
  { title: "Credit cards", types: ["credit_card"], icon: CreditCard },
  { title: "Loans", types: ["loan"], icon: Landmark },
];

const accountFields = (today: string) => [
  { name: "account_name", label: "Account name", type: "text" as const, required: true, placeholder: "e.g. HDFC Savings", full: true },
  { name: "institution_name", label: "Institution", type: "text" as const, placeholder: "Bank or provider" },
  { name: "account_type", label: "Account type", type: "select" as const, required: true, defaultValue: "savings", options: ["savings", "current", "cash", "wallet", "fixed_deposit", "investment"].map((v) => ({ value: v, label: label(v) })), hint: "Credit cards and loans have dedicated screens." },
  { name: "opening_balance", label: "Opening balance", type: "money" as const, required: true, defaultValue: "0", hint: "Balance on the opening date. Posted to the ledger against opening-balance equity." },
  { name: "opening_date", label: "Opening date", type: "date" as const, required: true, defaultValue: today },
  { name: "currency", label: "Currency", type: "text" as const, defaultValue: "INR", hint: "3-letter ISO code" },
  { name: "account_number_masked", label: "Account number (masked)", type: "text" as const, placeholder: "XXXX1234" },
];

export default async function AccountsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const showInactive = sp(params, "inactive") === "1";
  const { accounts, ctx } = await userQuery(async (db, ctx) => ({ accounts: await listAccounts(db, { includeInactive: showInactive }), ctx }));
  const fmt = ctx.fmt;
  const assets = sum(accounts.filter((a) => !a.is_liability).map((a) => a.balance));
  const liabilities = sum(accounts.filter((a) => a.is_liability).map((a) => a.balance));

  return (
    <>
      <PageHeader title="Accounts" sub="Balances are calculated from the ledger — never typed in." actions={
        <>
          <Link className="btn" href={showInactive ? "/accounts" : "/accounts?inactive=1"}>{showInactive ? "Hide inactive" : "Show inactive"}</Link>
          <FormDrawerButton label="Add account" icon={<Plus size={16} />} title="New account" action={createAccountAction} submitLabel="Create account" defaultOpen={sp(params, "new") === "1"} fields={accountFields(ctx.today)} />
        </>
      } />
      <div className="grid g3" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
        <div className="card metric"><div className="metric-label">Account assets</div><div className="metric-value"><Money value={assets.toString()} fmt={fmt} /></div></div>
        <div className="card metric"><div className="metric-label">Card & loan balances</div><div className="metric-value neg"><Money value={liabilities.toString()} fmt={fmt} /></div></div>
        <div className="card metric"><div className="metric-label">Net (ledger)</div><div className="metric-value"><Money value={assets.minus(liabilities).toString()} fmt={fmt} /></div><div className="metric-foot">Investments at cost · see Net Worth for market value</div></div>
      </div>
      {accounts.length === 0 && <div className="card"><EmptyState icon={<Wallet size={20} />} title="No accounts yet" text="Add your savings account, cash or wallet to start recording transactions." /></div>}
      {GROUPS.map((g) => {
        const list = accounts.filter((a) => g.types.includes(a.account_type));
        if (!list.length) return null;
        return (
          <Card key={g.title} title={<span className="row"><g.icon size={16} aria-hidden /> {g.title}</span>} action={<span className="meta money">{formatMoney(sum(list.map((a) => a.balance)).toString(), fmt.currency, fmt.locale)}</span>}>
            <div className="grid g-auto">
              {list.map((a) => (
                <Link key={a.account_id} href={`/accounts/${a.account_id}`} className="card card-tight acct-card" style={{ boxShadow: "none", opacity: a.is_active ? 1 : 0.6 }}>
                  <div className="row-between"><span className="badge">{label(a.account_type)}</span>{!a.is_active && <span className="badge">Inactive</span>}{a.last_reconciled_at && <span className="badge pos">Reconciled {formatDate(a.last_reconciled_at)}</span>}</div>
                  <div><div style={{ fontWeight: 650 }}>{a.account_name}</div><div className="meta">{a.institution_name ?? "—"} {a.account_number_masked ? `· ${a.account_number_masked}` : ""}</div></div>
                  <div className={`money ${a.is_liability && D(a.balance).gt(0) ? "neg" : ""}`} style={{ fontSize: 20, fontWeight: 700 }}>{formatMoney(a.balance, a.currency, fmt.locale)}</div>
                  <div className="meta">Opening <Money value={a.opening_balance} fmt={{ currency: a.currency, locale: fmt.locale }} /> on {formatDate(a.opening_date)}</div>
                </Link>
              ))}
            </div>
          </Card>
        );
      })}
    </>
  );
}
