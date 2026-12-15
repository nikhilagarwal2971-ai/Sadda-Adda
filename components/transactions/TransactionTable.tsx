import Link from "next/link";
import { ArrowDown, ArrowUp, Split } from "lucide-react";
import { label, Money, StatusBadge, type Fmt } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import type { TransactionListRow } from "@/lib/services/transactions";

function amountClass(t: TransactionListRow) {
  if (["transfer", "opening_balance", "investment_buy"].includes(t.transaction_type)) return "";
  return D(t.signed_amount).gt(0) ? "pos" : "";
}

export function TransactionTable({ rows, fmt, sortHref, sort, dir, compact }: {
  rows: TransactionListRow[]; fmt: Fmt; sortHref?: (k: string) => string; sort?: string; dir?: string; compact?: boolean;
}) {
  const head = (k: string, text: string, cls?: string) => (
    <th className={cls} aria-sort={sort === k ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      {sortHref ? <Link href={sortHref(k)}>{text}{sort === k && (dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</Link> : text}
    </th>
  );
  return (
    <>
      <div className="table-wrap tx-table">
        <table className="table">
          <thead>
            <tr>
              {head("date", "Date")}
              <th>Merchant</th>
              {head("description", "Description", compact ? "hide-mobile" : undefined)}
              <th>Category</th>
              <th>Account</th>
              {!compact && <th>Type</th>}
              {head("amount", "Amount", "money")}
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="clickable">
                <td className="num" style={{ whiteSpace: "nowrap" }}><Link href={`/transactions?tx=${t.id}`} aria-label={`Open ${t.description}`}>{formatDate(t.transaction_date)}</Link></td>
                <td className="truncate" style={{ maxWidth: 160 }}>{t.merchant_name ?? <span className="faint">—</span>}</td>
                <td className="truncate" style={{ maxWidth: 220 }}><Link href={`/transactions?tx=${t.id}`}>{t.description || "—"}</Link></td>
                <td>
                  {t.split_count > 0 ? <span className="badge"><Split size={11} /> Split ({t.split_count})</span>
                    : t.category_name ? <span className="row" style={{ gap: 6 }}><span className="dot" style={{ background: t.category_colour ?? "#A3ACBD" }} />{t.category_name}</span> : "—"}
                </td>
                <td className="truncate" style={{ maxWidth: 170 }}>{t.account_name}{t.counter_account_name ? <span className="meta"> → {t.counter_account_name}</span> : null}</td>
                {!compact && <td><span className="meta">{label(t.transaction_type)}</span></td>}
                <td className={`money ${amountClass(t)}`} style={{ fontWeight: 600 }}>
                  <Money value={t.signed_amount} fmt={fmt} sign={!["transfer", "opening_balance"].includes(t.transaction_type)} />
                </td>
                <td><StatusBadge status={t.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tx-list" role="list">
        {rows.map((t) => (
          <Link key={t.id} href={`/transactions?tx=${t.id}`} className="tx-item" role="listitem">
            <span className="tx-avatar" style={{ background: t.category_colour ?? "#6B7A99" }} aria-hidden>{(t.merchant_name ?? t.description ?? "?").slice(0, 1).toUpperCase()}</span>
            <div className="grow">
              <div className="truncate" style={{ fontWeight: 600 }}>{t.merchant_name ?? t.description}</div>
              <div className="meta truncate">{formatDate(t.transaction_date)} · {t.split_count ? "Split" : t.category_name ?? label(t.transaction_type)} · {t.account_name}</div>
            </div>
            <div className="right">
              <div className={`money ${amountClass(t)}`} style={{ fontWeight: 650 }}><Money value={t.signed_amount} fmt={fmt} sign={t.transaction_type !== "transfer"} /></div>
              {t.status === "void" && <StatusBadge status="void" />}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
