import { z } from "zod";
import type { Db } from "../db";
import { D, Decimal, money, sum } from "../finance/decimal";
import {
  amortisationSchedule, calculateEMI, calculatePortfolioReturn, calculateXIRR, monthlyInterest,
} from "../finance/calculations";
import { addMonthsClamped, monthsBetween } from "../finance/periods";
import { createAccount } from "./accounts";
import { creditCardSummaries } from "./core";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const posMoney = z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/, "Enter a valid amount");
const uuid = z.string().uuid();

// ---------------------------------------------------------------- credit cards
export const CardInput = z.object({
  card_name: z.string().trim().min(1).max(80),
  issuer: z.string().trim().min(1).max(80),
  network: z.enum(["visa", "mastercard", "rupay", "amex", "diners", "other"]).optional(),
  last_four: z.string().regex(/^\d{4}$/, "Enter the last 4 digits").optional().or(z.literal("")).transform((v) => v || undefined),
  credit_limit: posMoney.refine((v) => D(v).gt(0), "Credit limit must be greater than zero"),
  statement_day: z.coerce.number().int().min(1).max(28),
  due_day: z.coerce.number().int().min(1).max(28),
  annual_fee: posMoney.default("0"),
  rewards_program: z.string().max(80).optional(),
  current_outstanding: posMoney.default("0"),
  opening_date: isoDate,
});

export async function createCreditCard(db: Db, c: z.infer<typeof CardInput>) {
  const accountId = await createAccount(db, {
    account_name: c.card_name, institution_name: c.issuer, account_type: "credit_card", currency: "INR",
    opening_balance: c.current_outstanding, opening_date: c.opening_date, account_number_masked: c.last_four ? `XXXX${c.last_four}` : undefined,
  });
  return (await db.query(
    `insert into credit_cards(account_id, card_name, issuer, network, last_four, credit_limit, statement_day, due_day, annual_fee, rewards_program)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [accountId, c.card_name, c.issuer, c.network ?? null, c.last_four ?? null, c.credit_limit, c.statement_day, c.due_day, c.annual_fee, c.rewards_program || null])).rows[0].id as string;
}

/** Most recent statement-cycle boundaries for a card on/before `asOf`. */
export function statementCycle(asOf: string, statementDay: number, dueDay: number) {
  const [y, m, d] = asOf.split("-").map(Number);
  const iso = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
  const end = d >= statementDay ? iso(y, m - 1, statementDay) : iso(y, m - 2, statementDay);
  const start = addMonthsClamped(end, -1, statementDay);
  const startPlusOne = new Date(Date.parse(start) + 86400000).toISOString().slice(0, 10);
  const due = dueDay > statementDay ? iso(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 1, dueDay) : addMonthsClamped(end, 1, dueDay);
  return { statement_start: startPlusOne, statement_end: end, statement_date: end, due_date: due };
}

/**
 * Generate (or refresh) the statement for the latest closed cycle from the ledger:
 * statement amount = card balance at statement end; payments = card debits after statement end up to due date (or today).
 * If the issuer's figure is provided it is compared (status 'reconciled' or 'mismatch').
 */
export async function generateStatement(db: Db, cardId: string, asOf: string, issuerAmount?: string) {
  const card = (await db.query("select * from credit_cards where id = $1", [cardId])).rows[0];
  if (!card) throw new Error("Validation: Card not found");
  const cyc = statementCycle(asOf, card.statement_day, card.due_day);
  const bal = (await db.query(
    `select coalesce(sum(jl.credit - jl.debit),0) as bal from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id
      where jl.account_id = $1 and je.entry_date <= $2`, [card.account_id, cyc.statement_end])).rows[0].bal;
  const paid = (await db.query(
    `select coalesce(sum(jl.debit),0) as paid from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id
      where jl.account_id = $1 and je.entry_date > $2 and je.entry_date <= $3 and je.status = 'posted'`,
    [card.account_id, cyc.statement_end, asOf < cyc.due_date ? asOf : cyc.due_date])).rows[0].paid;
  const stmtAmt = D(bal);
  const outstanding = Decimal.max(stmtAmt.minus(D(paid)), 0);
  let status = outstanding.isZero() ? "paid" : D(paid).gt(0) ? "partially_paid" : asOf > cyc.due_date ? "overdue" : "open";
  if (issuerAmount !== undefined && issuerAmount !== "") status = D(issuerAmount).eq(stmtAmt) ? (outstanding.isZero() ? "paid" : "reconciled") : "mismatch";
  await db.query(
    `insert into credit_card_statements(credit_card_id, statement_start, statement_end, statement_date, due_date, statement_amount, issuer_statement_amount, payment_amount, outstanding_amount, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (credit_card_id, statement_end) do update set statement_amount = excluded.statement_amount,
       issuer_statement_amount = coalesce(excluded.issuer_statement_amount, credit_card_statements.issuer_statement_amount),
       payment_amount = excluded.payment_amount, outstanding_amount = excluded.outstanding_amount, status = excluded.status`,
    [cardId, cyc.statement_start, cyc.statement_end, cyc.statement_date, cyc.due_date, money(stmtAmt), issuerAmount || null, money(paid), money(outstanding), status]);
  return { ...cyc, statement_amount: money(stmtAmt), payment_amount: money(paid), outstanding_amount: money(outstanding), status };
}

export async function cardsOverview(db: Db) {
  const cards = await creditCardSummaries(db);
  const statements = (await db.query("select * from credit_card_statements order by statement_end desc")).rows;
  const spend = (await db.query(
    `select jl.account_id, coalesce(sum(jl.credit),0) as spend from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id
      where je.entry_date >= date_trunc('month', current_date) and jl.account_id in (select account_id from credit_cards) group by jl.account_id`)).rows;
  const spendMap = new Map(spend.map((s) => [s.account_id, s.spend]));
  return cards.map((c) => ({ ...c, month_spend: money(spendMap.get(c.account_id) ?? 0), statements: statements.filter((s) => s.credit_card_id === c.id).slice(0, 6) }));
}

// ---------------------------------------------------------------- loans
export const LoanInput = z.object({
  loan_name: z.string().trim().min(1).max(100),
  lender: z.string().trim().min(1).max(100),
  loan_type: z.enum(["home", "vehicle", "personal", "education", "gold", "credit_line", "other"]),
  principal_amount: posMoney.refine((v) => D(v).gt(0), "Principal must be greater than zero"),
  outstanding_principal: posMoney,
  interest_rate: z.coerce.number().min(0).max(99),
  tenure_months: z.coerce.number().int().min(1).max(600),
  emi_amount: posMoney.optional().or(z.literal("")).transform((v) => v || undefined),
  emi_day: z.coerce.number().int().min(1).max(28).default(5),
  start_date: isoDate,
  /** if set, the loan is disbursed into this account (Dr bank / Cr loan) instead of opening-balance equity */
  disbursed_to_account_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
}).refine((l) => D(l.outstanding_principal).lte(D(l.principal_amount)), { path: ["outstanding_principal"], message: "Outstanding cannot exceed principal" });

export async function createLoan(db: Db, l: z.infer<typeof LoanInput>) {
  const emi = l.emi_amount ?? money(calculateEMI(l.principal_amount, l.interest_rate, l.tenure_months), 2);
  const today = new Date().toISOString().slice(0, 10);
  const accountId = await createAccount(db, {
    account_name: l.loan_name, institution_name: l.lender, account_type: "loan", currency: "INR",
    opening_balance: l.disbursed_to_account_id ? "0" : l.outstanding_principal,
    opening_date: l.disbursed_to_account_id ? l.start_date : (l.start_date < today ? l.start_date : today),
  });
  if (l.disbursed_to_account_id) {
    await db.query("select post_transaction($1::jsonb)", [JSON.stringify({
      transaction_type: "transfer", transaction_date: l.start_date, amount: l.outstanding_principal, account_id: accountId,
      counter_account_id: l.disbursed_to_account_id, description: `Loan disbursal — ${l.loan_name}`,
    })]);
  }
  const maturity = addMonthsClamped(l.start_date, l.tenure_months);
  return (await db.query(
    `insert into loans(account_id, lender, loan_name, loan_type, principal_amount, outstanding_principal, interest_rate, tenure_months, emi_amount, emi_day, start_date, maturity_date)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [accountId, l.lender, l.loan_name, l.loan_type, l.principal_amount, l.outstanding_principal, l.interest_rate, l.tenure_months, emi, l.emi_day, l.start_date, maturity])).rows[0].id as string;
}

export async function listLoans(db: Db, today: string) {
  const rows = (await db.query(
    `select l.*, b.balance as ledger_outstanding,
            (select coalesce(sum(interest_component),0) from loan_repayments r where r.loan_id = l.id) as interest_paid,
            (select coalesce(sum(principal_component),0) from loan_repayments r where r.loan_id = l.id) as principal_repaid,
            (select max(payment_date) from loan_repayments r where r.loan_id = l.id) as last_payment
       from loans l join v_account_balances b on b.account_id = l.account_id order by l.status, l.start_date`)).rows;
  return rows.map((l) => {
    const remaining = amortisationSchedule(l.ledger_outstanding, l.interest_rate, 600, l.emi_amount);
    const next = l.last_payment && l.last_payment.slice(0, 7) >= today.slice(0, 7)
      ? addMonthsClamped(today, 1, l.emi_day)
      : Number(today.slice(8, 10)) <= l.emi_day ? `${today.slice(0, 8)}${String(l.emi_day).padStart(2, "0")}` : addMonthsClamped(today, 1, l.emi_day);
    return {
      ...l, remaining_months: remaining.length, next_due_date: l.status === "active" ? next : null,
      next_interest: money(monthlyInterest(l.ledger_outstanding, l.interest_rate), 2),
      projected_interest: money(sum(remaining.map((r) => r.interest)), 2),
      elapsed_months: Math.max(0, monthsBetween(l.start_date, today)),
    };
  });
}

export async function loanSchedule(db: Db, loanId: string) {
  const l = (await db.query("select l.*, b.balance as ledger_outstanding from loans l join v_account_balances b on b.account_id = l.account_id where l.id = $1", [loanId])).rows[0];
  if (!l) return null;
  const repayments = (await db.query("select * from loan_repayments where loan_id = $1 order by payment_date", [loanId])).rows;
  const projected = amortisationSchedule(l.ledger_outstanding, l.interest_rate, 600, l.emi_amount).map((r, i) => ({
    period: r.period, due_date: addMonthsClamped(new Date().toISOString().slice(0, 10), i + 1, l.emi_day),
    opening: money(r.opening, 2), emi: money(r.emi, 2), interest: money(r.interest, 2), principal: money(r.principal, 2), closing: money(r.closing, 2),
  }));
  return { loan: l, repayments, projected };
}

export const RepaymentInput = z.object({
  loan_id: uuid,
  from_account_id: uuid,
  payment_date: isoDate,
  total: posMoney.refine((v) => D(v).gt(0), "Amount must be greater than zero"),
  interest: posMoney.optional().or(z.literal("")).transform((v) => v || undefined),
  charges: posMoney.default("0"),
  idempotency_key: z.string().max(100).optional(),
});

/** Splits the payment into interest (computed on ledger outstanding unless given), charges and principal. */
export async function repayLoan(db: Db, r: z.infer<typeof RepaymentInput>) {
  const l = (await db.query("select l.*, b.balance from loans l join v_account_balances b on b.account_id = l.account_id where l.id = $1", [r.loan_id])).rows[0];
  if (!l) throw new Error("Validation: Loan not found");
  const interest = r.interest !== undefined ? D(r.interest) : monthlyInterest(l.balance, l.interest_rate);
  const principal = D(r.total).minus(interest).minus(D(r.charges));
  if (principal.lt(0)) throw new Error("Validation: Payment does not cover the interest and charges due");
  const capped = principal.gt(D(l.balance)) ? D(l.balance) : principal;
  if (!capped.eq(principal)) throw new Error(`Validation: Principal component exceeds outstanding of ${money(l.balance, 2)}`);
  return (await db.query("select post_loan_repayment($1::jsonb) as id", [JSON.stringify({
    loan_id: r.loan_id, from_account_id: r.from_account_id, payment_date: r.payment_date, principal: money(principal), interest: money(interest),
    charges: r.charges, idempotency_key: r.idempotency_key,
  })])).rows[0].id as string;
}

// ---------------------------------------------------------------- investments
export const InvestmentAccountInput = z.object({
  account_name: z.string().trim().min(1).max(100),
  institution: z.string().trim().max(100).optional(),
  account_type: z.enum(["demat", "mutual_fund", "ppf", "epf", "nps", "fixed_income", "gold", "real_estate", "other"]),
  opening_date: isoDate,
});

export async function createInvestmentAccount(db: Db, a: z.infer<typeof InvestmentAccountInput>) {
  const accountId = await createAccount(db, { account_name: a.account_name, institution_name: a.institution, account_type: "investment", currency: "INR", opening_balance: "0", opening_date: a.opening_date });
  return (await db.query("insert into investment_accounts(account_id, account_name, institution, account_type) values ($1,$2,$3,$4) returning id",
    [accountId, a.account_name, a.institution || null, a.account_type])).rows[0].id as string;
}

export const HoldingInput = z.object({
  investment_account_id: uuid,
  asset_name: z.string().trim().min(1).max(120),
  asset_class: z.enum(["mutual_fund", "equity", "etf", "fixed_deposit", "bond", "ppf", "epf", "nps", "gold", "real_estate", "other"]),
  isin_or_symbol: z.string().trim().max(30).optional(),
});

export async function createHolding(db: Db, h: z.infer<typeof HoldingInput>) {
  return (await db.query("insert into investment_holdings(investment_account_id, asset_name, asset_class, isin_or_symbol) values ($1,$2,$3,$4) returning id",
    [h.investment_account_id, h.asset_name, h.asset_class, h.isin_or_symbol || null])).rows[0].id as string;
}

export const TradeInput = z.object({
  holding_id: uuid,
  transaction_type: z.enum(["buy", "sell"]),
  transaction_date: isoDate,
  quantity: z.string().regex(/^\d{1,16}(\.\d{1,8})?$/, "Enter a valid quantity").refine((v) => D(v).gt(0), "Quantity must be greater than zero"),
  price: z.string().regex(/^\d{1,12}(\.\d{1,8})?$/, "Enter a valid price"),
  fees: posMoney.default("0"),
  cash_account_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  idempotency_key: z.string().max(100).optional(),
});

export async function recordTrade(db: Db, t: z.infer<typeof TradeInput>) {
  return (await db.query("select record_investment_trade($1::jsonb) as id", [JSON.stringify(t)])).rows[0].id as string;
}

export async function recordValuation(db: Db, holdingId: string, date: string, price: string) {
  await db.query("select record_holding_valuation($1, $2, $3, 'manual')", [holdingId, date, price]);
}

export async function portfolio(db: Db, today: string) {
  const holdings = (await db.query(
    `select h.*, ia.account_name as investment_account_name, ia.account_id,
            h.quantity * h.average_cost as cost_basis,
            h.quantity * coalesce(h.valuation_price, h.average_cost) as market_value,
            (select coalesce(sum(realised_gain),0) from investment_transactions t where t.holding_id = h.id) as realised
       from investment_holdings h join investment_accounts ia on ia.id = h.investment_account_id order by market_value desc`)).rows;
  const trades = (await db.query(
    `select t.*, h.asset_name from investment_transactions t join investment_holdings h on h.id = t.holding_id order by t.transaction_date desc, t.created_at desc`)).rows;
  const accounts = (await db.query(
    `select ia.*, b.balance from investment_accounts ia join v_account_balances b on b.account_id = ia.account_id order by ia.account_name`)).rows;

  const perHolding = holdings.map((h) => {
    const flows = trades.filter((t) => t.holding_id === h.id).map((t) => ({ date: t.transaction_date, amount: t.transaction_type === "buy" ? D(t.amount).neg() : D(t.amount) }));
    if (D(h.market_value).gt(0)) flows.push({ date: today, amount: D(h.market_value) });
    const xirr = calculateXIRR(flows);
    const ret = calculatePortfolioReturn(h.cost_basis, h.market_value, h.realised);
    return { ...h, cost_basis: money(h.cost_basis), market_value: money(h.market_value), unrealised: money(ret.unrealised), return_pct: ret.absoluteReturnPct?.toFixed(2) ?? null, xirr: xirr ? xirr.times(100).toFixed(2) : null };
  });
  const allFlows = trades.map((t) => ({ date: t.transaction_date, amount: t.transaction_type === "buy" ? D(t.amount).neg() : D(t.amount) }));
  const totalMV = sum(holdings.map((h) => h.market_value));
  if (totalMV.gt(0)) allFlows.push({ date: today, amount: totalMV });
  const xirr = calculateXIRR(allFlows);
  const ret = calculatePortfolioReturn(sum(holdings.map((h) => h.cost_basis)), totalMV, sum(holdings.map((h) => h.realised)));
  const totalInvested = sum(trades.filter((t) => t.transaction_type === "buy").map((t) => t.amount));

  const alloc = new Map<string, ReturnType<typeof D>>();
  const byClass = new Map<string, { cost: ReturnType<typeof D>; mv: ReturnType<typeof D> }>();
  for (const h of holdings) {
    alloc.set(h.asset_class, (alloc.get(h.asset_class) ?? D(0)).plus(D(h.market_value)));
    const c = byClass.get(h.asset_class) ?? { cost: D(0), mv: D(0) };
    byClass.set(h.asset_class, { cost: c.cost.plus(D(h.cost_basis)), mv: c.mv.plus(D(h.market_value)) });
  }
  // growth: cumulative cost by month vs market value from valuations (latest known per month)
  const growth = (await db.query(
    `with months as (select (date_trunc('month', $1::date) - make_interval(months => g) + interval '1 month - 1 day')::date as d from generate_series(0, 11) g)
     select m.d::text as date,
       coalesce((select sum(case when t.transaction_type = 'buy' then t.cost_basis else -t.cost_basis end) from investment_transactions t where t.transaction_date <= m.d), 0) as invested,
       coalesce((select sum(
          (select coalesce(sum(case when t.transaction_type='buy' then t.quantity else -t.quantity end),0) from investment_transactions t where t.holding_id = h.id and t.transaction_date <= m.d)
          * coalesce((select v.price from investment_valuations v where v.holding_id = h.id and v.valuation_date <= m.d order by v.valuation_date desc limit 1),
                     (select t.price from investment_transactions t where t.holding_id = h.id and t.transaction_date <= m.d order by t.transaction_date desc limit 1), 0))
         from investment_holdings h), 0) as value
     from months m order by m.d`, [today])).rows.map((r) => ({ date: r.date, invested: money(r.invested), value: money(r.value) }));

  return {
    accounts, holdings: perHolding, trades: trades.slice(0, 50), growth,
    summary: {
      totalInvested: money(totalInvested), costBasis: money(ret.invested), marketValue: money(ret.currentValue), unrealised: money(ret.unrealised),
      realised: money(ret.realised), returnPct: ret.absoluteReturnPct?.toFixed(2) ?? null, xirr: xirr ? xirr.times(100).toFixed(2) : null,
    },
    allocation: [...alloc.entries()].map(([k, v]) => ({ label: k, value: money(v) })).filter((a) => D(a.value).gt(0)),
    classPerformance: [...byClass.entries()].map(([k, v]) => ({ label: k, cost: money(v.cost), value: money(v.mv), returnPct: v.cost.isZero() ? null : v.mv.minus(v.cost).div(v.cost).times(100).toFixed(2) })),
  };
}

// ---------------------------------------------------------------- manual assets & liabilities
export const AssetInput = z.object({
  asset_name: z.string().trim().min(1).max(120),
  asset_type: z.enum(["real_estate", "vehicle", "gold", "jewellery", "collectible", "business", "receivable", "other"]),
  purchase_date: isoDate.optional().or(z.literal("")).transform((v) => v || undefined),
  purchase_cost: posMoney.optional().or(z.literal("")).transform((v) => v || undefined),
  current_value: posMoney,
  valuation_date: isoDate,
  linked_account_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  notes: z.string().max(500).optional(),
});
export async function createAsset(db: Db, a: z.infer<typeof AssetInput>) {
  await db.query(
    `insert into assets(asset_name, asset_type, purchase_date, purchase_cost, current_value, valuation_date, linked_account_id, notes) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [a.asset_name, a.asset_type, a.purchase_date ?? null, a.purchase_cost ?? null, a.current_value, a.valuation_date, a.linked_account_id ?? null, a.notes || null]);
}
export async function revalueAsset(db: Db, id: string, value: string, date: string) {
  await db.query("update assets set current_value = $2, valuation_date = $3 where id = $1", [id, value, date]);
}
export const LiabilityInput = z.object({
  liability_name: z.string().trim().min(1).max(120),
  liability_type: z.enum(["informal_loan", "tax_payable", "payable", "other"]),
  outstanding_amount: posMoney,
  valuation_date: isoDate,
  linked_loan_id: uuid.optional().or(z.literal("")).transform((v) => v || undefined),
  notes: z.string().max(500).optional(),
});
export async function createLiability(db: Db, l: z.infer<typeof LiabilityInput>) {
  await db.query(
    `insert into liabilities(liability_name, liability_type, outstanding_amount, valuation_date, linked_loan_id, notes) values ($1,$2,$3,$4,$5,$6)`,
    [l.liability_name, l.liability_type, l.outstanding_amount, l.valuation_date, l.linked_loan_id ?? null, l.notes || null]);
}
