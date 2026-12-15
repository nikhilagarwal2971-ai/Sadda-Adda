import { describe, expect, it } from "vitest";
import {
  amortisationSchedule, calculateAccountBalance, calculateBudgetUtilisation, calculateCashFlow, calculateCategoryBreakdown,
  calculateCreditUtilisation, calculateEMI, calculateLoanOutstanding, calculateMonthlyExpenses, calculateMonthlyIncome,
  calculateNetWorth, calculatePortfolioReturn, calculateSavings, calculateSavingsRate, calculateXIRR, percentChange,
  requiredMonthlyContribution, monthlyInterest,
} from "@/lib/finance/calculations";
import { D } from "@/lib/finance/decimal";

describe("balances", () => {
  it("asset accounts are debit-normal", () => {
    expect(calculateAccountBalance([{ debit: "1000", credit: 0 }, { debit: 0, credit: "250.25" }], false).toFixed(2)).toBe("749.75");
  });
  it("liability accounts are credit-normal", () => {
    expect(calculateAccountBalance([{ debit: "100", credit: 0 }, { debit: 0, credit: "250.25" }], true).toFixed(2)).toBe("150.25");
  });
  it("uses exact decimal arithmetic (0.1 + 0.2)", () => {
    expect(calculateAccountBalance([{ debit: "0.1", credit: 0 }, { debit: "0.2", credit: 0 }], false).toString()).toBe("0.3");
  });
});

describe("income, expenses, savings", () => {
  const lines = [
    { category_type: "income", debit: 0, credit: "100000" },
    { category_type: "expense", debit: "30000", credit: 0 },
    { category_type: "expense", debit: 0, credit: "500" }, // refund
    { category_type: null, debit: "70000", credit: 0 }, // account side ignored
  ];
  it("income", () => expect(calculateMonthlyIncome(lines).toString()).toBe("100000"));
  it("expenses net of refunds", () => expect(calculateMonthlyExpenses(lines).toString()).toBe("29500"));
  it("savings", () => expect(calculateSavings("100000", "29500").toString()).toBe("70500"));
  it("savings rate", () => expect(calculateSavingsRate("100000", "29500")!.toString()).toBe("70.5"));
  it("savings rate undefined without income", () => expect(calculateSavingsRate(0, 100)).toBeNull());
  it("percent change", () => {
    expect(percentChange(112, 100)!.toString()).toBe("12");
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(-50, -100)!.toString()).toBe("50");
  });
});

describe("net worth", () => {
  it("assets minus liabilities, investments at market, no duplicate linked items", () => {
    const r = calculateNetWorth({
      accounts: [
        { balance: "50000", isLiability: false },
        { balance: "20000", isLiability: true },
        { balance: "100000", isLiability: false, marketValue: "120000", costBasis: "90000" }, // 10k uninvested cash
      ],
      manualAssets: [{ current_value: "500000" }, { current_value: "999", linked_account_id: "x" }],
      manualLiabilities: [{ outstanding_amount: "10000" }, { outstanding_amount: "999", linked_loan_id: "y" }],
    });
    expect(r.totalAssets.toString()).toBe("680000");
    expect(r.totalLiabilities.toString()).toBe("30000");
    expect(r.netWorth.toString()).toBe("650000");
  });
});

describe("budget & credit utilisation", () => {
  it("statuses", () => {
    expect(calculateBudgetUtilisation(1000, 500, 80).status).toBe("on_track");
    expect(calculateBudgetUtilisation(1000, 800, 80).status).toBe("warning");
    const x = calculateBudgetUtilisation(1000, 1200, 80);
    expect(x.status).toBe("exceeded");
    expect(x.remaining.toString()).toBe("-200");
    expect(x.percent.toString()).toBe("120");
    expect(calculateBudgetUtilisation(0, 0).percent.toString()).toBe("0");
  });
  it("credit utilisation", () => {
    const c = calculateCreditUtilisation(25000, 100000);
    expect(c.percent.toString()).toBe("25");
    expect(c.available.toString()).toBe("75000");
    expect(calculateCreditUtilisation(-500, 1000).outstanding.toString()).toBe("0");
  });
});

describe("loans", () => {
  it("EMI matches the standard formula (₹10L @ 8.5% for 240m)", () => {
    expect(calculateEMI(1000000, 8.5, 240).toFixed(2)).toBe("8678.23");
  });
  it("zero-interest EMI", () => expect(calculateEMI(120000, 0, 12).toString()).toBe("10000"));
  it("rejects invalid tenure", () => expect(() => calculateEMI(1, 1, 0)).toThrow());
  it("schedule amortises fully and principal + interest = payments", () => {
    const s = amortisationSchedule(500000, 10, 60);
    expect(s).toHaveLength(60);
    expect(s[59].closing.toString()).toBe("0");
    const princ = s.reduce((a, r) => a.plus(r.principal), D(0));
    expect(princ.toString()).toBe("500000");
    for (const r of s) expect(r.emi.minus(r.principal).minus(r.interest).isZero()).toBe(true);
    expect(s[0].interest.toString()).toBe("4166.67");
  });
  it("outstanding after n instalments", () => {
    expect(calculateLoanOutstanding(500000, 10, 60, 0).toString()).toBe("500000");
    expect(calculateLoanOutstanding(500000, 10, 60, 60).toString()).toBe("0");
    expect(calculateLoanOutstanding(500000, 10, 60, 12).lt(500000)).toBe(true);
  });
  it("monthly interest", () => expect(monthlyInterest(100000, 12).toString()).toBe("1000"));
});

describe("XIRR", () => {
  it("one year 10% return", () => {
    const r = calculateXIRR([{ date: "2025-01-01", amount: -1000 }, { date: "2026-01-01", amount: 1100 }])!;
    expect(r.toNumber()).toBeCloseTo(0.1, 6);
  });
  it("matches spreadsheet XIRR for an irregular schedule", () => {
    const r = calculateXIRR([
      { date: "2008-01-01", amount: -10000 }, { date: "2008-03-01", amount: 2750 }, { date: "2008-10-30", amount: 4250 },
      { date: "2009-02-15", amount: 3250 }, { date: "2009-04-01", amount: 2750 },
    ])!;
    expect(r.toNumber()).toBeCloseTo(0.373362535, 6);
  });
  it("negative returns", () => {
    const r = calculateXIRR([{ date: "2025-01-01", amount: -1000 }, { date: "2026-01-01", amount: 800 }])!;
    expect(r.toNumber()).toBeCloseTo(-0.2, 6);
  });
  it("undefined without both signs", () => {
    expect(calculateXIRR([{ date: "2025-01-01", amount: -1 }, { date: "2025-02-01", amount: -1 }])).toBeNull();
    expect(calculateXIRR([{ date: "2025-01-01", amount: -1 }])).toBeNull();
  });
});

describe("portfolio return", () => {
  it("unrealised + realised", () => {
    const r = calculatePortfolioReturn(100000, 125000, 5000);
    expect(r.unrealised.toString()).toBe("25000");
    expect(r.totalGain.toString()).toBe("30000");
    expect(r.absoluteReturnPct!.toString()).toBe("30");
    expect(calculatePortfolioReturn(0, 0).absoluteReturnPct).toBeNull();
  });
});

describe("cash flow & category breakdown", () => {
  it("monthly buckets incl. empty months", () => {
    const b = calculateCashFlow([
      { entry_date: "2026-01-05", category_type: "income", debit: 0, credit: 1000 },
      { entry_date: "2026-01-09", category_type: "expense", debit: 400, credit: 0 },
      { entry_date: "2026-03-01", category_type: "expense", debit: 100, credit: 0 },
    ], "month", ["2026-01", "2026-02", "2026-03"]);
    expect(b.map((x) => [x.key, x.net.toString()])).toEqual([["2026-01", "600"], ["2026-02", "0"], ["2026-03", "-100"]]);
  });
  it("weekly buckets start on Monday", () => {
    const b = calculateCashFlow([{ entry_date: "2026-12-13", category_type: "expense", debit: 1, credit: 0 }], "week");
    expect(b[0].key).toBe("2026-12-07");
  });
  it("breakdown rolls up and computes shares", () => {
    const r = calculateCategoryBreakdown([
      { root_category_id: "food", debit: 300, credit: 0 },
      { root_category_id: "food", debit: 0, credit: 100 },
      { root_category_id: "home", debit: 600, credit: 0 },
      { root_category_id: "refunded", debit: 0, credit: 50 },
    ]);
    expect(r.map((x) => [x.categoryId, x.amount.toString(), x.percent.toFixed(2)])).toEqual([["home", "600", "75.00"], ["food", "200", "25.00"]]);
  });
});

describe("goals", () => {
  it("without returns", () => expect(requiredMonthlyContribution(120000, 0, 12, 0).toString()).toBe("10000"));
  it("with returns needs less", () => expect(requiredMonthlyContribution(120000, 0, 12, 12).lt(10000)).toBe(true));
  it("already achieved", () => expect(requiredMonthlyContribution(100, 200, 12, 5).toString()).toBe("0"));
});
