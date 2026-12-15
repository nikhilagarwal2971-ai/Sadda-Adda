"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { authenticate, endSession, register, requireUser, startSession } from "@/lib/auth";
import { runAutomation, JOBS, type JobName } from "@/lib/automation";
import { dbErrorMessage, withUser } from "@/lib/db";
import { ALLOWED_MIME, MAX_BYTES, safeFileName, storage } from "@/lib/storage";
import { AccountInput, createAccount, reconcileAccount, updateAccount } from "@/lib/services/accounts";
import {
  Allocations, BudgetInput, GoalInput, RecurringInput, addGoalContribution, createBudget, createGoal, createRecurringRule, postOccurrence, postRuleNow,
  reviseBudget, rollBudgetForward, skipOccurrence,
} from "@/lib/services/planning";
import { TransactionInput, postTransaction, updateTransactionDetails, voidTransaction } from "@/lib/services/transactions";
import {
  AssetInput, CardInput, HoldingInput, InvestmentAccountInput, LiabilityInput, LoanInput, RepaymentInput, TradeInput,
  createAsset, createCreditCard, createHolding, createInvestmentAccount, createLiability, createLoan, generateStatement, recordTrade,
  recordValuation, repayLoan, revalueAsset,
} from "@/lib/services/wealth";
import { formToObject, runAction, zodErrors } from "./run";
import type { ActionState } from "./types";

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const money = z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/, "Enter a valid amount");

// ---------------------------------------------------------------- auth
const LoginSchema = z.object({ email: z.string().email("Enter a valid email"), password: z.string().min(1, "Enter your password") });
export async function loginAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const p = LoginSchema.safeParse(formToObject(fd));
  if (!p.success) return { ok: false, errors: zodErrors(p.error) };
  try { await startSession(await authenticate(p.data.email, p.data.password)); } catch (e) { return { ok: false, message: (e as Error).message }; }
  redirect("/");
}
const RegisterSchema = z.object({
  full_name: z.string().trim().min(2, "Enter your name").max(80), email: z.string().email("Enter a valid email"),
  password: z.string().min(10, "Use at least 10 characters").regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a number"),
});
export async function registerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const p = RegisterSchema.safeParse(formToObject(fd));
  if (!p.success) return { ok: false, errors: zodErrors(p.error) };
  try { await startSession(await register(p.data.full_name, p.data.email, p.data.password)); } catch (e) { return { ok: false, message: (e as Error).message }; }
  redirect("/");
}
export async function logoutAction() { await endSession(); redirect("/login"); }

// ---------------------------------------------------------------- transactions
export async function postTransactionAction(_: ActionState, fd: FormData) {
  return runAction(TransactionInput, fd, (db, d) => postTransaction(db, d), "Transaction posted");
}
const VoidSchema = z.object({ id: uuid, reason: z.string().max(200).optional() });
export async function voidTransactionAction(_: ActionState, fd: FormData) {
  return runAction(VoidSchema, fd, (db, d) => voidTransaction(db, d.id, d.reason), "Transaction voided — a reversing entry was posted");
}
const DetailsSchema = z.object({ id: uuid, description: z.string().trim().min(1).max(300), notes: z.string().max(2000).optional(), beneficiary: z.string().max(80).optional(), status: z.enum(["posted", "cleared", "reconciled"]).optional() });
export async function updateTransactionAction(_: ActionState, fd: FormData) {
  return runAction(DetailsSchema, fd, (db, d) => updateTransactionDetails(db, d.id, d), "Transaction updated");
}

// ---------------------------------------------------------------- accounts
export async function createAccountAction(_: ActionState, fd: FormData) {
  return runAction(AccountInput, fd, (db, d) => createAccount(db, d), "Account created");
}
const AccountUpdate = z.object({ id: uuid, account_name: z.string().trim().min(1).max(120).optional(), institution_name: z.string().max(120).optional(), is_active: z.boolean().optional() });
export async function updateAccountAction(_: ActionState, fd: FormData) {
  return runAction(AccountUpdate, fd, (db, d) => updateAccount(db, d.id, d), "Account updated");
}
const ReconcileSchema = z.object({ id: uuid, statement_date: isoDate, statement_balance: z.string().regex(/^-?\d{1,15}(\.\d{1,4})?$/, "Enter a valid balance") });
export async function reconcileAccountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const p = ReconcileSchema.safeParse(formToObject(fd));
  if (!p.success) return { ok: false, errors: zodErrors(p.error) };
  try {
    const r = await withUser(session.sub, (db) => reconcileAccount(db, p.data.id, p.data.statement_date, p.data.statement_balance));
    return r.reconciled ? { ok: true, message: "Reconciled — ledger matches the statement" } : { ok: false, message: `Difference of ${r.difference} between statement (${r.statementBalance}) and ledger (${r.ledgerBalance}). Review unposted or duplicate items.` };
  } catch (e) { return { ok: false, message: dbErrorMessage(e) }; }
}

// ---------------------------------------------------------------- budgets
export async function createBudgetAction(_: ActionState, fd: FormData) {
  return runAction(BudgetInput, fd, (db, d) => createBudget(db, d), "Budget created");
}
const ReviseSchema = z.object({ id: uuid, total_budget: money, note: z.string().max(200).optional(), allocations: Allocations });
export async function reviseBudgetAction(_: ActionState, fd: FormData) {
  return runAction(ReviseSchema, fd, (db, d) => reviseBudget(db, d.id, d, d.note), "Budget revised");
}
export async function rollBudgetAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid }), fd, async (db, d) => { await rollBudgetForward(db, d.id); }, "Next period's budget created");
}

// ---------------------------------------------------------------- recurring
export async function createRecurringAction(_: ActionState, fd: FormData) {
  return runAction(RecurringInput, fd, (db, d) => createRecurringRule(db, d), "Recurring payment scheduled");
}
export async function postOccurrenceAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid }), fd, async (db, d) => { await postOccurrence(db, d.id); }, "Payment posted");
}
export async function skipOccurrenceAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid }), fd, (db, d) => skipOccurrence(db, d.id), "Occurrence skipped");
}
export async function postRuleNowAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid }), fd, async (db, d) => { await postRuleNow(db, d.id); }, "Payment posted and schedule advanced");
}
export async function toggleRuleAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid, active: z.boolean() }), fd, async (db, d) => { await db.query("update recurring_rules set is_active = $2 where id = $1", [d.id, d.active]); }, "Schedule updated");
}

// ---------------------------------------------------------------- cards & loans
export async function createCardAction(_: ActionState, fd: FormData) {
  return runAction(CardInput, fd, (db, d) => createCreditCard(db, d), "Credit card added");
}
const StatementSchema = z.object({ id: uuid, as_of: isoDate, issuer_amount: money.optional().or(z.literal("")) });
export async function generateStatementAction(_: ActionState, fd: FormData) {
  return runAction(StatementSchema, fd, async (db, d) => { await generateStatement(db, d.id, d.as_of, d.issuer_amount || undefined); }, "Statement generated from the ledger");
}
export async function createLoanAction(_: ActionState, fd: FormData) {
  return runAction(LoanInput, fd, (db, d) => createLoan(db, d), "Loan added");
}
export async function repayLoanAction(_: ActionState, fd: FormData) {
  return runAction(RepaymentInput, fd, (db, d) => repayLoan(db, d), "Repayment posted");
}

// ---------------------------------------------------------------- investments & net worth
export async function createInvestmentAccountAction(_: ActionState, fd: FormData) {
  return runAction(InvestmentAccountInput, fd, (db, d) => createInvestmentAccount(db, d), "Investment account added");
}
export async function createHoldingAction(_: ActionState, fd: FormData) {
  return runAction(HoldingInput, fd, (db, d) => createHolding(db, d), "Holding added");
}
export async function tradeAction(_: ActionState, fd: FormData) {
  return runAction(TradeInput, fd, (db, d) => recordTrade(db, d), "Trade recorded");
}
const ValuationSchema = z.object({ holding_id: uuid, valuation_date: isoDate, price: z.string().regex(/^\d{1,12}(\.\d{1,8})?$/, "Enter a valid price") });
export async function valuationAction(_: ActionState, fd: FormData) {
  return runAction(ValuationSchema, fd, (db, d) => recordValuation(db, d.holding_id, d.valuation_date, d.price), "Valuation updated");
}
export async function createAssetAction(_: ActionState, fd: FormData) {
  return runAction(AssetInput, fd, (db, d) => createAsset(db, d), "Asset added");
}
export async function revalueAssetAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid, current_value: money, valuation_date: isoDate }), fd, (db, d) => revalueAsset(db, d.id, d.current_value, d.valuation_date), "Valuation recorded");
}
export async function createLiabilityAction(_: ActionState, fd: FormData) {
  return runAction(LiabilityInput, fd, (db, d) => createLiability(db, d), "Liability added");
}
export async function deleteManualAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid, kind: z.enum(["asset", "liability"]) }), fd,
    async (db, d) => { await db.query(d.kind === "asset" ? "delete from assets where id = $1" : "delete from liabilities where id = $1", [d.id]); }, "Removed");
}

// ---------------------------------------------------------------- goals
export async function createGoalAction(_: ActionState, fd: FormData) {
  return runAction(GoalInput, fd, (db, d) => createGoal(db, d), "Goal created");
}
const ContributionSchema = z.object({ goal_id: uuid, amount: z.string().regex(/^-?\d{1,15}(\.\d{1,4})?$/, "Enter a valid amount").refine((v) => Number(v) !== 0, "Amount cannot be zero"), contribution_date: isoDate, note: z.string().max(200).optional() });
export async function contributeGoalAction(_: ActionState, fd: FormData) {
  return runAction(ContributionSchema, fd, (db, d) => addGoalContribution(db, d.goal_id, d.amount, d.contribution_date, d.note), "Contribution recorded");
}

// ---------------------------------------------------------------- documents
const DocSchema = z.object({
  document_name: z.string().trim().min(1, "Name is required").max(200),
  document_type: z.enum(["receipt", "invoice", "statement", "insurance", "tax", "identity", "property", "warranty", "loan", "investment", "other"]),
  issue_date: isoDate.optional().or(z.literal("")), expiry_date: isoDate.optional().or(z.literal("")),
  linked_transaction_id: uuid.optional().or(z.literal("")),
});
export async function uploadDocumentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const file = fd.get("file");
  const p = DocSchema.safeParse(formToObject(fd));
  if (!p.success) return { ok: false, errors: zodErrors(p.error) };
  if (!(file instanceof File) || file.size === 0) return { ok: false, errors: { file: "Choose a file to upload" } };
  if (file.size > MAX_BYTES) return { ok: false, errors: { file: "Files must be 10 MB or smaller" } };
  if (!ALLOWED_MIME.includes(file.type)) return { ok: false, errors: { file: "Upload a PDF, image, CSV or Excel file" } };
  const path = `${session.sub}/${crypto.randomUUID()}-${safeFileName(file.name)}`;
  const store = await storage();
  try {
    await store.put(path, Buffer.from(await file.arrayBuffer()), file.type);
    await withUser(session.sub, (db) => db.query(
      `insert into documents(document_name, document_type, storage_path, mime_type, size_bytes, linked_transaction_id, issue_date, expiry_date) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [p.data.document_name, p.data.document_type, path, file.type, file.size, p.data.linked_transaction_id || null, p.data.issue_date || null, p.data.expiry_date || null]));
    return { ok: true, message: "Document uploaded" };
  } catch (e) {
    await store.remove(path).catch(() => undefined);
    return { ok: false, message: dbErrorMessage(e) };
  }
}
export async function deleteDocumentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { ok: false, message: "Invalid document" };
  try {
    const path = await withUser(session.sub, async (db) => (await db.query("delete from documents where id = $1 returning storage_path", [id.data])).rows[0]?.storage_path);
    if (path) await (await storage()).remove(path);
    return { ok: true, message: "Document deleted" };
  } catch (e) { return { ok: false, message: dbErrorMessage(e) }; }
}

// ---------------------------------------------------------------- settings & notifications
const ProfileSchema = z.object({
  full_name: z.string().trim().min(1).max(80), phone: z.string().max(20).optional(),
  base_currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter ISO code"), locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/, "e.g. en-IN"),
  timezone: z.string().min(3).max(60).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown timezone"),
  financial_year_start_month: z.coerce.number().int().min(1).max(12),
});
export async function updateProfileAction(_: ActionState, fd: FormData) {
  return runAction(ProfileSchema, fd, async (db, d) => {
    await db.query("update profiles set full_name=$1, phone=$2, base_currency=$3, locale=$4, timezone=$5, financial_year_start_month=$6 where id = auth.uid()",
      [d.full_name, d.phone || null, d.base_currency, d.locale, d.timezone, d.financial_year_start_month]);
  }, "Profile saved");
}
const PrefSchema = z.object({ theme: z.enum(["light", "dark", "system"]), in_app: z.boolean(), email: z.boolean(), push: z.boolean(), reminder_days: z.coerce.number().int().min(0).max(30) });
export async function updatePreferencesAction(_: ActionState, fd: FormData) {
  return runAction(PrefSchema, fd, async (db, d) => {
    await db.query("update user_preferences set theme = $1, notification_preferences = $2 where user_id = auth.uid()",
      [d.theme, JSON.stringify({ in_app: d.in_app, email: d.email, push: d.push, reminder_days: d.reminder_days })]);
  }, "Preferences saved");
}
const CategorySchema = z.object({ name: z.string().trim().min(1).max(80), category_type: z.enum(["income", "expense"]), parent_id: uuid.optional().or(z.literal("")), colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().or(z.literal("")) });
export async function createCategoryAction(_: ActionState, fd: FormData) {
  return runAction(CategorySchema, fd, async (db, d) => {
    await db.query("insert into categories(name, category_type, parent_id, colour) values ($1,$2,$3,$4)", [d.name, d.category_type, d.parent_id || null, d.colour || null]);
  }, "Category added");
}
export async function markNotificationsReadAction(_: ActionState, fd: FormData) {
  return runAction(z.object({ id: uuid.optional() }), fd, async (db, d) => {
    await db.query("update notifications set read_at = now(), status = 'read' where read_at is null and ($1::uuid is null or id = $1)", [d.id ?? null]);
  }, "Marked as read");
}
export async function runAutomationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireUser();
  const job = fd.get("job");
  const jobs = typeof job === "string" && (JOBS as readonly string[]).includes(job) ? [job as JobName] : undefined;
  const res = await runAutomation({ userId: session.sub, jobs, force: true });
  const failed = res.filter((r) => r.status === "failed");
  return failed.length ? { ok: false, message: `${failed.length} job(s) failed: ${failed.map((f) => `${f.job} — ${f.error}`).join("; ")}` } : { ok: true, message: `Automation ran ${res.length} job(s) successfully` };
}
