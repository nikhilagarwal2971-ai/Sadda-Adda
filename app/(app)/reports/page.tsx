import Link from "next/link";
import { Download, FileSpreadsheet, FileText, Table2 } from "lucide-react";
import { Card, ErrorState, PageHeader } from "@/components/ui";
import { displayCell } from "@/lib/export";
import { dbErrorMessage } from "@/lib/db";
import { sp, userQuery, type SearchParams } from "@/lib/page";
import { listAccounts } from "@/lib/services/core";
import { buildReport, REPORTS, type Report } from "@/lib/services/reports";

export const metadata = { title: "Reports" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const selected = REPORTS.find((r) => r.id === sp(params, "r")) ?? REPORTS[0];
  const { ctx, accounts, loans, report, error } = await userQuery(async (db, ctx) => {
    const from = DATE.test(sp(params, "from") ?? "") ? sp(params, "from")! : ctx.fy.start;
    const to = DATE.test(sp(params, "to") ?? "") ? sp(params, "to")! : ctx.today;
    const accounts = await listAccounts(db, { includeInactive: true });
    const loans = (await db.query("select id, loan_name from loans order by loan_name")).rows as { id: string; loan_name: string }[];
    const account = sp(params, "account") ?? accounts[0]?.account_id;
    let report: Report | null = null;
    let error: string | null = null;
    try {
      if (selected.needs === "account" && !account) error = "Add an account to use this report.";
      else report = await buildReport(db, selected.id, { from, to, today: ctx.today, account, loan: sp(params, "loan") });
    } catch (e) { error = dbErrorMessage(e); }
    return { ctx, accounts, loans, report, error, from, to, account };
  });
  const from = DATE.test(sp(params, "from") ?? "") ? sp(params, "from")! : ctx.fy.start;
  const to = DATE.test(sp(params, "to") ?? "") ? sp(params, "to")! : ctx.today;
  const query = new URLSearchParams({ from, to });
  if (selected.needs === "account") query.set("account", sp(params, "account") ?? accounts[0]?.account_id ?? "");
  if (selected.needs === "loan" && sp(params, "loan")) query.set("loan", sp(params, "loan")!);

  return (
    <>
      <PageHeader title="Report centre" sub="Every report is generated from your ledger at the moment you open or download it." />
      <div className="grid g-side">
        <nav className="card card-tight" aria-label="Reports">
          <div className="list">
            {REPORTS.map((r) => (
              <Link key={r.id} href={`/reports?r=${r.id}&from=${from}&to=${to}`} className="list-item" aria-current={r.id === selected.id ? "page" : undefined} style={{ padding: "9px 8px", borderRadius: 8, background: r.id === selected.id ? "var(--accent-soft)" : undefined }}>
                <Table2 size={15} className={r.id === selected.id ? "" : "muted"} aria-hidden />
                <span style={{ fontSize: 13, fontWeight: r.id === selected.id ? 650 : 500 }}>{r.title}</span>
              </Link>
            ))}
          </div>
        </nav>
        <div className="stack-lg">
          <Card title={selected.title} action={
            <div className="row wrap">
              <a className="btn btn-sm" href={`/api/reports/${selected.id}?${query}&format=csv`} download><Download size={14} /> CSV</a>
              <a className="btn btn-sm" href={`/api/reports/${selected.id}?${query}&format=xlsx`} download><FileSpreadsheet size={14} /> Excel</a>
              <a className="btn btn-sm" href={`/api/reports/${selected.id}?${query}&format=pdf`} download><FileText size={14} /> PDF</a>
            </div>}>
            <p className="meta" style={{ marginTop: -8 }}>{selected.description}</p>
            <form method="get" className="row wrap" aria-label="Report filters" style={{ alignItems: "flex-end" }}>
              <input type="hidden" name="r" value={selected.id} />
              <div className="field"><label htmlFor="r-from">From</label><input id="r-from" type="date" name="from" className="input" defaultValue={from} /></div>
              <div className="field"><label htmlFor="r-to">To</label><input id="r-to" type="date" name="to" className="input" defaultValue={to} /></div>
              {selected.needs === "account" && <div className="field"><label htmlFor="r-acc">Account</label><select id="r-acc" name="account" className="input" defaultValue={sp(params, "account") ?? accounts[0]?.account_id}>{accounts.map((a) => <option key={a.account_id} value={a.account_id}>{a.account_name}</option>)}</select></div>}
              {selected.needs === "loan" && loans.length > 0 && <div className="field"><label htmlFor="r-loan">Loan</label><select id="r-loan" name="loan" className="input" defaultValue={sp(params, "loan") ?? loans[0].id}>{loans.map((l) => <option key={l.id} value={l.id}>{l.loan_name}</option>)}</select></div>}
              <button className="btn btn-primary" type="submit">Update</button>
            </form>
          </Card>
          <Card title={report?.title ?? selected.title} action={report && <span className="meta">{report.subtitle}</span>}>
            {error ? <ErrorState title="Report unavailable" text={error} /> : report && (
              report.rows.length === 0 ? <p className="meta">No data for this period.</p> : (
                <div className="table-wrap"><table className="table" data-testid="report-table">
                  <thead><tr>{report.columns.map((c) => <th key={c.key} className={["money", "percent", "number"].includes(c.type) ? "money" : undefined}>{c.label}</th>)}</tr></thead>
                  <tbody>{report.rows.map((row, i) => <tr key={i}>{report.columns.map((c) => <td key={c.key} className={["money", "percent", "number"].includes(c.type) ? "money" : undefined}>{displayCell(c, row[c.key], report)}</td>)}</tr>)}</tbody>
                  {report.totals && <tfoot><tr>{report.columns.map((c) => <td key={c.key} className={["money", "percent", "number"].includes(c.type) ? "money" : undefined}>{displayCell(c, report.totals![c.key], report)}</td>)}</tr></tfoot>}
                </table></div>
              )
            )}
            {report?.notes && <p className="meta">{report.notes}</p>}
          </Card>
        </div>
      </div>
    </>
  );
}
