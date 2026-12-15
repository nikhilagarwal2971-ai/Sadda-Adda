import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { balance, catId, createUser, setupDb } from "./helpers";
import { closePool, withAdmin, withUser } from "../../lib/db";
import { createAccount, reconcileAccount } from "../../lib/services/accounts";
import { postTransaction, voidTransaction } from "../../lib/services/transactions";
import { netWorthSummary } from "../../lib/services/core";
import { periodLines, metricsFromLines } from "../../lib/services/analytics";
import { createLoan, repayLoan, createInvestmentAccount, createHolding, recordTrade, recordValuation, portfolio, createCreditCard, generateStatement } from "../../lib/services/wealth";
import { D } from "../../lib/finance/decimal";

let user: string;
let bank: string;
let card: string;
const Y = "2026-11";

beforeAll(async () => {
  await setupDb();
  user = await createUser("Asha");
  await withUser(user, async (db) => {
    bank = await createAccount(db, { account_name: "HDFC Savings", account_type: "savings", currency: "INR", opening_balance: "100000", opening_date: "2026-01-01" });
    card = await createAccount(db, { account_name: "Card", account_type: "credit_card", currency: "INR", opening_balance: "0", opening_date: "2026-01-01" });
  });
});
afterAll(async () => { await closePool(); });

async function totalsAll(db: import("pg").PoolClient) {
  return (await db.query("select sum(debit) as d, sum(credit) as c from journal_lines")).rows[0];
}
async function netWorth(db: import("pg").PoolClient) { return (await netWorthSummary(db)).netWorth; }

describe("double-entry invariants", () => {
  it("opening balance posts a balanced entry and sets net worth", async () => {
    await withUser(user, async (db) => {
      expect(await balance(db, bank)).toBe("100000.0000");
      const t = await totalsAll(db);
      expect(D(t.d).eq(D(t.c))).toBe(true);
      expect(await netWorth(db)).toBe("100000.0000");
    });
  });

  it("debits always equal credits, per entry", async () => {
    await withUser(user, async (db) => {
      await postTransaction(db, { transaction_type: "income", transaction_date: `${Y}-01`, amount: "85000", description: "Salary", account_id: bank, category_id: await catId(db, "salary"), status: "posted" });
      const bad = await db.query("select journal_entry_id from journal_lines group by journal_entry_id having sum(debit) <> sum(credit)");
      expect(bad.rowCount).toBe(0);
    });
  });

  it("rejects an unbalanced journal entry at commit, even for privileged writers", async () => {
    await expect(withAdmin(async (db) => {
      const je = (await db.query("insert into journal_entries(user_id, entry_date) values ($1, current_date) returning id", [user])).rows[0].id;
      await db.query("insert into journal_lines(user_id, journal_entry_id, account_id, debit) values ($1,$2,$3,100)", [user, je, bank]);
    })).rejects.toThrow(/not balanced/);
  });

  it("clients cannot write journal lines directly", async () => {
    await expect(withUser(user, (db) => db.query("insert into journal_lines(user_id, journal_entry_id, account_id, debit) select user_id, id, null, 1 from journal_entries limit 1"))).rejects.toThrow(/permission denied/);
    await expect(withUser(user, (db) => db.query("update journal_lines set debit = debit + 1"))).rejects.toThrow(/permission denied/);
  });
});

describe("accounting treatments", () => {
  it("transfers do not change net worth, income or expenses", async () => {
    await withUser(user, async (db) => {
      const cash = await createAccount(db, { account_name: "Wallet cash", account_type: "cash", currency: "INR", opening_balance: "0", opening_date: "2026-01-01" });
      const nwBefore = await netWorth(db);
      const before = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      await postTransaction(db, { transaction_type: "transfer", transaction_date: `${Y}-03`, amount: "5000", description: "ATM", account_id: bank, counter_account_id: cash, status: "posted" });
      expect(await netWorth(db)).toBe(nwBefore);
      expect(metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`))).toEqual(before);
      expect(await balance(db, cash)).toBe("5000.0000");
    });
  });

  it("credit-card purchases are expensed once; paying the bill is not an expense", async () => {
    await withUser(user, async (db) => {
      await postTransaction(db, { transaction_type: "expense", transaction_date: `${Y}-05`, amount: "3200", description: "Groceries", account_id: card, category_id: await catId(db, "groceries"), status: "posted" });
      const afterPurchase = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      expect(await balance(db, card)).toBe("3200.0000");
      const nw = await netWorth(db);
      await postTransaction(db, { transaction_type: "transfer", transaction_date: `${Y}-20`, amount: "3200", description: "Card bill", account_id: bank, counter_account_id: card, status: "posted" });
      const afterPayment = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      expect(afterPayment.expenses).toBe(afterPurchase.expenses);
      expect(await balance(db, card)).toBe("0.0000");
      expect(await netWorth(db)).toBe(nw);
    });
  });

  it("refunds offset expenses rather than counting as income", async () => {
    await withUser(user, async (db) => {
      const before = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      await postTransaction(db, { transaction_type: "refund", transaction_date: `${Y}-21`, amount: "200", description: "Returned item", account_id: bank, category_id: await catId(db, "groceries"), status: "posted" });
      const after = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      expect(after.income).toBe(before.income);
      expect(D(after.expenses).toString()).toBe(D(before.expenses).minus(200).toString());
    });
  });

  it("splits post one category line each and must add up", async () => {
    await withUser(user, async (db) => {
      const tx = await postTransaction(db, {
        transaction_type: "expense", transaction_date: `${Y}-06`, amount: "1000", description: "Supermarket", account_id: bank, status: "posted",
        splits: [{ category_id: await catId(db, "groceries"), amount: "600" }, { category_id: await catId(db, "personal_care"), amount: "250" }, { category_id: await catId(db, "household_supplies"), amount: "150" }],
      });
      const lines = await db.query("select count(*)::int as n from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id where je.transaction_id = $1", [tx]);
      expect(lines.rows[0].n).toBe(4);
    });
    await expect(withUser(user, async (db) => postTransaction(db, {
      transaction_type: "expense", transaction_date: `${Y}-06`, amount: "1000", description: "Bad split", account_id: bank, status: "posted",
      splits: [{ category_id: await catId(db, "groceries"), amount: "600" }],
    }))).rejects.toThrow(/must add up/);
  });

  it("voiding posts an exact reversal and restores balances", async () => {
    await withUser(user, async (db) => {
      const before = await balance(db, bank);
      const tx = await postTransaction(db, { transaction_type: "expense", transaction_date: `${Y}-07`, amount: "999.99", description: "Mistake", account_id: bank, category_id: await catId(db, "shopping"), status: "posted" });
      expect(await balance(db, bank)).not.toBe(before);
      await voidTransaction(db, tx, "duplicate");
      expect(await balance(db, bank)).toBe(before);
      const s = await db.query("select status from transactions where id = $1", [tx]);
      expect(s.rows[0].status).toBe("void");
    });
  });

  it("idempotency keys prevent duplicate postings", async () => {
    await withUser(user, async (db) => {
      const input = { transaction_type: "expense" as const, transaction_date: `${Y}-08`, amount: "50", description: "Coffee", account_id: bank, category_id: await catId(db, "dining"), status: "posted" as const, idempotency_key: "coffee-1" };
      const a = await postTransaction(db, input);
      const b = await postTransaction(db, input);
      expect(a).toBe(b);
    });
  });

  it("loan principal reduces the liability; only interest is an expense", async () => {
    await withUser(user, async (db) => {
      const loanId = await createLoan(db, { loan_name: "Car loan", lender: "SBI", loan_type: "vehicle", principal_amount: "500000", outstanding_principal: "500000", interest_rate: 12, tenure_months: 60, emi_day: 5, start_date: "2026-01-01" });
      const loanAcc = (await db.query("select account_id from loans where id = $1", [loanId])).rows[0].account_id;
      const nw0 = D(await netWorth(db));
      const exp0 = D(metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`)).expenses);
      await repayLoan(db, { loan_id: loanId, from_account_id: bank, payment_date: `${Y}-10`, total: "11122.22", charges: "0" });
      // interest = 500000 * 1% = 5000 ; principal = 6122.22
      expect(await balance(db, loanAcc)).toBe("493877.7800");
      const exp1 = D(metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`)).expenses);
      expect(exp1.minus(exp0).toString()).toBe("5000");
      expect(nw0.minus(D(await netWorth(db))).toString()).toBe("5000");
      const rep = (await db.query("select principal_component, interest_component from loan_repayments where loan_id = $1", [loanId])).rows[0];
      expect(rep).toEqual({ principal_component: "6122.2200", interest_component: "5000.0000" });
    });
  });

  it("investment purchases are transfers (not consumption); sales realise gains as income", async () => {
    await withUser(user, async (db) => {
      const ia = await createInvestmentAccount(db, { account_name: "Zerodha", account_type: "demat", opening_date: "2026-01-01" });
      const h = await createHolding(db, { investment_account_id: ia, asset_name: "NIFTYBEES", asset_class: "etf" });
      const m0 = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      const nw0 = D(await netWorth(db));
      await recordTrade(db, { holding_id: h, transaction_type: "buy", transaction_date: `${Y}-11`, quantity: "100", price: "250", fees: "0", cash_account_id: bank });
      expect(metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`))).toEqual(m0);
      expect(D(await netWorth(db)).eq(nw0)).toBe(true);
      // market up 10%: unrealised gain shows in net worth but not in income
      await recordValuation(db, h, `${Y}-15`, "275");
      expect(D(await netWorth(db)).minus(nw0).toString()).toBe("2500");
      expect(metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`)).income).toBe(m0.income);
      // sell half at 280: gain = 50*(280-250) = 1500 realised income
      await recordTrade(db, { holding_id: h, transaction_type: "sell", transaction_date: `${Y}-16`, quantity: "50", price: "280", fees: "0", cash_account_id: bank });
      const m2 = metricsFromLines(await periodLines(db, `${Y}-01`, `${Y}-30`));
      expect(D(m2.income).minus(D(m0.income)).toString()).toBe("1500");
      const p = await portfolio(db, `${Y}-30`);
      expect(p.summary.realised).toBe("1500.0000");
      expect(p.summary.costBasis).toBe("12500.0000");
      expect(p.summary.marketValue).toBe("13750.0000");
    });
  });

  it("account balances reconcile to the ledger and to statements", async () => {
    await withUser(user, async (db) => {
      const bal = await balance(db, bank);
      const ledger = (await db.query("select sum(debit) - sum(credit) as b from journal_lines where account_id = $1", [bank])).rows[0].b;
      expect(D(bal).eq(D(ledger))).toBe(true);
      const ok = await reconcileAccount(db, bank, "2026-12-31", bal);
      expect(ok.reconciled).toBe(true);
      const bad = await reconcileAccount(db, bank, "2026-12-31", D(bal).plus(1).toString());
      expect(bad.difference).toBe("1.0000");
    });
  });

  it("net worth equals equity: opening balances + income − expenses (+ unrealised gains)", async () => {
    await withUser(user, async (db) => {
      const r = (await db.query(
        `select coalesce(sum(case when category_type = 'equity' then credit - debit end),0) as eq,
                coalesce(sum(case when category_type = 'income' then credit - debit end),0) as inc,
                coalesce(sum(case when category_type = 'expense' then debit - credit end),0) as exp from v_ledger_lines`)).rows[0];
      const ledgerEquity = D(r.eq).plus(D(r.inc)).minus(D(r.exp));
      const p = await portfolio(db, "2026-12-31");
      const unrealised = D(p.summary.unrealised);
      expect(D(await netWorth(db)).eq(ledgerEquity.plus(unrealised))).toBe(true);
    });
  });

  it("credit card statement is generated from the ledger", async () => {
    await withUser(user, async (db) => {
      const ccId = await createCreditCard(db, { card_name: "Regalia", issuer: "HDFC", credit_limit: "200000", statement_day: 15, due_day: 5, annual_fee: "0", current_outstanding: "0", opening_date: "2026-01-01" });
      const acc = (await db.query("select account_id from credit_cards where id = $1", [ccId])).rows[0].account_id;
      await postTransaction(db, { transaction_type: "expense", transaction_date: "2026-11-20", amount: "4000", description: "Fuel", account_id: acc, category_id: await catId(db, "transportation"), status: "posted" });
      const s = await generateStatement(db, ccId, "2026-12-16", "4000");
      expect(s).toMatchObject({ statement_end: "2026-12-15", due_date: "2027-01-05", statement_amount: "4000.0000", status: "reconciled" });
      await postTransaction(db, { transaction_type: "transfer", transaction_date: "2026-12-20", amount: "4000", description: "Pay card", account_id: bank, counter_account_id: acc, status: "posted" });
      const s2 = await generateStatement(db, ccId, "2026-12-21");
      expect(s2.status).toBe("paid");
    });
  });
});

describe("security", () => {
  it("row-level security isolates users", async () => {
    const other = await createUser("Mallory");
    await withUser(other, async (db) => {
      expect((await db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(0);
      expect((await db.query("select count(*)::int as n from transactions")).rows[0].n).toBe(0);
      expect((await db.query("select count(*)::int as n from journal_lines")).rows[0].n).toBe(0);
    });
    // cannot post into someone else's account
    await expect(withUser(other, async (db) => postTransaction(db, {
      transaction_type: "expense", transaction_date: "2026-12-01", amount: "1", description: "x", account_id: bank, category_id: await catId(db, "other"), status: "posted",
    }))).rejects.toThrow(/Account not found/);
    // cannot reference another user's account via composite FK
    await expect(withUser(other, (db) => db.query("insert into credit_cards(account_id, card_name, issuer, credit_limit, statement_day, due_day) values ($1,'x','y',1,1,1)", [card]))).rejects.toThrow();
  });

  it("audit log is append-only", async () => {
    await withUser(user, async (db) => {
      expect((await db.query("select count(*)::int as n from audit_logs")).rows[0].n).toBeGreaterThan(0);
    });
    await expect(withUser(user, (db) => db.query("delete from audit_logs"))).rejects.toThrow(/permission denied/);
    await expect(withAdmin((db) => db.query("update audit_logs set action = 'INSERT'"))).rejects.toThrow(/append-only/);
  });
});
