import { CalendarClock, Plus } from "lucide-react";
import { createRecurringAction, postOccurrenceAction, postRuleNowAction, skipOccurrenceAction, toggleRuleAction } from "@/app/actions";
import { ActionButton, FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader, StatusBadge } from "@/components/ui";
import { D, sum } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { loadLookups, sp, userQuery, type SearchParams } from "@/lib/page";
import { listOccurrences, listRecurringRules } from "@/lib/services/planning";
import { upcomingPayments } from "@/lib/services/upcoming";

export const metadata = { title: "Recurring payments" };
const KINDS = ["rent", "utility", "subscription", "insurance", "emi", "credit_card_bill", "sip", "salary", "other"];
const PER_YEAR: Record<string, number> = { daily: 365, weekly: 52, monthly: 12, quarterly: 4, yearly: 1 };

export default async function RecurringPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const { rules, occurrences, upcoming, lookups, ctx } = await userQuery(async (db, ctx) => ({
    rules: await listRecurringRules(db), occurrences: await listOccurrences(db, 40), upcoming: await upcomingPayments(db, ctx.today, 45), lookups: await loadLookups(db), ctx,
  }));
  const fmt = ctx.fmt;
  const monthly = sum(rules.filter((r) => r.is_active && r.transaction_type !== "income").map((r) => D(r.amount).times(PER_YEAR[r.frequency]).div(r.interval_value).div(12)));
  const pending = occurrences.filter((o) => o.status === "pending" || o.status === "failed");

  return (
    <>
      <PageHeader title="Recurring payments" sub="Schedules for bills, EMIs, SIPs, insurance and income. Automation posts auto-pay items once — never twice." actions={
        <FormDrawerButton label="New schedule" icon={<Plus size={16} />} title="New recurring payment" action={createRecurringAction} submitLabel="Create schedule" defaultOpen={sp(params, "new") === "1"} fields={[
          { name: "rule_name", label: "Name", type: "text", required: true, placeholder: "e.g. House rent", full: true },
          { name: "transaction_type", label: "Type", type: "select", required: true, defaultValue: "expense", options: [{ value: "expense", label: "Expense" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfer (card bill, SIP, EMI to loan)" }] },
          { name: "payment_kind", label: "Kind", type: "select", required: true, defaultValue: "rent", options: KINDS.map((k) => ({ value: k, label: label(k) })) },
          { name: "amount", label: "Amount", type: "money", required: true },
          { name: "account_id", label: "From / into account", type: "select", required: true, options: lookups.accounts.map((a) => ({ value: a.id, label: a.name })), placeholder: "Select account" },
          { name: "category_id", label: "Category (income/expense)", type: "select", options: lookups.categories.map((c) => ({ value: c.id, label: `${c.type === "income" ? "Income · " : ""}${c.parent ? c.parent + " › " : ""}${c.name}` })), placeholder: "Select category" },
          { name: "counter_account_id", label: "To account (transfers)", type: "select", options: lookups.accounts.map((a) => ({ value: a.id, label: a.name })), placeholder: "Not a transfer" },
          { name: "merchant_name", label: "Payee / merchant", type: "text" },
          { name: "frequency", label: "Frequency", type: "select", required: true, defaultValue: "monthly", options: ["daily", "weekly", "monthly", "quarterly", "yearly"].map((f) => ({ value: f, label: label(f) })) },
          { name: "interval_value", label: "Every", type: "number", defaultValue: "1", min: "1", max: "52", hint: "e.g. 2 = every 2nd period" },
          { name: "start_date", label: "First due date", type: "date", required: true, defaultValue: ctx.today },
          { name: "end_date", label: "End date (optional)", type: "date" },
          { name: "auto_post", label: "Auto-post on the due date (auto-debit)", type: "checkbox", defaultValue: false, full: true, hint: "Otherwise you'll get a reminder and confirm each payment." },
        ]} />
      } />

      <div className="grid g3" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
        <div className="card metric"><div className="metric-label">Active schedules</div><div className="metric-value">{rules.filter((r) => r.is_active).length}</div></div>
        <div className="card metric"><div className="metric-label">Monthly commitments</div><div className="metric-value"><Money value={monthly.toString()} fmt={fmt} /></div><div className="metric-foot">Outgoing, annualised ÷ 12</div></div>
        <div className="card metric"><div className="metric-label">Awaiting confirmation</div><div className={`metric-value ${pending.length ? "warn" : ""}`}>{pending.length}</div></div>
      </div>

      {pending.length > 0 && (
        <Card title="Needs your confirmation">
          <div className="list">
            {pending.map((o) => (
              <div className="list-item" key={o.id}>
                <span className={`icon-tile ${o.status === "failed" ? "neg" : "warn"}`} aria-hidden><CalendarClock size={16} /></span>
                <div className="grow"><strong>{o.rule_name}</strong><div className="meta">Due {formatDate(o.scheduled_date)}{o.error ? ` · ${o.error}` : ""}</div></div>
                <Money value={o.amount} fmt={fmt} />
                <ActionButton action={postOccurrenceAction} payload={{ id: o.id }} label="Post" className="btn btn-primary btn-sm" confirm={`Post ${o.rule_name} dated ${o.scheduled_date} to your ledger?`} />
                <ActionButton action={skipOccurrenceAction} payload={{ id: o.id }} label="Skip" />
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Upcoming (45 days)">
        {upcoming.length === 0 ? <EmptyState title="Nothing due soon" /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Payment</th><th>Kind</th><th>Due</th><th>Account</th><th className="money">Amount</th><th>Status</th><th /></tr></thead>
            <tbody>{upcoming.map((u) => (
              <tr key={u.key}><td><strong>{u.name}</strong></td><td>{label(u.kind)}</td><td className="num">{formatDate(u.due_date)} <span className="meta">({u.days < 0 ? `${-u.days}d overdue` : u.days === 0 ? "today" : `in ${u.days}d`})</span></td><td>{u.account_name}</td>
                <td className="money"><Money value={u.amount} fmt={fmt} /></td><td><StatusBadge status={u.status} /></td>
                <td>{u.source === "recurring" && u.rule_id && <ActionButton action={postRuleNowAction} payload={{ id: u.rule_id }} label="Pay now" confirm={`Post ${u.name} now and move the schedule to the next date?`} />}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="meta" style={{ marginBottom: 0 }}>Credit-card bills and EMIs without a schedule are included from card statements and loan terms.</p>
      </Card>

      <Card title="All schedules">
        {rules.length === 0 ? <EmptyState title="No recurring payments" text="Add rent, utilities, subscriptions, insurance, SIPs or salary." /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Kind</th><th>Frequency</th><th>Account</th><th>Next</th><th className="money">Amount</th><th>Mode</th><th /></tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.id} style={{ opacity: r.is_active ? 1 : 0.55 }}>
                <td><strong>{r.rule_name}</strong><div className="meta">{label(r.transaction_type)}{r.category_name ? ` · ${r.category_name}` : ""}{r.counter_account_name ? ` → ${r.counter_account_name}` : ""}</div></td>
                <td>{label(r.payment_kind)}</td><td>{r.interval_value > 1 ? `Every ${r.interval_value} ` : ""}{label(r.frequency)}</td><td>{r.account_name}</td>
                <td className="num">{r.is_active ? formatDate(r.next_run_date) : "—"}</td><td className="money"><Money value={r.amount} fmt={fmt} /></td>
                <td>{r.auto_post ? <span className="badge accent">Auto-post</span> : <span className="badge">Reminder</span>}</td>
                <td><ActionButton action={toggleRuleAction} payload={{ id: r.id, active: r.is_active ? "false" : "true" }} label={r.is_active ? "Pause" : "Resume"} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>

      {occurrences.some((o) => o.status !== "pending") && (
        <Card title="Posting history">
          <table className="table"><thead><tr><th>Date</th><th>Schedule</th><th className="money">Amount</th><th>Status</th></tr></thead>
            <tbody>{occurrences.filter((o) => o.status !== "pending").slice(0, 15).map((o) => <tr key={o.id}><td className="num">{formatDate(o.scheduled_date)}</td><td>{o.rule_name}</td><td className="money"><Money value={o.amount} fmt={fmt} /></td><td><StatusBadge status={o.status} /></td></tr>)}</tbody></table>
        </Card>
      )}
    </>
  );
}
