import Link from "next/link";
import { FileText } from "lucide-react";
import { deleteDocumentAction } from "@/app/actions";
import { DocumentUploadButton } from "@/components/DocumentUpload";
import { ActionButton } from "@/components/ui/client";
import { Card, EmptyState, label, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { sp, userQuery, type SearchParams } from "@/lib/page";

export const metadata = { title: "Documents" };

function size(n: string | null) {
  const b = Number(n ?? 0);
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

export default async function DocumentsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const type = sp(params, "type");
  const { docs, txs, ctx } = await userQuery(async (db, ctx) => ({
    docs: (await db.query(
      `select d.*, t.description as tx_description, t.transaction_date as tx_date from documents d left join transactions t on t.id = d.linked_transaction_id
        where ($1::text is null or d.document_type = $1) order by d.uploaded_at desc`, [type ?? null])).rows,
    txs: (await db.query("select id, description, transaction_date, amount from transactions where status <> 'void' and transaction_type in ('expense','income','refund') order by transaction_date desc limit 100")).rows,
    ctx,
  }));
  const expiring = docs.filter((d) => d.expiry_date && d.expiry_date >= ctx.today && d.expiry_date <= new Date(Date.parse(ctx.today) + 30 * 86400000).toISOString().slice(0, 10));
  const types = ["receipt", "invoice", "statement", "insurance", "tax", "identity", "property", "warranty", "loan", "investment", "other"];

  return (
    <>
      <PageHeader title="Documents" sub="Receipts, statements, policies and certificates — private to you, with expiry reminders." actions={<DocumentUploadButton transactions={txs.map((t) => ({ id: t.id, label: `${t.transaction_date} · ${t.description} · ${t.amount}` }))} />} />
      {expiring.length > 0 && <div className="alert info" role="status">{expiring.length} document{expiring.length > 1 ? "s" : ""} expire within 30 days: {expiring.map((d) => `${d.document_name} (${formatDate(d.expiry_date)})`).join(", ")}.</div>}
      <div className="segmented" role="group" aria-label="Filter by type" style={{ alignSelf: "flex-start" }}>
        <Link href="/documents" aria-current={!type}>All</Link>
        {types.map((t) => <Link key={t} href={`/documents?type=${t}`} aria-current={type === t}>{label(t)}</Link>)}
      </div>
      <Card>
        {docs.length === 0 ? <EmptyState icon={<FileText size={20} />} title="No documents" text="Upload receipts, statements, insurance policies or tax papers. Link receipts to transactions for an audit trail." /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Type</th><th>Linked transaction</th><th>Issued</th><th>Expires</th><th>Size</th><th /></tr></thead>
            <tbody>{docs.map((d) => (
              <tr key={d.id}>
                <td><a href={`/api/documents/${d.id}`} target="_blank" rel="noopener" className="row" style={{ gap: 8 }}><FileText size={15} className="muted" aria-hidden /><strong>{d.document_name}</strong></a><div className="meta">Uploaded {formatDate(String(d.uploaded_at).slice(0, 10))}</div></td>
                <td><span className="badge">{label(d.document_type)}</span></td>
                <td className="truncate" style={{ maxWidth: 200 }}>{d.linked_transaction_id ? <Link className="card-link" href={`/transactions?tx=${d.linked_transaction_id}`}>{d.tx_description}</Link> : <span className="faint">—</span>}</td>
                <td className="num">{formatDate(d.issue_date)}</td>
                <td className={`num ${d.expiry_date && d.expiry_date < ctx.today ? "neg" : ""}`}>{formatDate(d.expiry_date)}</td>
                <td className="meta">{size(d.size_bytes)}</td>
                <td><div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                  <a className="btn btn-sm" href={`/api/documents/${d.id}`} target="_blank" rel="noopener">Open</a>
                  <ActionButton action={deleteDocumentAction} payload={{ id: d.id }} label="Delete" className="btn btn-sm btn-danger" danger confirm={`Delete ${d.document_name}? The file is removed from storage.`} />
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
