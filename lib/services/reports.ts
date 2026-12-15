import type { Db } from "../db";
import { D, money, sum } from "../finance/decimal";
import { calculateSavingsRate } from "../finance/calculations";
import { financialYear, monthKeys } from "../finance/periods";
import { budgetView, cashFlowSeries } from "./analytics";
import { creditCardSummaries, getProfile, netWorthSummary } from "./core";
import { listRecurringRules } from "./planning";
import { listLoans, loanSchedule, portfolio } from "./wealth";

export type ColType = "text" | "money" | "date" | "percent" | "number";
export interface ReportColumn { key: string; label: string; type: ColType }
export interface Report { id: string; title: string; subtitle: string; columns: ReportColumn[]; rows: Record<string, string | null>[]; totals?: Record<string, string | null>; currency: string; locale: string; notes?: string }
export interface ReportParams { from: string; to: string; today: string; account?: string; loan?: string }

export const REPORTS: { id: string; title: string; description: string; needs?: "account" | "loan" }[] = [
  { id: "income-expense", title: "Income & expense statement", description: "Income and expenses by category for the period." },
  { id: "monthly-cash-flow", title: "Monthly cash flow", description: "Income, expenses and net cash flow per month." },
  { id: "annual-cash-flow", title: "Annual cash flow", description: "Financial-year totals for the last five years." },
  { id: "category-expenses", title: "Category-wise expenses", description: "Expense breakdown with share of total." },
  { id: "account-ledger", title: "Account-wise ledger", description: "Every posting to one account with running balance.", needs: "account" },
  { id: "budget-variance", title: "Budget variance", description: "Budget vs actual per category for budgets in the period." },
  { id: "net-worth", title: "Net worth statement", description: "Assets, liabilities and net worth as of today." },
  { id: "investment-portfolio", title: "Investment portfolio", description: "Holdings, cost, market value, returns and XIRR." },
  { id: "loan-schedule", title: "Loan schedule", description: "Repayments made and projected amortisation.", needs: "loan" },
  { id: "credit-card-summary", title: "Credit card summary", description: "Limits, outstanding, utilisation and statements." },
  { id: "savings-rate", title: "Savings rate analysis", description: "Monthly income, expenses, savings and savings rate." },
  { id: "recurring-expenses", title: "Recurring expense report", description: "Active recurring payments and annualised cost." },
];

const ANNUAL: Record<string, number> = { daily: 365, weekly: 52, monthly: 12, quarterly: 4, yearly: 1 };

export async function buildReport(db: Db, id: string, p: ReportParams): Promise<Report> {
  const profile = await getProfile(db);
  const base = { currency: profile.base_currency, locale: profile.locale, subtitle: `${p.from} to ${p.to}` };
  const meta = REPORTS.find((r) => r.id === id);
  if (!meta) throw new Error("Validation: Unknown report");
  const title = meta.title;

  switch (id) {
    case "income-expense": {
      const rows = (await db.query(
        `select c.category_type as type, coalesce(p.name, c.name) as category, c.name as subcategory,
                sum(case when c.category_type = 'income' then l.credit - l.debit else l.debit - l.credit end) as amount
           from v_ledger_lines l join categories c on c.id = l.category_id left join categories p on p.id = c.parent_id
          where l.entry_date between $1 and $2 and c.category_type in ('income','expense')
          group by 1,2,3 having sum(l.debit) <> sum(l.credit) order by 1 desc, 4 desc`, [p.from, p.to])).rows;
      const inc = sum(rows.filter((r) => r.type === "income").map((r) => r.amount));
      const exp = sum(rows.filter((r) => r.type === "expense").map((r) => r.amount));
      return { ...base, id, title, columns: [{ key: "type", label: "Type", type: "text" }, { key: "category", label: "Category", type: "text" }, { key: "subcategory", label: "Sub-category", type: "text" }, { key: "amount", label: "Amount", type: "money" }],
        rows: [...rows.map((r) => ({ ...r, type: r.type === "income" ? "Income" : "Expense", amount: money(r.amount) })),
          { type: "Total", category: "Total income", subcategory: "", amount: money(inc) }, { type: "Total", category: "Total expenses", subcategory: "", amount: money(exp) }],
        totals: { type: "Net", category: "Net savings", subcategory: "", amount: money(inc.minus(exp)) } };
    }
    case "monthly-cash-flow":
    case "savings-rate": {
      const r = (await db.query(
        `select to_char(entry_date,'YYYY-MM') as month,
                coalesce(sum(case when category_type='income' then credit - debit end),0) as income,
                coalesce(sum(case when category_type='expense' then debit - credit end),0) as expenses
           from v_ledger_lines where entry_date between $1 and $2 and category_type in ('income','expense') group by 1`, [p.from, p.to])).rows;
      const m = new Map(r.map((x) => [x.month, x]));
      const rows = monthKeys(p.from, p.to).map((k) => {
        const x = m.get(k) ?? { income: "0", expenses: "0" };
        const rate = calculateSavingsRate(x.income, x.expenses);
        return { month: k, income: money(x.income), expenses: money(x.expenses), net: money(D(x.income).minus(D(x.expenses))), rate: rate ? rate.toFixed(2) : null };
      });
      const ti = sum(rows.map((x) => x.income)); const te = sum(rows.map((x) => x.expenses));
      const tr = calculateSavingsRate(ti, te);
      const cols: ReportColumn[] = [{ key: "month", label: "Month", type: "text" }, { key: "income", label: "Income", type: "money" }, { key: "expenses", label: "Expenses", type: "money" }, { key: "net", label: id === "savings-rate" ? "Savings" : "Net cash flow", type: "money" }];
      if (id === "savings-rate") cols.push({ key: "rate", label: "Savings rate", type: "percent" });
      return { ...base, id, title, columns: cols, rows, totals: { month: "Total", income: money(ti), expenses: money(te), net: money(ti.minus(te)), rate: tr ? tr.toFixed(2) : null } };
    }
    case "annual-cash-flow": {
      const fy = financialYear(p.today, profile.financial_year_start_month);
      const startYear = Number(fy.start.slice(0, 4));
      const rows = [];
      for (let y = startYear - 4; y <= startYear; y++) {
        const f = financialYear(`${y}-${String(profile.financial_year_start_month).padStart(2, "0")}-01`, profile.financial_year_start_month);
        const x = (await db.query(
          `select coalesce(sum(case when category_type='income' then credit - debit end),0) as income,
                  coalesce(sum(case when category_type='expense' then debit - credit end),0) as expenses
             from v_ledger_lines where entry_date between $1 and $2 and category_type in ('income','expense')`, [f.start, f.end])).rows[0];
        const rate = calculateSavingsRate(x.income, x.expenses);
        rows.push({ year: f.label, income: money(x.income), expenses: money(x.expenses), net: money(D(x.income).minus(D(x.expenses))), rate: rate ? rate.toFixed(2) : null });
      }
      return { ...base, id, title, subtitle: "Last five financial years", columns: [{ key: "year", label: "Year", type: "text" }, { key: "income", label: "Income", type: "money" }, { key: "expenses", label: "Expenses", type: "money" }, { key: "net", label: "Net", type: "money" }, { key: "rate", label: "Savings rate", type: "percent" }], rows };
    }
    case "category-expenses": {
      const rows = (await db.query(
        `select coalesce(p.name, c.name) as category, sum(l.debit - l.credit) as amount, count(distinct l.transaction_id)::int as count
           from v_ledger_lines l join categories c on c.id = l.category_id left join categories p on p.id = c.parent_id
          where l.entry_date between $1 and $2 and c.category_type = 'expense' group by 1 having sum(l.debit - l.credit) > 0 order by 2 desc`, [p.from, p.to])).rows;
      const total = sum(rows.map((r) => r.amount));
      return { ...base, id, title, columns: [{ key: "category", label: "Category", type: "text" }, { key: "count", label: "Transactions", type: "number" }, { key: "amount", label: "Amount", type: "money" }, { key: "share", label: "Share", type: "percent" }],
        rows: rows.map((r) => ({ category: r.category, count: String(r.count), amount: money(r.amount), share: total.isZero() ? "0" : D(r.amount).div(total).times(100).toFixed(2) })),
        totals: { category: "Total", count: String(rows.reduce((a, r) => a + r.count, 0)), amount: money(total), share: "100" } };
    }
    case "account-ledger": {
      if (!p.account) throw new Error("Validation: Choose an account");
      const acc = (await db.query("select account_name, account_type from accounts where id = $1", [p.account])).rows[0];
      if (!acc) throw new Error("Validation: Account not found");
      const liab = ["credit_card", "loan"].includes(acc.account_type);
      const sign = liab ? "jl.credit - jl.debit" : "jl.debit - jl.credit";
      const opening = (await db.query(`select coalesce(sum(${sign}),0) as b from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id where jl.account_id = $1 and je.entry_date < $2`, [p.account, p.from])).rows[0].b;
      const rows = (await db.query(
        `select je.entry_date as date, coalesce(t.transaction_number,'') as ref, je.description, jl.debit, jl.credit,
                $3::numeric + sum(${sign}) over (order by je.entry_date, je.created_at, jl.id) as balance
           from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id left join transactions t on t.id = je.transaction_id
          where jl.account_id = $1 and je.entry_date between $2 and $4 order by je.entry_date, je.created_at, jl.id`, [p.account, p.from, opening, p.to])).rows;
      return { ...base, id, title: `${title} — ${acc.account_name}`, columns: [{ key: "date", label: "Date", type: "date" }, { key: "ref", label: "Reference", type: "text" }, { key: "description", label: "Description", type: "text" }, { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }, { key: "balance", label: "Balance", type: "money" }],
        rows: [{ date: p.from, ref: "", description: "Opening balance", debit: null, credit: null, balance: money(opening) }, ...rows.map((r) => ({ ...r, debit: D(r.debit).isZero() ? null : money(r.debit), credit: D(r.credit).isZero() ? null : money(r.credit), balance: money(r.balance) }))] };
    }
    case "budget-variance": {
      const ids = (await db.query("select id from budgets where start_date <= $2 and end_date >= $1 order by start_date", [p.from, p.to])).rows;
      const rows: Record<string, string | null>[] = [];
      for (const b of ids) {
        const v = (await budgetView(db, b.id))!;
        for (const c of v.categories) rows.push({ budget: `${v.budget_name} (${v.start_date})`, category: c.name, budgeted: c.allocated, actual: c.actual, variance: c.remaining, used: c.percent, status: c.status.replace("_", " ") });
        rows.push({ budget: `${v.budget_name} (${v.start_date})`, category: "Overall", budgeted: money(v.total_budget), actual: v.actual, variance: v.remaining, used: v.percent, status: v.overallStatus.replace("_", " ") });
      }
      return { ...base, id, title, columns: [{ key: "budget", label: "Budget", type: "text" }, { key: "category", label: "Category", type: "text" }, { key: "budgeted", label: "Budgeted", type: "money" }, { key: "actual", label: "Actual", type: "money" }, { key: "variance", label: "Variance", type: "money" }, { key: "used", label: "Used", type: "percent" }, { key: "status", label: "Status", type: "text" }], rows,
        notes: "Positive variance = under budget." };
    }
    case "net-worth": {
      const nw = await netWorthSummary(db);
      const rows = [
        ...nw.assetComposition.map((a) => ({ section: "Assets", item: a.label, amount: a.value })),
        { section: "Assets", item: "Total assets", amount: nw.totalAssets },
        ...nw.liabilityComposition.map((a) => ({ section: "Liabilities", item: a.label, amount: a.value })),
        { section: "Liabilities", item: "Total liabilities", amount: nw.totalLiabilities },
      ];
      return { ...base, id, title, subtitle: `As of ${p.today}`, columns: [{ key: "section", label: "Section", type: "text" }, { key: "item", label: "Item", type: "text" }, { key: "amount", label: "Amount", type: "money" }], rows,
        totals: { section: "", item: "Net worth", amount: nw.netWorth }, notes: "Investments at latest valuation; manual assets/liabilities linked to ledger accounts are excluded to avoid double counting." };
    }
    case "investment-portfolio": {
      const pf = await portfolio(db, p.today);
      return { ...base, id, title, subtitle: `As of ${p.today}`,
        columns: [{ key: "asset_name", label: "Holding", type: "text" }, { key: "asset_class", label: "Class", type: "text" }, { key: "quantity", label: "Units", type: "number" }, { key: "average_cost", label: "Avg cost", type: "money" }, { key: "valuation_price", label: "Price", type: "money" }, { key: "cost_basis", label: "Invested", type: "money" }, { key: "market_value", label: "Value", type: "money" }, { key: "unrealised", label: "Unrealised", type: "money" }, { key: "xirr", label: "XIRR", type: "percent" }],
        rows: pf.holdings.map((h) => ({ asset_name: h.asset_name, asset_class: h.asset_class, quantity: D(h.quantity).toString(), average_cost: money(h.average_cost), valuation_price: h.valuation_price ? money(h.valuation_price) : null, cost_basis: h.cost_basis, market_value: h.market_value, unrealised: h.unrealised, xirr: h.xirr })),
        totals: { asset_name: "Total", asset_class: "", quantity: "", average_cost: null, valuation_price: null, cost_basis: pf.summary.costBasis, market_value: pf.summary.marketValue, unrealised: pf.summary.unrealised, xirr: pf.summary.xirr } };
    }
    case "loan-schedule": {
      const loans = await listLoans(db, p.today);
      const loanId = p.loan ?? loans[0]?.id;
      if (!loanId) return { ...base, id, title, columns: [{ key: "info", label: "Info", type: "text" }], rows: [{ info: "No loans recorded" }] };
      const s = (await loanSchedule(db, loanId))!;
      const rows = [
        ...s.repayments.map((r) => ({ kind: "Paid", date: r.payment_date, emi: money(r.total_payment), principal: money(r.principal_component), interest: money(r.interest_component), charges: money(r.other_charges), closing: null as string | null })),
        ...s.projected.map((r) => ({ kind: "Projected", date: r.due_date, emi: r.emi, principal: r.principal, interest: r.interest, charges: "0.0000", closing: r.closing })),
      ];
      return { ...base, id, title: `${title} — ${s.loan.loan_name}`, subtitle: `${s.loan.lender} · ${s.loan.interest_rate}% p.a.`,
        columns: [{ key: "kind", label: "Status", type: "text" }, { key: "date", label: "Date", type: "date" }, { key: "emi", label: "Payment", type: "money" }, { key: "principal", label: "Principal", type: "money" }, { key: "interest", label: "Interest", type: "money" }, { key: "charges", label: "Charges", type: "money" }, { key: "closing", label: "Closing balance", type: "money" }], rows };
    }
    case "credit-card-summary": {
      const cards = await creditCardSummaries(db);
      return { ...base, id, title, subtitle: `As of ${p.today}`,
        columns: [{ key: "card_name", label: "Card", type: "text" }, { key: "issuer", label: "Issuer", type: "text" }, { key: "credit_limit", label: "Limit", type: "money" }, { key: "outstanding", label: "Outstanding", type: "money" }, { key: "available", label: "Available", type: "money" }, { key: "utilisation", label: "Utilisation", type: "percent" }, { key: "cycle", label: "Statement / due day", type: "text" }],
        rows: cards.map((c) => ({ card_name: c.card_name, issuer: c.issuer, credit_limit: money(c.credit_limit), outstanding: money(c.outstanding), available: c.available, utilisation: c.utilisation, cycle: `${c.statement_day} / ${c.due_day}` })),
        totals: { card_name: "Total", issuer: "", credit_limit: money(sum(cards.map((c) => c.credit_limit))), outstanding: money(sum(cards.map((c) => c.outstanding))), available: money(sum(cards.map((c) => c.available))), utilisation: null, cycle: "" } };
    }
    case "recurring-expenses": {
      const rules = (await listRecurringRules(db)).filter((r) => r.is_active && r.transaction_type !== "income");
      const rows = rules.map((r) => {
        const perYear = D(r.amount).times(ANNUAL[r.frequency]).div(r.interval_value);
        return { rule_name: r.rule_name, kind: r.payment_kind.replaceAll("_", " "), frequency: `${r.interval_value > 1 ? `every ${r.interval_value} ` : ""}${r.frequency}`, amount: money(r.amount), next: r.next_run_date, account: r.account_name, annual: money(perYear), monthly: money(perYear.div(12)) };
      });
      return { ...base, id, title, subtitle: "Active outgoing recurring rules",
        columns: [{ key: "rule_name", label: "Payment", type: "text" }, { key: "kind", label: "Type", type: "text" }, { key: "frequency", label: "Frequency", type: "text" }, { key: "amount", label: "Amount", type: "money" }, { key: "next", label: "Next due", type: "date" }, { key: "account", label: "Account", type: "text" }, { key: "monthly", label: "Monthly equiv.", type: "money" }, { key: "annual", label: "Annual cost", type: "money" }],
        rows, totals: { rule_name: "Total", kind: "", frequency: "", amount: null, next: null, account: "", monthly: money(sum(rows.map((r) => r.monthly))), annual: money(sum(rows.map((r) => r.annual))) } };
    }
  }
  throw new Error("Validation: Unknown report");
}

export { cashFlowSeries };
