import { createCategoryAction, logoutAction, runAutomationAction, updatePreferencesAction, updateProfileAction } from "@/app/actions";
import { ActionButton, ActionForm } from "@/components/ui/client";
import { Card, PageHeader, StatusBadge } from "@/components/ui";
import { authProvider } from "@/lib/auth";
import { JOBS } from "@/lib/automation";
import { emailConfigured, pushConfigured } from "@/lib/notify";
import { userQuery } from "@/lib/page";
import { listCategories } from "@/lib/services/core";

export const metadata = { title: "Settings" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default async function SettingsPage() {
  const { prefs, categories, runs, ctx } = await userQuery(async (db, ctx) => ({
    prefs: (await db.query("select theme, notification_preferences from user_preferences")).rows[0] ?? { theme: "light", notification_preferences: {} },
    categories: await listCategories(db),
    runs: (await db.query("select job_name, status, attempts, error, started_at, finished_at from job_runs order by started_at desc limit 20")).rows,
    ctx,
  }));
  const p = ctx.profile;
  const np = prefs.notification_preferences ?? {};
  const roots = categories.filter((c) => !c.parent_id && ["income", "expense"].includes(c.category_type));

  return (
    <>
      <PageHeader title="Settings" sub="Profile, regional formats, notifications, categories and automation." actions={<form action={logoutAction}><button className="btn">Sign out</button></form>} />
      <div className="grid g2">
        <Card title="Profile & region">
          <ActionForm action={updateProfileAction} submitLabel="Save profile" fields={[
            { name: "full_name", label: "Full name", type: "text", required: true, defaultValue: p.full_name, full: true },
            { name: "phone", label: "Phone", type: "text", defaultValue: p.phone ?? "" },
            { name: "base_currency", label: "Base currency", type: "text", required: true, defaultValue: p.base_currency, hint: "ISO code, e.g. INR" },
            { name: "locale", label: "Number format locale", type: "text", required: true, defaultValue: p.locale, hint: "en-IN shows ₹12,45,670.00" },
            { name: "timezone", label: "Timezone", type: "text", required: true, defaultValue: p.timezone },
            { name: "financial_year_start_month", label: "Financial year starts", type: "select", defaultValue: String(p.financial_year_start_month), options: MONTHS.map((m, i) => ({ value: String(i + 1), label: m })) },
          ]} />
          <p className="meta">Signed in as {p.email} · authentication via {authProvider() === "supabase" ? "Supabase Auth" : "local provider"}.</p>
        </Card>
        <Card title="Notifications & appearance">
          <ActionForm action={updatePreferencesAction} submitLabel="Save preferences" fields={[
            { name: "theme", label: "Theme", type: "select", defaultValue: prefs.theme, options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }] },
            { name: "reminder_days", label: "Remind me this many days before due dates", type: "number", min: "0", max: "30", defaultValue: String(np.reminder_days ?? 3) },
            { name: "in_app", label: "In-app notifications", type: "checkbox", defaultValue: np.in_app !== false, full: true },
            { name: "email", label: `Email notifications${emailConfigured() ? "" : " (email provider not configured — RESEND_API_KEY)"}`, type: "checkbox", defaultValue: !!np.email, full: true },
            { name: "push", label: `Push notifications${pushConfigured() ? "" : " (push gateway not configured — PUSH_WEBHOOK_URL)"}`, type: "checkbox", defaultValue: !!np.push, full: true },
          ]} />
        </Card>
      </div>
      <Card title="Categories">
        <div className="grid g2">
          <div className="stack">
            {(["expense", "income"] as const).map((t) => (
              <div key={t}><div className="micro" style={{ marginBottom: 6 }}>{t}</div>
                <div className="row wrap" style={{ gap: 6 }}>
                  {categories.filter((c) => c.category_type === t).map((c) => <span key={c.id} className="badge"><span className="dot" style={{ background: c.colour ?? "#A3ACBD" }} />{c.parent_name ? `${c.parent_name} › ` : ""}{c.name}</span>)}
                </div>
              </div>
            ))}
          </div>
          <ActionForm action={createCategoryAction} submitLabel="Add category" fields={[
            { name: "name", label: "Name", type: "text", required: true },
            { name: "category_type", label: "Type", type: "select", required: true, options: [{ value: "expense", label: "Expense" }, { value: "income", label: "Income" }] },
            { name: "parent_id", label: "Parent (optional)", type: "select", options: roots.map((c) => ({ value: c.id, label: `${c.name} (${c.category_type})` })), placeholder: "Top level" },
            { name: "colour", label: "Colour", type: "text", placeholder: "#5267E8" },
          ]} />
        </div>
      </Card>
      <Card title="Automation" action={<ActionButton action={runAutomationAction} payload={{}} label="Run all jobs now" className="btn btn-primary btn-sm" />}>
        <p className="meta" style={{ marginTop: -6 }}>Scheduled jobs run daily via <code>/api/cron</code> (or <code>npm run automation:run</code>). Every job is idempotent: re-running never duplicates transactions or notifications.</p>
        <div className="row wrap" style={{ gap: 6, marginBottom: 16 }}>
          {JOBS.map((j) => <ActionButton key={j} action={runAutomationAction} payload={{ job: j }} label={j.replaceAll("_", " ")} />)}
        </div>
        {runs.length === 0 ? <p className="meta">No job runs yet.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Job</th><th>Started</th><th>Attempts</th><th>Status</th><th>Error</th></tr></thead>
            <tbody>{runs.map((r, i) => <tr key={i}><td>{r.job_name.replaceAll("_", " ")}</td><td className="num">{new Date(r.started_at).toLocaleString("en-IN")}</td><td>{r.attempts}</td><td><StatusBadge status={r.status} /></td><td className="meta truncate" style={{ maxWidth: 260 }}>{r.error ?? "—"}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
