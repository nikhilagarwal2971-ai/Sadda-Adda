import { D, type MoneyInput } from "./finance/decimal";

/** ₹12,45,670.00 — Intl handles Indian lakh/crore grouping for en-IN. Uses decimal string → no float drift for display. */
export function formatMoney(v: MoneyInput, currency = "INR", locale = "en-IN", opts: { compact?: boolean; sign?: boolean; dp?: number } = {}): string {
  const d = D(v);
  const dp = opts.dp ?? 2;
  if (opts.compact) {
    const n = d.toNumber();
    return new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);
  }
  const fixed = d.toDecimalPlaces(dp).toFixed(dp);
  // Intl accepts numeric strings (ES2023) — keeps exact decimal digits
  const fmt = new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: dp, maximumFractionDigits: dp, signDisplay: opts.sign ? "exceptZero" : "auto" });
  return fmt.format(fixed as unknown as number);
}

export function formatPercent(v: MoneyInput | null, dp = 1, sign = false): string {
  if (v === null || v === undefined) return "—";
  const d = D(v).toDecimalPlaces(dp);
  return `${sign && d.gt(0) ? "+" : ""}${d.toFixed(dp)}%`;
}

export function formatDate(iso: string | null | undefined, locale = "en-IN"): string {
  if (!iso) return "—";
  const d = new Date(String(iso).slice(0, 10) + "T00:00:00Z");
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
}

export function formatNumber(v: MoneyInput, dp = 2, locale = "en-IN"): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: dp }).format(D(v).toDecimalPlaces(dp).toFixed(dp) as unknown as number);
}
