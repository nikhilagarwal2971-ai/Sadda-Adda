import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

export type MoneyInput = Decimal.Value | null | undefined;
export { Decimal };

/** Parse any money-ish input into a Decimal (null/undefined/'' → 0). */
export function D(v: MoneyInput): Decimal {
  if (v === null || v === undefined || v === "") return new Decimal(0);
  return new Decimal(v);
}

export function sum(values: MoneyInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(D(v)), new Decimal(0));
}

/** Serialise for transport/storage: fixed 4dp string. */
export function money(v: MoneyInput, dp = 4): string {
  return D(v).toDecimalPlaces(dp, Decimal.ROUND_HALF_EVEN).toFixed(dp);
}

/** Only for charts. Never use the result for further arithmetic. */
export function toChartNumber(v: MoneyInput): number {
  return D(v).toDecimalPlaces(2).toNumber();
}
