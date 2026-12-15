import type { Db } from "../db";
import { D, money, sum } from "../finance/decimal";
import { calculateNetWorth, calculateCreditUtilisation } from "../finance/calculations";

export interface Profile {
  id: string; full_name: string; email: string | null; phone: string | null; base_currency: string; locale: string;
  timezone: string; financial_year_start_month: number; date_format: string;
}

export async function getProfile(db: Db): Promise<Profile> {
  const r = await db.query("select * from profiles where id = auth.uid()");
  if (!r.rows[0]) throw new Error("Profile not found");
  return r.rows[0];
}

export interface AccountRow {
  account_id: string; account_name: string; account_type: string; institution_name: string | null; currency: string;
  is_active: boolean; is_liability: boolean; balance: string; opening_balance: string; opening_date: string;
  account_number_masked: string | null; last_reconciled_at: string | null; reconciled_balance: string | null;
}

export async function listAccounts(db: Db, opts: { includeInactive?: boolean } = {}): Promise<AccountRow[]> {
  const r = await db.query(
    `select b.*, a.opening_balance, a.opening_date, a.account_number_masked, a.last_reconciled_at, a.reconciled_balance
       from v_account_balances b join accounts a on a.id = b.account_id
      where ($1 or b.is_active)
      order by array_position(array['savings','current','cash','wallet','fixed_deposit','investment','credit_card','loan'], b.account_type), b.account_name`,
    [!!opts.includeInactive]);
  return r.rows;
}

export interface CategoryRow { id: string; name: string; category_type: string; parent_id: string | null; colour: string | null; icon: string | null; system_key: string | null; is_system: boolean; is_active: boolean; parent_name: string | null }

export async function listCategories(db: Db): Promise<CategoryRow[]> {
  const r = await db.query(
    `select c.id, c.name, c.category_type, c.parent_id, coalesce(c.colour, p.colour) as colour, c.icon, c.system_key, c.is_system, c.is_active, p.name as parent_name
       from categories c left join categories p on p.id = c.parent_id
      order by c.category_type, coalesce(p.name, c.name), c.parent_id nulls first, c.name`);
  return r.rows;
}

export async function listMerchants(db: Db) {
  return (await db.query("select id, merchant_name, merchant_category, default_category_id from merchants order by merchant_name")).rows as
    { id: string; merchant_name: string; merchant_category: string | null; default_category_id: string | null }[];
}

/** Investment valuation per ledger account: market value and cost basis of holdings. */
export async function investmentValuesByAccount(db: Db) {
  const r = await db.query(
    `select ia.account_id,
            sum(h.quantity * coalesce(h.valuation_price, h.average_cost)) as market_value,
            sum(h.quantity * h.average_cost) as cost_basis
       from investment_accounts ia join investment_holdings h on h.investment_account_id = ia.id
      group by ia.account_id`);
  return new Map<string, { market_value: string; cost_basis: string }>(r.rows.map((x) => [x.account_id, x]));
}

export interface NetWorthSummary {
  totalAssets: string; totalLiabilities: string; netWorth: string;
  assetComposition: { label: string; value: string }[];
  liabilityComposition: { label: string; value: string }[];
}

const TYPE_LABEL: Record<string, string> = {
  savings: "Bank accounts", current: "Bank accounts", cash: "Cash & wallets", wallet: "Cash & wallets",
  fixed_deposit: "Fixed deposits", investment: "Investments", credit_card: "Credit cards", loan: "Loans",
};

export async function netWorthSummary(db: Db): Promise<NetWorthSummary> {
  const accounts = await listAccounts(db, { includeInactive: true });
  const inv = await investmentValuesByAccount(db);
  const assets = (await db.query("select asset_type, current_value, linked_account_id from assets")).rows;
  const liabilities = (await db.query("select liability_type, outstanding_amount, linked_loan_id from liabilities")).rows;
  const nwAccounts = accounts.map((a) => ({
    balance: a.balance, isLiability: a.is_liability,
    marketValue: inv.get(a.account_id)?.market_value, costBasis: inv.get(a.account_id)?.cost_basis,
  }));
  const r = calculateNetWorth({ accounts: nwAccounts, manualAssets: assets, manualLiabilities: liabilities });

  const comp = new Map<string, ReturnType<typeof D>>();
  const lcomp = new Map<string, ReturnType<typeof D>>();
  accounts.forEach((a, i) => {
    const label = TYPE_LABEL[a.account_type] ?? a.account_type;
    if (a.is_liability) lcomp.set(label, (lcomp.get(label) ?? D(0)).plus(D(a.balance)));
    else {
      const v = nwAccounts[i].marketValue !== undefined ? D(nwAccounts[i].marketValue).plus(D(a.balance).minus(D(nwAccounts[i].costBasis))) : D(a.balance);
      comp.set(label, (comp.get(label) ?? D(0)).plus(v));
    }
  });
  for (const a of assets) if (!a.linked_account_id) {
    const label = a.asset_type === "real_estate" ? "Real estate" : a.asset_type === "vehicle" ? "Vehicles" : ["gold", "jewellery"].includes(a.asset_type) ? "Gold & jewellery" : "Other assets";
    comp.set(label, (comp.get(label) ?? D(0)).plus(D(a.current_value)));
  }
  for (const l of liabilities) if (!l.linked_loan_id) lcomp.set("Other liabilities", (lcomp.get("Other liabilities") ?? D(0)).plus(D(l.outstanding_amount)));
  const toList = (m: Map<string, ReturnType<typeof D>>) =>
    [...m.entries()].filter(([, v]) => !v.isZero()).map(([label, v]) => ({ label, value: money(v) })).sort((a, b) => D(b.value).comparedTo(D(a.value)));
  return {
    totalAssets: money(r.totalAssets), totalLiabilities: money(r.totalLiabilities), netWorth: money(r.netWorth),
    assetComposition: toList(comp), liabilityComposition: toList(lcomp),
  };
}

/**
 * Month-end net worth history derived from the ledger (investments at cost for past months,
 * manual assets at their valuation as of each month end). Snapshots, when present, take precedence.
 */
export async function netWorthHistory(db: Db, months = 12, today: string): Promise<{ date: string; assets: string; liabilities: string; netWorth: string }[]> {
  const r = await db.query(
    `with m as (
       select (date_trunc('month', $1::date) - make_interval(months => g) + interval '1 month - 1 day')::date as d
         from generate_series(0, $2 - 1) g),
     acc as (
       select m.d,
         coalesce(sum(case when not account_is_liability(a.account_type) then jl.debit - jl.credit end), 0) as assets,
         coalesce(sum(case when account_is_liability(a.account_type) then jl.credit - jl.debit end), 0) as liabilities
       from m left join (journal_lines jl
         join journal_entries je on je.id = jl.journal_entry_id
         join accounts a on a.id = jl.account_id) on je.entry_date <= m.d
       group by m.d),
     man as (
       select m.d,
         coalesce((select sum(v.value) from assets s join lateral (
             select value from asset_valuations av where av.asset_id = s.id and av.valuation_date <= m.d
             order by av.valuation_date desc limit 1) v on true where s.linked_account_id is null), 0) as assets,
         coalesce((select sum(outstanding_amount) from liabilities l where l.linked_loan_id is null and l.valuation_date <= m.d), 0) as liabilities
       from m)
     select m.d::text as date,
            coalesce(s.total_assets, acc.assets + man.assets) as assets,
            coalesce(s.total_liabilities, acc.liabilities + man.liabilities) as liabilities
       from m join acc on acc.d = m.d join man on man.d = m.d
       left join net_worth_snapshots s on s.snapshot_date = m.d
      order by m.d`, [today, months]);
  return r.rows.map((x) => ({ date: x.date, assets: money(x.assets), liabilities: money(x.liabilities), netWorth: money(D(x.assets).minus(D(x.liabilities))) }));
}

export async function creditCardSummaries(db: Db) {
  const r = await db.query(
    `select cc.*, b.balance as outstanding, a.account_name, a.is_active
       from credit_cards cc join v_account_balances b on b.account_id = cc.account_id join accounts a on a.id = cc.account_id
      order by cc.card_name`);
  return r.rows.map((c) => {
    const u = calculateCreditUtilisation(c.outstanding, c.credit_limit);
    return { ...c, available: money(u.available), utilisation: u.percent.toFixed(2) } as Record<string, string> & { id: string; card_name: string; issuer: string; statement_day: number; due_day: number; account_id: string; credit_limit: string; outstanding: string; available: string; utilisation: string; last_four: string | null; network: string | null; annual_fee: string; rewards_program: string | null };
  });
}

export function totalOf(rows: { [k: string]: unknown }[], key: string): string {
  return money(sum(rows.map((r) => r[key] as string)));
}
