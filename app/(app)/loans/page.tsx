import Link from "next/link";
import { Landmark, Plus } from "lucide-react";
import { createLoanAction, repayLoanAction } from "@/app/actions";
import { Bars } from "@/components/charts";
import { RouteDrawer } from "@/components/RouteDrawer";
import { FormDrawerButton } from "@/components/ui/client";
import { Card, EmptyState, label, Money, PageHeader, Progress, StatusBadge } from "@/components/ui";
import { D, sum } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { sp, userQuery, type SearchParams } from "@/lib/page";
import { listAccounts } from "@/lib/services/core";
import { listLoans, loanSchedule } from "@/lib/services/wealth";

export const metadata = { title: "Loans" };

export default async function LoansPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const loanId = sp(params, "loan");
  const { loans, banks, schedule, ctx } = await userQuery(async (db, ctx) => ({
    loans: await listLoans(db, ctx.today), banks: (await listAccounts(db)).filter((a) => !a.is_liability), ctx,
    schedule: loanId && /^[0-9a-f-]{36}$/i.test(loanId) ? await loanSchedule(db, loanId) : null,
  }));
  const fmt = ctx.fmt;
  const active = loans.filter((l) => l.status === "active");
  const outstanding = sum(active.map((l) => l.ledger_outstanding));
  const emi = sum(active.map((l) => l.emi_amount));
  const weightedRate = outstanding.isZero() ? D(0) : sum(active.map((l) => D(l.ledger_outstanding).times(l.interest_rate))).div(outstanding);
  const nextDue = active.map((l) => l.next_due_date).filter(Boolean).sort()[0];

  return (
    <>
      <PageHeader title="Loans" sub="EMIs are split into principal (reduces the liability) and interest (an expense)." actions={
        <FormDrawerButton label="Add loan" icon={<Plus size={16} />} title="New loan" action={createLoanAction} submitLabel="Add loan" defaultOpen={sp(params, "new") === "1"} fields={[
          { name: "loan_name", label: "Loan name", type: "text", required: true, placeholder: "e.g. Home loan", full: true },
          { name: "lender", label: "Lender", type: "text", required: true },
          { name: "loan_type", label: "Type", type: "select", required: true, defaultValue: "home", options: ["home", "vehicle", "personal", "education", "gold", "credit_line", "other"].map((v) => ({ value: v, label: label(v) })) },
          { name: "principal_amount", label: "Sanctioned principal", type: "money", required: true },
          { name: "outstanding_principal", label: "Outstanding principal today", type: "money", required: true },
          { name: "interest_rate", label: "Interest rate (% p.a.)", type: "number", required: true, step: "0.01", min: "0" },
          { name: "tenure_months", label: "Tenure (months)", type: "number", required: true, min: "1", max: "600" },
          { name: "emi_amount", label: "EMI", type: "money", hint: "Leave blank to calculate from principal, rate and tenure." },
          { name: "emi_day", label: "EMI day of month", type: "number", defaultValue: "5", min: "1", max: "28" },
          { name: "start_date", label: "Start date", type: "date", required: true, defaultValue: ctx.today },
          { name: "disbursed_to_account_id", label: "Disbursed into (new loans)", type: "select", options: banks.map((b) => ({ value: b.account_id, label: b.account_name })), placeholder: "Existing loan — no disbursal", hint: "Choose an account only if the money is being received now.", full: true },
        ]} />
      } />
      {loans.length === 0 ? <div className="card"><EmptyState icon={<Landmark size={20} />} title="No loans recorded" text="Add a home, vehicle or personal loan to track EMIs and interest." /></div> : (
        <>
          <div className="grid g4">
            <div className="card metric"><div className="metric-label">Total outstanding</div><div className="metric-value neg"><Money value={outstanding.toString()} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Monthly EMI</div><div className="metric-value"><Money value={emi.toString()} fmt={fmt} /></div></div>
            <div className="card metric"><div className="metric-label">Weighted interest rate</div><div className="metric-value">{weightedRate.toFixed(2)}%</div></div>
            <div className="card metric"><div className="metric-label">Next due date</div><div className="metric-value" style={{ fontSize: 20 }}>{nextDue ? formatDate(nextDue) : "—"}</div></div>
          </div>
          <Card title="Principal vs interest paid">
            <Bars horizontal height={Math.max(140, loans.length * 56)} data={loans.map((l) => ({ label: l.loan_name, principal: l.principal_repaid, interest: l.interest_paid }))}
              series={[{ key: "principal", label: "Principal repaid", colour: "#5267E8" }, { key: "interest", label: "Interest paid", colour: "#F2A541" }]} />
          </Card>
          <div className="grid g2">
            {loans.map((l) => {
              const repaidPct = D(l.principal_amount).isZero() ? D(0) : D(l.principal_amount).minus(D(l.ledger_outstanding)).div(D(l.principal_amount)).times(100);
              return (
                <Card key={l.id} title={<span>{l.loan_name} <span className="meta">· {l.lender}</span></span>} action={<StatusBadge status={l.status} />}>
                  <div className="stack">
                    <div className="row-between"><span className="meta">Outstanding</span><strong className="money neg" style={{ fontSize: 20 }}><Money value={l.ledger_outstanding} fmt={fmt} /></strong></div>
                    <Progress percent={repaidPct.toString()} status="on_track" label={`${l.loan_name} repaid`} />
                    <div className="meta">{repaidPct.toFixed(1)}% of <Money value={l.principal_amount} fmt={fmt} /> repaid</div>
                    <div className="grid g2">
                      <div><div className="meta">EMI</div><strong className="money"><Money value={l.emi_amount} fmt={fmt} /></strong></div>
                      <div><div className="meta">Rate</div><strong>{D(l.interest_rate).toFixed(2)}% p.a.</strong></div>
                      <div><div className="meta">Remaining tenure</div><strong>{l.remaining_months} months</strong></div>
                      <div><div className="meta">Next due</div><strong>{l.next_due_date ? formatDate(l.next_due_date) : "—"}</strong></div>
                      <div><div className="meta">Interest paid</div><strong className="money"><Money value={l.interest_paid} fmt={fmt} /></strong></div>
                      <div><div className="meta">Projected interest</div><strong className="money"><Money value={l.projected_interest} fmt={fmt} /></strong></div>
                    </div>
                    <div className="row wrap">
                      {l.status === "active" && (
                        <FormDrawerButton className="btn btn-primary btn-sm" label="Record repayment" title={`Repay ${l.loan_name}`} action={repayLoanAction} submitLabel="Post repayment"
                          intro={<>Interest for this month on the current outstanding is <strong><Money value={l.next_interest} fmt={fmt} /></strong>. Leave interest blank to use it; the rest goes to principal.</>}
                          confirm="The principal portion reduces the loan balance; the interest and charges are recorded as expenses."
                          fields={[
                            { name: "loan_id", type: "hidden", defaultValue: l.id },
                            { name: "from_account_id", label: "Paid from", type: "select", required: true, options: banks.map((b) => ({ value: b.account_id, label: b.account_name })), placeholder: "Select account" },
                            { name: "total", label: "Total payment", type: "money", required: true, defaultValue: D(l.emi_amount).toFixed(2) },
                            { name: "payment_date", label: "Payment date", type: "date", required: true, defaultValue: ctx.today },
                            { name: "interest", label: "Interest component", type: "money", placeholder: D(l.next_interest).toFixed(2) },
                            { name: "charges", label: "Other charges", type: "money", defaultValue: "0" },
                          ]} />
                      )}
                      <Link className="btn btn-sm" href={`/loans?loan=${l.id}`} scroll={false}>Repayment schedule</Link>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}
      {schedule && (
        <RouteDrawer param="loan" title={`${schedule.loan.loan_name} — schedule`}>
          <div className="stack">
            <p className="meta" style={{ margin: 0 }}>Projection uses the current ledger outstanding of <Money value={schedule.loan.ledger_outstanding} fmt={fmt} />, {schedule.loan.interest_rate}% p.a. and an EMI of <Money value={schedule.loan.emi_amount} fmt={fmt} /> on a reducing balance.</p>
            <a className="btn btn-sm" href={`/api/reports/loan-schedule?loan=${schedule.loan.id}&format=xlsx`}>Download schedule (Excel)</a>
            <table className="table">
              <thead><tr><th>#</th><th>Date</th><th className="money">Payment</th><th className="money">Principal</th><th className="money">Interest</th><th className="money">Balance</th></tr></thead>
              <tbody>
                {schedule.repayments.map((r) => <tr key={r.id} style={{ background: "var(--positive-soft)" }}><td>Paid</td><td className="num">{formatDate(r.payment_date)}</td><td className="money"><Money value={r.total_payment} fmt={fmt} /></td><td className="money"><Money value={r.principal_component} fmt={fmt} /></td><td className="money"><Money value={r.interest_component} fmt={fmt} /></td><td /></tr>)}
                {schedule.projected.map((r) => <tr key={r.period}><td>{r.period}</td><td className="num">{formatDate(r.due_date)}</td><td className="money"><Money value={r.emi} fmt={fmt} /></td><td className="money"><Money value={r.principal} fmt={fmt} /></td><td className="money"><Money value={r.interest} fmt={fmt} /></td><td className="money"><Money value={r.closing} fmt={fmt} /></td></tr>)}
              </tbody>
            </table>
          </div>
        </RouteDrawer>
      )}
    </>
  );
}
