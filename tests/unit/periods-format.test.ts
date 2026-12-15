import { describe, expect, it } from "vitest";
import { financialYear, nextOccurrence, previousPeriod, resolvePeriod, monthKeys, monthsBetween } from "@/lib/finance/periods";
import { formatMoney, formatPercent } from "@/lib/format";

describe("periods", () => {
  it("Indian financial year (April start)", () => {
    expect(financialYear("2026-12-15")).toMatchObject({ start: "2026-04-01", end: "2027-03-31", label: "FY 2026-27" });
    expect(financialYear("2026-02-10")).toMatchObject({ start: "2025-04-01", end: "2026-03-31" });
  });
  it("resolves presets", () => {
    expect(resolvePeriod("this_month", "2026-12-15")).toMatchObject({ start: "2026-12-01", end: "2026-12-31" });
    expect(resolvePeriod("last_month", "2026-01-15")).toMatchObject({ start: "2025-12-01", end: "2025-12-31" });
    expect(resolvePeriod("this_quarter", "2026-11-15")).toMatchObject({ start: "2026-10-01", end: "2026-12-31" });
    expect(resolvePeriod("last_fy", "2026-12-15")).toMatchObject({ start: "2025-04-01", end: "2026-03-31" });
    expect(resolvePeriod("custom", "2026-12-15", 4, { start: "2026-06-01", end: "2026-06-10" })).toMatchObject({ start: "2026-06-01", end: "2026-06-10" });
  });
  it("previous period", () => {
    expect(previousPeriod({ start: "2026-03-01", end: "2026-03-31" })).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(previousPeriod({ start: "2026-04-01", end: "2027-03-31" })).toEqual({ start: "2025-04-01", end: "2026-03-31" });
    expect(previousPeriod({ start: "2026-06-11", end: "2026-06-20" })).toEqual({ start: "2026-06-01", end: "2026-06-10" });
  });
  it("recurrence clamps month ends", () => {
    expect(nextOccurrence("2026-01-31", "monthly", 1, 31)).toBe("2026-02-28");
    expect(nextOccurrence("2026-02-28", "monthly", 1, 31)).toBe("2026-03-31");
    expect(nextOccurrence("2026-01-01", "weekly", 2)).toBe("2026-01-15");
    expect(nextOccurrence("2026-01-15", "quarterly")).toBe("2026-04-15");
  });
  it("month keys / months between", () => {
    expect(monthKeys("2026-11-01", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthsBetween("2026-01-15", "2027-01-14")).toBe(11);
  });
});

describe("formatting", () => {
  it("Indian grouping", () => {
    expect(formatMoney("1245670", "INR", "en-IN")).toBe("₹12,45,670.00");
    expect(formatMoney("-2500.5", "INR", "en-IN")).toBe("-₹2,500.50");
    expect(formatMoney("1234567.891", "USD", "en-US")).toBe("$1,234,567.89");
  });
  it("percent", () => {
    expect(formatPercent("12.345", 1, true)).toBe("+12.3%");
    expect(formatPercent(null)).toBe("—");
  });
});
