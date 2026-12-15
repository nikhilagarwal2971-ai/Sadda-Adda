import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Inbox, Minus } from "lucide-react";
import { D } from "@/lib/finance/decimal";
import { formatMoney, formatPercent } from "@/lib/format";

export interface Fmt { currency: string; locale: string }

export function Money({ value, fmt, sign, className, compact }: { value: string | null | undefined; fmt: Fmt; sign?: boolean; className?: string; compact?: boolean }) {
  if (value === null || value === undefined) return <span className={className}>—</span>;
  return <span className={`money ${className ?? ""}`}>{formatMoney(value, fmt.currency, fmt.locale, { sign, compact })}</span>;
}

/** Signed amount coloured by direction (green inflow, red outflow). */
export function SignedMoney({ value, fmt, neutral }: { value: string; fmt: Fmt; neutral?: boolean }) {
  const d = D(value);
  const cls = neutral ? "" : d.gt(0) ? "pos" : d.lt(0) ? "neg" : "";
  return <span className={`money ${cls}`} style={{ fontWeight: 600 }}>{formatMoney(value, fmt.currency, fmt.locale, { sign: !neutral })}</span>;
}

export function Trend({ pct, inverse, suffix = "%" }: { pct: string | null; inverse?: boolean; suffix?: string }) {
  if (pct === null) return <span className="trend flat"><Minus size={12} aria-hidden /> n/a</span>;
  const d = D(pct);
  if (d.abs().lt(0.05)) return <span className="trend flat"><Minus size={12} aria-hidden /> 0{suffix}</span>;
  const good = inverse ? d.lt(0) : d.gt(0);
  return (
    <span className={`trend ${good ? "up" : "down"}`} aria-label={`${d.gt(0) ? "up" : "down"} ${d.abs().toFixed(1)}${suffix}`}>
      {d.gt(0) ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}
      {d.abs().toFixed(1)}{suffix}
    </span>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}

export function Card({ title, action, children, className, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`card ${className ?? ""}`} id={id} aria-label={typeof title === "string" ? title : undefined}>
      {(title || action) && (
        <div className="card-head">
          {title && <h2 className="card-title">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function MetricCard({ label, icon, value, fmt, previous, change, changePct, inverse, isPercent, testId }: {
  label: string; icon: ReactNode; value: string | null; fmt: Fmt; previous: string | null; change: string | null; changePct: string | null; inverse?: boolean; isPercent?: boolean; testId?: string;
}) {
  const show = (v: string | null) => (v === null ? "—" : isPercent ? formatPercent(v, 1) : formatMoney(v, fmt.currency, fmt.locale));
  const changeText = change === null ? null : isPercent ? `${D(change).gt(0) ? "+" : ""}${D(change).toFixed(1)} pp` : formatMoney(change, fmt.currency, fmt.locale, { sign: true });
  return (
    <div className="card metric" data-testid={testId}>
      <div className="metric-label"><span className="metric-icon" aria-hidden>{icon}</span>{label}</div>
      <div className="metric-value">{show(value)}</div>
      <div className="metric-foot">
        {isPercent ? <Trend pct={change} inverse={inverse} suffix=" pp" /> : <Trend pct={changePct} inverse={inverse} />}
        <span>{changeText ? `${changeText} vs ` : "vs "}{show(previous)} previous</span>
      </div>
    </div>
  );
}

export function Badge({ children, tone }: { children: ReactNode; tone?: "pos" | "neg" | "warn" | "accent" }) {
  return <span className={`badge ${tone ?? ""}`}>{children}</span>;
}

const STATUS_TONE: Record<string, "pos" | "neg" | "warn" | "accent" | undefined> = {
  posted: "accent", cleared: "pos", reconciled: "pos", void: "neg", paid: "pos", overdue: "neg", partially_paid: "warn", open: "accent",
  mismatch: "neg", pending: "warn", skipped: undefined, failed: "neg", on_track: "pos", warning: "warn", exceeded: "neg", active: "pos",
  achieved: "pos", closed: undefined, due_soon: "warn", scheduled: "accent", succeeded: "pos", running: "warn",
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status]}>{status.replaceAll("_", " ")}</Badge>;
}

export function Progress({ percent, status, label }: { percent: string | number; status?: string; label: string }) {
  const p = Math.max(0, Math.min(100, Number(percent)));
  return (
    <div className={`progress ${status ?? ""}`} role="progressbar" aria-valuenow={Math.round(Number(percent))} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <span style={{ width: `${p}%` }} />
    </div>
  );
}

export function EmptyState({ title, text, action, icon }: { title: string; text?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty" role="status">
      <span className="icon-tile" aria-hidden>{icon ?? <Inbox size={20} />}</span>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ title = "We couldn't load this", text, retryHref }: { title?: string; text?: string; retryHref?: string }) {
  return (
    <div className="empty" role="alert">
      <span className="icon-tile neg" aria-hidden><AlertTriangle size={20} /></span>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {retryHref && <Link className="btn btn-sm" href={retryHref}>Try again</Link>}
    </div>
  );
}

export function Skeleton({ h = 16, w = "100%", style }: { h?: number; w?: number | string; style?: React.CSSProperties }) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} aria-hidden />;
}

export function PageSkeleton() {
  return (
    <div className="page" aria-busy="true" aria-label="Loading">
      <Skeleton h={34} w={260} />
      <div className="grid g4">{[0, 1, 2, 3].map((i) => <div key={i} className="card"><Skeleton h={14} w={90} /><Skeleton h={28} w={160} style={{ marginTop: 12 }} /><Skeleton h={12} w={120} style={{ marginTop: 12 }} /></div>)}</div>
      <div className="card"><Skeleton h={260} /></div>
      <div className="card">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={18} style={{ marginBottom: 14 }} />)}</div>
    </div>
  );
}

export const TYPE_LABELS: Record<string, string> = {
  savings: "Savings", current: "Current", cash: "Cash", wallet: "Wallet", fixed_deposit: "Fixed deposit", investment: "Investment",
  credit_card: "Credit card", loan: "Loan", income: "Income", expense: "Expense", transfer: "Transfer", refund: "Refund",
  opening_balance: "Opening balance", loan_repayment: "Loan repayment", investment_buy: "Investment buy", investment_sell: "Investment sale", adjustment: "Adjustment",
  upi: "UPI", debit_card: "Debit card", net_banking: "Net banking", cheque: "Cheque", auto_debit: "Auto-debit", other: "Other",
};
export const label = (k: string | null | undefined) => (k ? TYPE_LABELS[k] ?? k.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase()) : "—");
