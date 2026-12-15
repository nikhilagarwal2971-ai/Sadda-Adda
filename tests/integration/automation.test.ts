import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { catId, createUser, setupDb } from "./helpers";
import { closePool, withAdmin, withUser } from "../../lib/db";
import { createAccount } from "../../lib/services/accounts";
import { createRecurringRule, RecurringInput, createBudget, BudgetInput } from "../../lib/services/planning";
import { postTransaction } from "../../lib/services/transactions";
import { runAutomation, runJob } from "../../lib/automation";
import { upcomingPayments } from "../../lib/services/upcoming";
import { buildReport, REPORTS } from "../../lib/services/reports";
import { toCSV, toPDF, toXLSX } from "../../lib/export";
import { dashboardData } from "../../lib/services/dashboard";

let user: string;
let bank: string;
beforeAll(async () => {
  await setupDb();
  user = await createUser("Ravi");
  await withUser(user, async (db) => {
    bank = await createAccount(db, { account_name: "ICICI", account_type: "savings", currency: "INR", opening_balance: "50000", opening_date: "2026-01-01" });
    await createRecurringRule(db, RecurringInput.parse({ rule_name: "Rent", transaction_type: "expense", payment_kind: "rent", amount: "20000", category_id: await catId(db, "housing"), account_id: bank, frequency: "monthly", start_date: "2026-10-01", auto_post: true }));
    await createRecurringRule(db, RecurringInput.parse({ rule_name: "Health insurance", transaction_type: "expense", payment_kind: "insurance", amount: "18000", category_id: await catId(db, "insurance"), account_id: bank, frequency: "yearly", start_date: "2026-12-20", auto_post: false }));
    await createBudget(db, BudgetInput.parse({ budget_name: "December", period_type: "monthly", start_date: "2026-12-01", end_date: "2026-12-31", total_budget: "30000",
      allocations: [{ category_id: await catId(db, "groceries"), allocated_amount: "1000", alert_threshold: 80 }] }));
    await postTransaction(db, { transaction_type: "expense", transaction_date: "2026-12-02", amount: "1200", description: "Big shop", account_id: bank, category_id: await catId(db, "groceries"), status: "posted" });
  });
});
afterAll(async () => { await closePool(); });

describe("automation engine", () => {
  it("posts due recurring payments exactly once, however often it runs", async () => {
    await runAutomation({ userId: user, today: "2026-12-15", jobs: ["recurring"] });
    await runAutomation({ userId: user, today: "2026-12-15", jobs: ["recurring"], force: true });
    await runAutomation({ userId: user, today: "2026-12-16", jobs: ["recurring"] });
    await withUser(user, async (db) => {
      const n = (await db.query("select count(*)::int as n from transactions where source = 'recurring'")).rows[0].n;
      expect(n).toBe(3); // Oct, Nov, Dec rent
      const bal = (await db.query("select balance from v_account_balances where account_id = $1", [bank])).rows[0].balance;
      expect(bal).toBe("-11200.0000"); // 50000 - 3*20000 - 1200
    });
  });

  it("skips a run key that already succeeded and records job runs", async () => {
    const r = await runJob("recurring", user, "2026-12-15");
    expect(r.status).toBe("skipped");
    const runs = await withAdmin((db) => db.query("select status from job_runs where user_id = $1", [user]));
    expect(runs.rows.every((x) => x.status === "succeeded")).toBe(true);
  });

  it("creates reminders, budget alerts and snapshots without duplicates", async () => {
    await runAutomation({ userId: user, today: "2026-12-15", jobs: ["reminders", "budget_alerts", "net_worth_snapshot", "monthly_summary"] });
    await runAutomation({ userId: user, today: "2026-12-15", jobs: ["reminders", "budget_alerts"], force: true });
    await withUser(user, async (db) => {
      const n = (await db.query("select notification_type, count(*)::int as n from notifications group by 1 order by 1")).rows;
      const map = Object.fromEntries(n.map((x) => [x.notification_type, x.n]));
      expect(map.budget_alert).toBe(1);
      expect(map.insurance_renewal).toBe(1);
      expect(map.monthly_summary).toBe(1);
      expect((await db.query("select net_worth from net_worth_snapshots")).rows[0].net_worth).toBe("-11200.0000");
    });
  });

  it("logs failures instead of crashing", async () => {
    await withAdmin((db) => db.query("insert into job_runs(job_name, run_key, user_id, status, attempts) values ('reminders', $1, $2, 'failed', 5)", [`reminders:${user}:2026-12-31`, user]));
    const r = await runJob("reminders", user, "2026-12-31");
    expect(r.status).toBe("skipped"); // exhausted retries
  });

  it("lists upcoming payments with due status", async () => {
    await withUser(user, async (db) => {
      const up = await upcomingPayments(db, "2026-12-15", 30);
      expect(up.map((u) => u.name)).toEqual(["Health insurance", "Rent"]);
      expect(up[0]).toMatchObject({ due_date: "2026-12-20", days: 5, status: "scheduled" });
    });
  });
});

describe("dashboard & reports", () => {
  it("dashboard figures come from the ledger", async () => {
    await withUser(user, async (db) => {
      const d = await dashboardData(db, "2026-12-15", "this_month");
      expect(d.metrics.expenses.current).toBe("21200.0000");
      expect(d.metrics.expenses.previous).toBe("20000.0000");
      expect(d.metrics.income.current).toBe("0.0000");
      expect(d.netWorth.netWorth).toBe("-11200.0000");
      expect(d.categories[0]).toMatchObject({ name: "Housing", amount: "20000.0000" });
      expect(d.insights.some((i) => i.text.includes("Groceries is over budget"))).toBe(true);
    });
  });

  it("every report builds and exports to CSV, XLSX and PDF", async () => {
    await withUser(user, async (db) => {
      for (const meta of REPORTS) {
        const r = await buildReport(db, meta.id, { from: "2026-04-01", to: "2026-12-31", today: "2026-12-15", account: meta.needs === "account" ? bank : undefined });
        expect(r.columns.length).toBeGreaterThan(0);
        expect(toCSV(r).split("\r\n").length).toBeGreaterThanOrEqual(1);
        const x = await toXLSX(r);
        expect(x.subarray(0, 2).toString()).toBe("PK");
        const p = await toPDF(r);
        expect(p.subarray(0, 4).toString()).toBe("%PDF");
      }
      const ie = await buildReport(db, "income-expense", { from: "2026-12-01", to: "2026-12-31", today: "2026-12-15" });
      expect(ie.totals!.amount).toBe("-21200.0000");
    });
  });
});
