/**
 * Optional demo data for local evaluation. Creates a SAMPLE user whose figures are illustrative
 * only (the profile name says "Demo"). Every amount is posted through the real ledger functions,
 * so balances and reports are internally consistent. Never run against production.
 *
 *   SEED_EMAIL=demo@nexus.local SEED_PASSWORD=... npm run db:seed
 */
import { randomBytes, scryptSync } from "node:crypto";
import { closePool, withAdmin, withUser, type Db } from "../lib/db";
import { addDays, addMonthsClamped, todayISO } from "../lib/finance/periods";
import { createAccount } from "../lib/services/accounts";
import { createBudget, createGoal, createRecurringRule } from "../lib/services/planning";
import { postTransaction } from "../lib/services/transactions";

const email = (process.env.SEED_EMAIL ?? "demo@nexus.local").toLowerCase();
const password = process.env.SEED_PASSWORD ?? randomBytes(9).toString("base64url");

function hash(pw: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(pw, salt, 64).toString("hex")}`;
}

async function cat(db: Db, key: string) {
  return (await db.query("select id from categories where system_key = $1 or lower(name) = $1 limit 1", [key])).rows[0].id as string;
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed in production");
  const userId = await withAdmin(async (db) => {
    const ex = await db.query("select id from auth.users where lower(email) = $1", [email]);
    if (ex.rowCount) return null;
    return (await db.query("insert into auth.users(email, encrypted_password, raw_user_meta_data) values ($1,$2,$3) returning id",
      [email, hash(password), JSON.stringify({ full_name: "Demo User" })])).rows[0].id as string;
  });
  if (!userId) { console.log(`${email} already exists — nothing seeded.`); return; }

  const today = todayISO();
  const start = addMonthsClamped(today.slice(0, 8) + "01", -3);
  await withUser(userId, async (db) => {
    const bank = await createAccount(db, { account_name: "Savings (sample)", institution_name: "Sample Bank", account_type: "savings", currency: "INR", opening_balance: "250000", opening_date: start });
    const card = await createAccount(db, { account_name: "Credit card (sample)", institution_name: "Sample Bank", account_type: "credit_card", currency: "INR", opening_balance: "0", opening_date: start });
    const cash = await createAccount(db, { account_name: "Cash wallet", account_type: "cash", currency: "INR", opening_balance: "5000", opening_date: start });
    const ids: string[] = [];
    for (const k of ["salary", "housing", "groceries", "dining", "utilities", "transportation"]) ids.push(await cat(db, k));
    const [salary, housing, groceries, dining, utilities, transport] = ids;

    for (let m = 0; m <= 3; m++) {
      const d = (day: number) => addDays(addMonthsClamped(start, m), day - 1);
      const post = async (k: string, v: Parameters<typeof postTransaction>[1]) => {
        if (v.transaction_date > today) return; // never post future-dated sample entries
        await postTransaction(db, { ...v, idempotency_key: `seed:${k}:${m}` });
      };
      await post("sal", { transaction_type: "income", transaction_date: d(1), amount: "120000", description: "Salary", account_id: bank, category_id: salary, merchant_name: "Employer", payment_method: "net_banking", status: "posted" });
      await post("rent", { transaction_type: "expense", transaction_date: d(3), amount: "32000", description: "Rent", account_id: bank, category_id: housing, payment_method: "net_banking", status: "posted" });
      await post("groc", { transaction_type: "expense", transaction_date: d(8), amount: "9450.50", description: "Monthly groceries", account_id: card, category_id: groceries, merchant_name: "Local Supermarket", payment_method: "credit_card", status: "posted" });
      await post("dine", { transaction_type: "expense", transaction_date: d(14), amount: "2380", description: "Dinner", account_id: card, category_id: dining, payment_method: "credit_card", status: "posted" });
      await post("elec", { transaction_type: "expense", transaction_date: d(10), amount: "3125", description: "Electricity bill", account_id: bank, category_id: utilities, payment_method: "upi", status: "posted" });
      await post("auto", { transaction_type: "expense", transaction_date: d(18), amount: "640", description: "Auto rides", account_id: cash, category_id: transport, payment_method: "cash", status: "posted" });
      await post("ccpay", { transaction_type: "transfer", transaction_date: d(20), amount: "11830.50", description: "Card bill payment", account_id: bank, counter_account_id: card, payment_method: "net_banking", status: "posted" });
    }
    const monthStart = today.slice(0, 8) + "01";
    await createBudget(db, { budget_name: "Household", period_type: "monthly", start_date: monthStart, end_date: addDays(addMonthsClamped(monthStart, 1), -1), total_budget: "60000", rollover_enabled: false,
      allocations: [{ category_id: housing, allocated_amount: "32000", alert_threshold: 90 }, { category_id: groceries, allocated_amount: "12000", alert_threshold: 80 }, { category_id: dining, allocated_amount: "4000", alert_threshold: 80 }] });
    await createRecurringRule(db, { rule_name: "Rent", transaction_type: "expense", payment_kind: "rent", amount: "32000", category_id: housing, account_id: bank, frequency: "monthly", interval_value: 1, start_date: addMonthsClamped(addDays(monthStart, 2), 1), auto_post: false });
    await createGoal(db, { goal_name: "Emergency fund", goal_type: "emergency_fund", target_amount: "600000", target_date: addMonthsClamped(today, 18), expected_return: 6, priority: "high", linked_account_id: bank });
  });
  console.log(`Seeded sample user ${email}${process.env.SEED_PASSWORD ? "" : ` with generated password: ${password}`}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(closePool);
