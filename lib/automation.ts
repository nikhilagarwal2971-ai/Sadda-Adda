import { withAdmin, withUser, type Db } from "./db";
import { D, money } from "./finance/decimal";
import { addDays, previousPeriod, resolvePeriod } from "./finance/periods";
import { formatMoney } from "./format";
import { notify, sendEmail, sendPush } from "./notify";
import { activeBudgetFor, metricsFromLines, periodLines } from "./services/analytics";
import { getProfile, listAccounts, netWorthSummary } from "./services/core";
import { materialiseRule, rollBudgetForward } from "./services/planning";
import { upcomingPayments } from "./services/upcoming";
import { expiringDocuments } from "./services/dashboard";
import { generateStatement } from "./services/wealth";

/**
 * Automation engine. Every job is idempotent:
 *  - a job run is keyed (job_runs.run_key unique) — a key that already succeeded is skipped;
 *  - financial postings use idempotency keys (recurring: rec:<rule>:<date>);
 *  - notifications use dedupe keys.
 * Failures are recorded in job_runs (error, attempts) and retried on the next invocation,
 * up to MAX_ATTEMPTS, with exponential back-off inside a single invocation for transient errors.
 */
export const JOBS = [
  "recurring", "reminders", "card_statements", "budget_alerts", "monthly_summary", "budget_reset", "net_worth_snapshot", "document_expiry",
] as const;
export type JobName = (typeof JOBS)[number];
const MAX_ATTEMPTS = 5;

export interface JobResult { job: JobName; userId: string; status: "succeeded" | "skipped" | "failed"; result?: unknown; error?: string }

function runKey(job: JobName, userId: string, today: string) {
  const day = ["monthly_summary", "budget_reset"].includes(job) ? today.slice(0, 7) : today;
  return `${job}:${userId}:${day}`;
}

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      const code = (e as { code?: string }).code;
      // retry only transient errors: serialization failure, deadlock, connection issues
      if (!["40001", "40P01", "57P01", "08006", "08003"].includes(code ?? "")) break;
      await new Promise((r) => setTimeout(r, 100 * 2 ** i));
    }
  }
  throw last;
}

async function jobBody(job: JobName, db: Db, userId: string, today: string): Promise<unknown> {
  const profile = await getProfile(db);
  const fmt = (v: string) => formatMoney(v, profile.base_currency, profile.locale);
  switch (job) {
    case "recurring": {
      const rules = (await db.query("select id from recurring_rules where is_active and next_run_date <= $1", [today])).rows;
      const totals = { rules: rules.length, created: 0, posted: 0, failed: 0 };
      for (const r of rules) {
        const x = await materialiseRule(db, r.id, today);
        totals.created += x.created; totals.posted += x.posted; totals.failed += x.failed;
      }
      if (totals.posted) await notify(db, { type: "recurring_posted", title: "Recurring payments posted", message: `${totals.posted} scheduled transaction(s) were posted automatically.`, dedupeKey: `recurring_posted:${today}`, link: "/recurring" });
      return totals;
    }
    case "reminders": {
      const prefs = (await db.query("select notification_preferences from user_preferences")).rows[0]?.notification_preferences ?? {};
      const days = Number(prefs.reminder_days ?? 3);
      const due = (await upcomingPayments(db, today, Math.max(days, 10))).filter((u) => u.days <= days || (u.kind === "insurance" && u.days <= 10));
      let created = 0;
      for (const u of due) {
        const type = u.kind === "credit_card_bill" ? "credit_card_due" : u.kind === "emi" ? "emi_due" : u.kind === "insurance" ? "insurance_renewal" : "payment_due";
        const when = u.days < 0 ? `was due on ${u.due_date}` : u.days === 0 ? "is due today" : `is due in ${u.days} day${u.days === 1 ? "" : "s"} (${u.due_date})`;
        const msg = `${u.name} of ${fmt(u.amount)} ${when}.`;
        if (await notify(db, { type, title: u.status === "overdue" ? "Payment overdue" : "Upcoming payment", message: msg, dedupeKey: `due:${u.key}:${u.due_date}:${u.status === "overdue" ? "overdue" : "upcoming"}`, link: "/recurring" })) {
          created++;
          if (prefs.email && profile.email) await sendEmail(profile.email, `Nexus Finance: ${u.name}`, msg);
          if (prefs.push) await sendPush(userId, "Upcoming payment", msg);
        }
      }
      return { created, considered: due.length };
    }
    case "card_statements": {
      const cards = (await db.query("select id, statement_day from credit_cards")).rows;
      let generated = 0;
      for (const c of cards) {
        await generateStatement(db, c.id, today);
        generated++;
      }
      return { generated };
    }
    case "budget_alerts": {
      const b = await activeBudgetFor(db, today);
      if (!b) return { alerts: 0 };
      let alerts = 0;
      for (const c of b.categories.filter((x) => x.status !== "on_track")) {
        const level = c.status === "exceeded" ? "exceeded" : "threshold";
        const msg = c.status === "exceeded" ? `${c.name} is over budget: ${fmt(c.actual)} spent of ${fmt(c.allocated)}.` : `${c.name} has reached ${D(c.percent).toFixed(0)}% of its ${fmt(c.allocated)} budget.`;
        if (await notify(db, { type: "budget_alert", title: "Budget alert", message: msg, dedupeKey: `budget:${b.id}:${c.category_id}:${level}`, link: "/budgets" })) alerts++;
      }
      return { alerts };
    }
    case "monthly_summary": {
      const last = resolvePeriod("last_month", today);
      const prev = previousPeriod(last);
      const m = metricsFromLines(await periodLines(db, last.start, last.end));
      const p = metricsFromLines(await periodLines(db, prev.start, prev.end));
      const msg = `${last.start.slice(0, 7)}: income ${fmt(m.income)}, expenses ${fmt(m.expenses)}, saved ${fmt(m.savings)}` +
        (m.savingsRate ? ` (${D(m.savingsRate).toFixed(1)}% savings rate${p.savingsRate ? `, ${D(m.savingsRate).minus(D(p.savingsRate)).gte(0) ? "up" : "down"} from ${D(p.savingsRate).toFixed(1)}%` : ""}).` : ".");
      await notify(db, { type: "monthly_summary", title: "Your monthly summary", message: msg, dedupeKey: `summary:${last.start.slice(0, 7)}`, link: "/reports" });
      return m;
    }
    case "budget_reset": {
      const ended = (await db.query("select id from budgets where status = 'active' and period_type in ('monthly','annual') and end_date < $1", [today])).rows;
      const created: string[] = [];
      for (const b of ended) { const id = await rollBudgetForward(db, b.id); if (id) created.push(id); }
      return { rolled: created.length };
    }
    case "net_worth_snapshot": {
      const nw = await netWorthSummary(db);
      const accounts = await listAccounts(db, { includeInactive: true });
      // snapshot tables are read-only to clients; write them with the service connection
      await withAdmin(async (adm) => {
        await adm.query(
          `insert into net_worth_snapshots(user_id, snapshot_date, total_assets, total_liabilities, net_worth, breakdown) values ($1,$2,$3,$4,$5,$6)
           on conflict (user_id, snapshot_date) do update set total_assets = excluded.total_assets, total_liabilities = excluded.total_liabilities, net_worth = excluded.net_worth, breakdown = excluded.breakdown`,
          [userId, today, nw.totalAssets, nw.totalLiabilities, nw.netWorth, JSON.stringify({ assets: nw.assetComposition, liabilities: nw.liabilityComposition })]);
        for (const a of accounts) {
          await adm.query(`insert into account_balances(user_id, account_id, balance_date, calculated_balance) values ($1,$2,$3,$4)
            on conflict (account_id, balance_date) do update set calculated_balance = excluded.calculated_balance`, [userId, a.account_id, today, a.balance]);
        }
      });
      return { netWorth: nw.netWorth };
    }
    case "document_expiry": {
      let created = 0;
      for (const d of await expiringDocuments(db, today, 30)) {
        if (await notify(db, { type: "document_expiry", title: "Document expiring", message: `${d.document_name} expires on ${d.expiry_date} (${d.days} days).`, dedupeKey: `docexp:${d.id}:${d.days <= 7 ? "7" : "30"}`, link: "/documents" })) created++;
      }
      return { created };
    }
  }
}

/** Runs one job for one user with run-level idempotency, failure logging and retry bookkeeping. */
export async function runJob(job: JobName, userId: string, today: string, opts: { force?: boolean } = {}): Promise<JobResult> {
  const key = runKey(job, userId, today);
  const claim = await withAdmin(async (db) => {
    const existing = (await db.query("select status, attempts from job_runs where run_key = $1 for update", [key])).rows[0];
    if (existing?.status === "succeeded" && !opts.force) return "skip";
    if (existing && existing.attempts >= MAX_ATTEMPTS && !opts.force) return "skip";
    if (existing) await db.query("update job_runs set status = 'running', attempts = attempts + 1, error = null, started_at = now() where run_key = $1", [key]);
    else await db.query("insert into job_runs(job_name, run_key, user_id) values ($1,$2,$3)", [job, key, userId]);
    return "run";
  });
  if (claim === "skip") return { job, userId, status: "skipped" };
  try {
    const result = await withRetry(() => withUser(userId, (db) => jobBody(job, db, userId, today)));
    await withAdmin((db) => db.query("update job_runs set status = 'succeeded', result = $2, finished_at = now() where run_key = $1", [key, JSON.stringify(result ?? null)]));
    return { job, userId, status: "succeeded", result };
  } catch (e) {
    const msg = (e as Error).message?.slice(0, 1000) ?? String(e);
    await withAdmin((db) => db.query("update job_runs set status = 'failed', error = $2, finished_at = now() where run_key = $1", [key, msg]));
    console.error(`[automation] ${job} for ${userId} failed:`, msg);
    return { job, userId, status: "failed", error: msg };
  }
}

/** Runs all (or selected) jobs for all users (or one). Today defaults to the profile timezone date. */
export async function runAutomation(opts: { jobs?: JobName[]; userId?: string; today?: string; force?: boolean } = {}): Promise<JobResult[]> {
  const users = await withAdmin(async (db) =>
    (await db.query("select id, timezone from profiles where ($1::uuid is null or id = $1)", [opts.userId ?? null])).rows as { id: string; timezone: string }[]);
  const out: JobResult[] = [];
  for (const u of users) {
    const today = opts.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: u.timezone || "UTC" }).format(new Date());
    for (const job of opts.jobs ?? JOBS) out.push(await runJob(job, u.id, today, { force: opts.force }));
  }
  return out;
}

export { addDays, money };
