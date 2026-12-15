import type { Db } from "../db";
import { D, money } from "../finance/decimal";
import { addDays, addMonthsClamped, daysBetween } from "../finance/periods";

export interface UpcomingPayment {
  key: string; name: string; kind: string; amount: string; due_date: string; account_name: string | null;
  status: "overdue" | "due_soon" | "scheduled" | "pending"; days: number; source: "recurring" | "credit_card" | "loan" | "occurrence";
  rule_id?: string; occurrence_id?: string; credit_card_id?: string; loan_id?: string; auto_post?: boolean;
}

/** Next date with day-of-month `day` on or after `from`. */
export function nextDayOfMonth(from: string, day: number): string {
  const [y, m, d] = from.split("-").map(Number);
  const candidate = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return d <= day ? candidate : addMonthsClamped(candidate, 1, day);
}

export async function upcomingPayments(db: Db, today: string, horizonDays = 30): Promise<UpcomingPayment[]> {
  const until = addDays(today, horizonDays);
  const out: UpcomingPayment[] = [];
  const status = (due: string): UpcomingPayment["status"] => {
    const days = daysBetween(today, due);
    return days < 0 ? "overdue" : days <= 3 ? "due_soon" : "scheduled";
  };

  // pending (unposted) occurrences — includes overdue ones
  const occ = await db.query(
    `select o.id, o.scheduled_date, r.id as rule_id, r.rule_name, r.payment_kind, r.amount, a.account_name, r.auto_post
       from scheduled_occurrences o join recurring_rules r on r.id = o.recurring_rule_id join accounts a on a.id = r.account_id
      where o.status = 'pending' and o.scheduled_date <= $1 and r.transaction_type <> 'income' order by o.scheduled_date`, [until]);
  const occRuleDates = new Set<string>();
  for (const o of occ.rows) {
    occRuleDates.add(`${o.rule_id}:${o.scheduled_date}`);
    out.push({ key: `occ:${o.id}`, name: o.rule_name, kind: o.payment_kind, amount: money(o.amount), due_date: o.scheduled_date, account_name: o.account_name,
      status: o.scheduled_date < today ? "overdue" : "pending", days: daysBetween(today, o.scheduled_date), source: "occurrence", rule_id: o.rule_id, occurrence_id: o.id, auto_post: o.auto_post });
  }

  const rules = await db.query(
    `select r.*, a.account_name from recurring_rules r join accounts a on a.id = r.account_id
      where r.is_active and r.transaction_type <> 'income' and r.next_run_date <= $1 and (r.end_date is null or r.next_run_date <= r.end_date)`, [until]);
  for (const r of rules.rows) {
    if (occRuleDates.has(`${r.id}:${r.next_run_date}`)) continue;
    out.push({ key: `rule:${r.id}`, name: r.rule_name, kind: r.payment_kind, amount: money(r.amount), due_date: r.next_run_date, account_name: r.account_name,
      status: status(r.next_run_date), days: daysBetween(today, r.next_run_date), source: "recurring", rule_id: r.id, auto_post: r.auto_post });
  }

  // credit card bills: latest unpaid statement, else the running balance due on the next due day
  const cards = await db.query(
    `select cc.id, cc.card_name, cc.due_day, cc.account_id, b.balance,
            (select row_to_json(s) from credit_card_statements s where s.credit_card_id = cc.id and s.status in ('open','partially_paid','overdue','mismatch')
              order by s.statement_end desc limit 1) as stmt
       from credit_cards cc join v_account_balances b on b.account_id = cc.account_id where b.is_active`);
  const ccRule = new Set(rules.rows.filter((r) => r.payment_kind === "credit_card_bill" && r.counter_account_id).map((r) => r.counter_account_id));
  for (const c of cards.rows) {
    if (ccRule.has(c.account_id)) continue;
    const stmt = c.stmt as null | { due_date: string; outstanding_amount: string; statement_amount: string };
    const due = stmt?.due_date ?? nextDayOfMonth(today, c.due_day);
    const amount = stmt ? D(stmt.outstanding_amount) : D(c.balance);
    if (amount.lte(0) || due > until) continue;
    out.push({ key: `cc:${c.id}`, name: `${c.card_name} bill`, kind: "credit_card_bill", amount: money(amount), due_date: due, account_name: c.card_name,
      status: status(due), days: daysBetween(today, due), source: "credit_card", credit_card_id: c.id });
  }

  // loan EMIs without a recurring rule
  const loans = await db.query(
    `select l.id, l.loan_name, l.emi_amount, l.emi_day, l.account_id, b.balance,
            (select max(payment_date) from loan_repayments lr where lr.loan_id = l.id) as last_paid
       from loans l join v_account_balances b on b.account_id = l.account_id where l.status = 'active'`);
  const emiRule = new Set((await db.query("select counter_account_id from recurring_rules where is_active and payment_kind = 'emi'")).rows.map((r) => r.counter_account_id));
  for (const l of loans.rows) {
    if (emiRule.has(l.account_id)) continue;
    if (D(l.balance).lte(0)) continue;
    let due = nextDayOfMonth(today, l.emi_day);
    if (l.last_paid && l.last_paid.slice(0, 7) === due.slice(0, 7)) due = addMonthsClamped(due, 1, l.emi_day);
    if (due > until) continue;
    out.push({ key: `loan:${l.id}`, name: `${l.loan_name} EMI`, kind: "emi", amount: money(l.emi_amount), due_date: due,
      account_name: l.loan_name, status: status(due), days: daysBetween(today, due), source: "loan", loan_id: l.id });
  }
  return out.sort((a, b) => a.due_date.localeCompare(b.due_date));
}
