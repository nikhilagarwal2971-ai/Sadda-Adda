import Link from "next/link";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CalendarClock, Lightbulb, Plus, Repeat, Upload } from "lucide-react";
import { BottomNav, SidebarNav } from "@/components/shell/nav";
import { TopBar } from "@/components/shell/TopBar";
import { PrefsProvider } from "@/components/ui/client";
import { Money, StatusBadge, type Fmt } from "@/components/ui";
import { D } from "@/lib/finance/decimal";
import { formatDate } from "@/lib/format";
import { loadLookups, pageContext, userQuery } from "@/lib/page";
import { contextPanelData } from "@/lib/services/dashboard";

export const dynamic = "force-dynamic";

async function ContextPanel({ data, fmt }: { data: Awaited<ReturnType<typeof contextPanelData>>; fmt: Fmt }) {
  return (
    <aside className="context-panel" aria-label="Context panel">
      <section className="card card-tight">
        <div className="card-head"><h2 className="card-title">Upcoming payments</h2><Link className="card-link" href="/recurring">View all</Link></div>
        {data.upcoming.length === 0 ? <p className="meta">Nothing due in the next 14 days.</p> : (
          <div className="list">
            {data.upcoming.map((u) => (
              <div key={u.key} className="list-item">
                <span className={`icon-tile ${u.status === "overdue" ? "neg" : u.status === "due_soon" ? "warn" : ""}`} aria-hidden><CalendarClock size={16} /></span>
                <div className="grow"><div className="truncate" style={{ fontWeight: 600, fontSize: 13 }}>{u.name}</div><div className="meta">{u.status === "overdue" ? "Overdue · " : ""}{formatDate(u.due_date)}</div></div>
                <Money value={u.amount} fmt={fmt} className="num" />
              </div>
            ))}
          </div>
        )}
      </section>
      {data.alerts.length > 0 && (
        <section className="card card-tight">
          <div className="card-head"><h2 className="card-title">Budget alerts</h2><Link className="card-link" href="/budgets">Budgets</Link></div>
          <div className="list">
            {data.alerts.slice(0, 4).map((a) => (
              <div key={a.category_id} className="list-item">
                <span className={`icon-tile ${a.status === "exceeded" ? "neg" : "warn"}`} aria-hidden><AlertTriangle size={16} /></span>
                <div className="grow"><div style={{ fontWeight: 600, fontSize: 13 }}>{a.name}</div><div className="meta">{D(a.percent).toFixed(0)}% of <Money value={a.allocated} fmt={fmt} /></div></div>
                <StatusBadge status={a.status} />
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="card card-tight">
        <div className="card-head"><h2 className="card-title">Recent activity</h2><Link className="card-link" href="/transactions">All</Link></div>
        {data.recent.length === 0 ? <p className="meta">No transactions yet.</p> : (
          <div className="list">
            {data.recent.map((t) => (
              <Link key={t.id} href={`/transactions?tx=${t.id}`} className="list-item">
                <span className={`icon-tile ${D(t.signed_amount).gt(0) && t.transaction_type !== "transfer" ? "pos" : ""}`} aria-hidden>
                  {t.transaction_type === "transfer" ? <Repeat size={15} /> : D(t.signed_amount).gt(0) ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                </span>
                <div className="grow"><div className="truncate" style={{ fontWeight: 600, fontSize: 13 }}>{t.merchant_name ?? t.description}</div><div className="meta">{formatDate(t.transaction_date)}</div></div>
                <Money value={t.signed_amount} fmt={fmt} sign={t.transaction_type !== "transfer"} className={D(t.signed_amount).gt(0) && t.transaction_type !== "transfer" ? "pos" : ""} />
              </Link>
            ))}
          </div>
        )}
      </section>
      {data.insights.length > 0 && (
        <section className="card card-tight">
          <div className="card-head"><h2 className="card-title">Insights</h2></div>
          <div className="stack">
            {data.insights.map((i) => <div key={i.id} className="insight"><Lightbulb size={16} className={i.tone === "positive" ? "pos" : i.tone === "negative" ? "neg" : "warn"} aria-hidden style={{ flex: "none" }} /><span>{i.text}</span></div>)}
          </div>
        </section>
      )}
      <section className="card card-tight">
        <div className="card-head"><h2 className="card-title">Quick actions</h2></div>
        <div className="grid g2" style={{ gap: 8 }}>
          <Link className="btn btn-sm" href="/accounts?new=1"><Plus size={14} /> Account</Link>
          <Link className="btn btn-sm" href="/recurring?new=1"><CalendarClock size={14} /> Schedule</Link>
          <Link className="btn btn-sm" href="/documents"><Upload size={14} /> Document</Link>
          <Link className="btn btn-sm" href="/reports"><ArrowUpRight size={14} /> Reports</Link>
        </div>
      </section>
    </aside>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await pageContext();
  const [lookups, panel, theme] = await userQuery(async (db) => [
    await loadLookups(db),
    await contextPanelData(db, ctx.today),
    ((await db.query("select theme from user_preferences")).rows[0]?.theme as string | undefined) ?? "light",
  ] as const);
  const safeTheme = ["light", "dark", "system"].includes(theme) ? theme : "light";
  return (
    <PrefsProvider value={{ ...ctx.fmt, today: ctx.today }}>
      {/* Applies the saved theme before paint; "system" follows the OS setting. */}
      <script dangerouslySetInnerHTML={{ __html: `(function(t){var d=t==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):t;document.documentElement.dataset.theme=d;})(${JSON.stringify(safeTheme)})` }} />
      <a href="#main" className="sr-only">Skip to content</a>
      <div className="shell">
        <aside className="sidebar">
          <Link href="/" className="brand"><span className="brand-mark">N</span><span>Nexus Finance<small>Your Money. Your Life. Your Control.</small></span></Link>
          <SidebarNav />
          <div className="sidebar-foot">Signed in as<br /><strong style={{ color: "#fff" }}>{ctx.profile.full_name || ctx.session.email}</strong></div>
        </aside>
        <div className="main-area">
          <TopBar lookups={lookups} unread={panel.unread} periodLabel={ctx.fy.label} name={ctx.profile.full_name || ctx.session.email} />
          <div className="content-grid">
            <main id="main" className="page">{children}</main>
            <ContextPanel data={panel} fmt={ctx.fmt} />
          </div>
        </div>
      </div>
      <BottomNav />
    </PrefsProvider>
  );
}
