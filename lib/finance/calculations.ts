/**
 * Nexus Finance calculation engine.
 * Pure functions over ledger-derived inputs. All arithmetic uses decimal.js; results are
 * returned as Decimal (or plain objects of Decimals) so callers decide on presentation.
 */
import { D, Decimal, sum, type MoneyInput } from "./decimal";

export interface LedgerAmount { debit: MoneyInput; credit: MoneyInput }
export interface CategoryLedgerLine extends LedgerAmount { category_type: string | null }
export interface DatedCategoryLine extends CategoryLedgerLine { entry_date: string }

// ------------------------------------------------------------------ balances & P&L
/** Asset accounts are debit-normal; liability accounts (credit cards, loans) are credit-normal. */
export function calculateAccountBalance(lines: LedgerAmount[], isLiability: boolean): Decimal {
  const dr = sum(lines.map((l) => l.debit));
  const cr = sum(lines.map((l) => l.credit));
  return isLiability ? cr.minus(dr) : dr.minus(cr);
}

/** Income = credits − debits on income categories (debits are income reversals). */
export function calculateMonthlyIncome(lines: CategoryLedgerLine[]): Decimal {
  return sum(lines.filter((l) => l.category_type === "income").map((l) => D(l.credit).minus(D(l.debit))));
}

/** Expenses = debits − credits on expense categories; refunds (credits) offset spend. */
export function calculateMonthlyExpenses(lines: CategoryLedgerLine[]): Decimal {
  return sum(lines.filter((l) => l.category_type === "expense").map((l) => D(l.debit).minus(D(l.credit))));
}

export function calculateSavings(income: MoneyInput, expenses: MoneyInput): Decimal {
  return D(income).minus(D(expenses));
}

/** Savings rate in percent; null when there is no income (rate undefined). */
export function calculateSavingsRate(income: MoneyInput, expenses: MoneyInput): Decimal | null {
  const inc = D(income);
  if (inc.lte(0)) return null;
  return calculateSavings(inc, expenses).div(inc).times(100);
}

export function percentChange(current: MoneyInput, previous: MoneyInput): Decimal | null {
  const prev = D(previous);
  if (prev.isZero()) return null;
  return D(current).minus(prev).div(prev.abs()).times(100);
}

// ------------------------------------------------------------------ net worth
export interface NetWorthAccount { balance: MoneyInput; isLiability: boolean; marketValue?: MoneyInput; costBasis?: MoneyInput }
export interface NetWorthInputs {
  accounts: NetWorthAccount[];
  manualAssets?: { current_value: MoneyInput; linked_account_id?: string | null }[];
  manualLiabilities?: { outstanding_amount: MoneyInput; linked_loan_id?: string | null }[];
}
export interface NetWorthResult { totalAssets: Decimal; totalLiabilities: Decimal; netWorth: Decimal }

/**
 * Investment accounts with holdings are valued at market: holdings MV + uninvested cash
 * (ledger balance − holdings cost). Linked manual assets/liabilities are excluded to avoid
 * double counting what the ledger already holds.
 */
export function investmentAccountValue(a: NetWorthAccount): Decimal {
  if (a.marketValue === undefined || a.marketValue === null) return D(a.balance);
  return D(a.marketValue).plus(D(a.balance).minus(D(a.costBasis)));
}

export function calculateNetWorth(input: NetWorthInputs): NetWorthResult {
  let assets = new Decimal(0);
  let liabilities = new Decimal(0);
  for (const a of input.accounts) {
    if (a.isLiability) liabilities = liabilities.plus(D(a.balance));
    else assets = assets.plus(investmentAccountValue(a));
  }
  for (const m of input.manualAssets ?? []) if (!m.linked_account_id) assets = assets.plus(D(m.current_value));
  for (const m of input.manualLiabilities ?? []) if (!m.linked_loan_id) liabilities = liabilities.plus(D(m.outstanding_amount));
  return { totalAssets: assets, totalLiabilities: liabilities, netWorth: assets.minus(liabilities) };
}

// ------------------------------------------------------------------ budgets & credit
export type BudgetStatus = "on_track" | "warning" | "exceeded";
export interface BudgetUtilisation { allocated: Decimal; actual: Decimal; remaining: Decimal; percent: Decimal; status: BudgetStatus }

export function calculateBudgetUtilisation(allocated: MoneyInput, actual: MoneyInput, alertThresholdPct: MoneyInput = 80): BudgetUtilisation {
  const a = D(allocated);
  const s = D(actual);
  const percent = a.isZero() ? (s.gt(0) ? new Decimal(100) : new Decimal(0)) : s.div(a).times(100);
  const status: BudgetStatus = s.gt(a) ? "exceeded" : percent.gte(D(alertThresholdPct)) ? "warning" : "on_track";
  return { allocated: a, actual: s, remaining: a.minus(s), percent, status };
}

export function calculateCreditUtilisation(outstanding: MoneyInput, limit: MoneyInput) {
  const lim = D(limit);
  const out = Decimal.max(D(outstanding), 0);
  return {
    outstanding: out,
    available: Decimal.max(lim.minus(out), 0),
    percent: lim.isZero() ? new Decimal(0) : out.div(lim).times(100),
  };
}

// ------------------------------------------------------------------ loans
/** EMI = P·r·(1+r)^n / ((1+r)^n − 1), r = monthly rate. */
export function calculateEMI(principal: MoneyInput, annualRatePct: MoneyInput, months: number): Decimal {
  if (!Number.isInteger(months) || months <= 0) throw new Error("Tenure must be a positive number of months");
  const P = D(principal);
  const r = D(annualRatePct).div(1200);
  if (r.isZero()) return P.div(months).toDecimalPlaces(2);
  const f = r.plus(1).pow(months);
  return P.times(r).times(f).div(f.minus(1)).toDecimalPlaces(2);
}

export interface ScheduleRow { period: number; opening: Decimal; emi: Decimal; interest: Decimal; principal: Decimal; closing: Decimal }

/** Reducing-balance amortisation; the final instalment absorbs rounding so closing reaches 0. */
export function amortisationSchedule(principal: MoneyInput, annualRatePct: MoneyInput, months: number, emi?: MoneyInput): ScheduleRow[] {
  const r = D(annualRatePct).div(1200);
  const pay = emi !== undefined ? D(emi) : calculateEMI(principal, annualRatePct, months);
  const rows: ScheduleRow[] = [];
  let bal = D(principal);
  for (let p = 1; p <= months && bal.gt(0); p++) {
    const interest = bal.times(r).toDecimalPlaces(2);
    let princ = pay.minus(interest);
    if (princ.gt(bal) || p === months) princ = bal;
    const thisEmi = princ.plus(interest);
    rows.push({ period: p, opening: bal, emi: thisEmi, interest, principal: princ, closing: bal.minus(princ) });
    bal = bal.minus(princ);
  }
  return rows;
}

export function calculateLoanOutstanding(principal: MoneyInput, annualRatePct: MoneyInput, months: number, paidInstalments: number, emi?: MoneyInput): Decimal {
  const s = amortisationSchedule(principal, annualRatePct, months, emi);
  if (paidInstalments <= 0) return D(principal);
  if (paidInstalments >= s.length) return new Decimal(0);
  return s[paidInstalments - 1].closing;
}

/** Interest due for one month on the current outstanding principal. */
export function monthlyInterest(outstanding: MoneyInput, annualRatePct: MoneyInput): Decimal {
  return D(outstanding).times(D(annualRatePct).div(1200)).toDecimalPlaces(2);
}

// ------------------------------------------------------------------ investments
export interface CashFlow { date: string | Date; amount: MoneyInput }

/**
 * XIRR (annualised, Actual/365) via Newton–Raphson with bisection fallback.
 * Convention: investments are negative, withdrawals/current value positive.
 * Returns a rate as a fraction (0.12 = 12%) or null if it cannot be determined.
 */
export function calculateXIRR(flows: CashFlow[], guess = 0.1): Decimal | null {
  const cf = flows
    .map((f) => ({ t: new Date(f.date).getTime(), a: D(f.amount) }))
    .filter((f) => !f.a.isZero())
    .sort((x, y) => x.t - y.t);
  if (cf.length < 2) return null;
  if (!cf.some((f) => f.a.gt(0)) || !cf.some((f) => f.a.lt(0))) return null;
  const t0 = cf[0].t;
  const years = cf.map((f) => new Decimal(f.t - t0).div(365 * 86400000));
  const npv = (rate: Decimal) => cf.reduce((acc, f, i) => acc.plus(f.a.div(rate.plus(1).pow(years[i]))), new Decimal(0));
  const dnpv = (rate: Decimal) =>
    cf.reduce((acc, f, i) => acc.minus(years[i].times(f.a).div(rate.plus(1).pow(years[i].plus(1)))), new Decimal(0));

  let rate = new Decimal(guess);
  for (let i = 0; i < 100; i++) {
    const v = npv(rate);
    const d = dnpv(rate);
    if (d.isZero()) break;
    const next = rate.minus(v.div(d));
    if (next.lte(-0.9999) || !next.isFinite()) break;
    if (next.minus(rate).abs().lt(1e-10)) return next;
    rate = next;
  }
  // bisection fallback on (-0.9999, 100)
  let lo = new Decimal(-0.9999);
  let hi = new Decimal(100);
  let flo = npv(lo);
  if (flo.times(npv(hi)).gt(0)) return null;
  for (let i = 0; i < 300; i++) {
    const mid = lo.plus(hi).div(2);
    const fm = npv(mid);
    if (fm.abs().lt(1e-9) || hi.minus(lo).lt(1e-12)) return mid;
    if (flo.times(fm).lt(0)) hi = mid;
    else { lo = mid; flo = fm; }
  }
  return lo.plus(hi).div(2);
}

export interface PortfolioReturn { invested: Decimal; currentValue: Decimal; unrealised: Decimal; realised: Decimal; totalGain: Decimal; absoluteReturnPct: Decimal | null }

/** invested = cost basis of current holdings. */
export function calculatePortfolioReturn(costBasis: MoneyInput, marketValue: MoneyInput, realisedGains: MoneyInput = 0): PortfolioReturn {
  const invested = D(costBasis);
  const currentValue = D(marketValue);
  const unrealised = currentValue.minus(invested);
  const realised = D(realisedGains);
  const totalGain = unrealised.plus(realised);
  return { invested, currentValue, unrealised, realised, totalGain, absoluteReturnPct: invested.isZero() ? null : totalGain.div(invested).times(100) };
}

// ------------------------------------------------------------------ cash flow & categories
export type Granularity = "week" | "month";

export function bucketKey(dateStr: string, g: Granularity): string {
  const d = new Date(dateStr + "T00:00:00Z");
  if (g === "month") return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const day = (d.getUTCDay() + 6) % 7; // Monday-start weeks
  const monday = new Date(d.getTime() - day * 86400000);
  return monday.toISOString().slice(0, 10);
}

export interface CashFlowBucket { key: string; income: Decimal; expenses: Decimal; net: Decimal }

export function calculateCashFlow(lines: DatedCategoryLine[], g: Granularity, keys?: string[]): CashFlowBucket[] {
  const map = new Map<string, CashFlowBucket>();
  for (const k of keys ?? []) map.set(k, { key: k, income: new Decimal(0), expenses: new Decimal(0), net: new Decimal(0) });
  for (const l of lines) {
    const k = bucketKey(l.entry_date, g);
    const b = map.get(k) ?? { key: k, income: new Decimal(0), expenses: new Decimal(0), net: new Decimal(0) };
    if (l.category_type === "income") b.income = b.income.plus(D(l.credit).minus(D(l.debit)));
    if (l.category_type === "expense") b.expenses = b.expenses.plus(D(l.debit).minus(D(l.credit)));
    b.net = b.income.minus(b.expenses);
    map.set(k, b);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export interface CategoryAmountLine extends LedgerAmount { root_category_id: string }
export interface CategoryBreakdownRow { categoryId: string; amount: Decimal; percent: Decimal }

/** Net expense by root category (children roll up), largest first; zero/negative rows dropped. */
export function calculateCategoryBreakdown(lines: CategoryAmountLine[]): CategoryBreakdownRow[] {
  const m = new Map<string, Decimal>();
  for (const l of lines) m.set(l.root_category_id, (m.get(l.root_category_id) ?? new Decimal(0)).plus(D(l.debit)).minus(D(l.credit)));
  const rows = [...m.entries()].filter(([, v]) => v.gt(0));
  const total = sum(rows.map(([, v]) => v));
  return rows
    .map(([categoryId, amount]) => ({ categoryId, amount, percent: total.isZero() ? new Decimal(0) : amount.div(total).times(100) }))
    .sort((a, b) => b.amount.comparedTo(a.amount));
}

// ------------------------------------------------------------------ goals
/**
 * Monthly contribution needed to reach target by `months`, with current savings compounding
 * at expectedReturn (annual %, compounded monthly) and contributions made at month end.
 */
export function requiredMonthlyContribution(target: MoneyInput, current: MoneyInput, months: number, expectedReturnPct: MoneyInput = 0): Decimal {
  if (months <= 0) return Decimal.max(D(target).minus(D(current)), 0);
  const r = D(expectedReturnPct).div(1200);
  const fvCurrent = D(current).times(r.plus(1).pow(months));
  const gap = D(target).minus(fvCurrent);
  if (gap.lte(0)) return new Decimal(0);
  if (r.isZero()) return gap.div(months).toDecimalPlaces(2, Decimal.ROUND_UP);
  return gap.times(r).div(r.plus(1).pow(months).minus(1)).toDecimalPlaces(2, Decimal.ROUND_UP);
}
