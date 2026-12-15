/** Date-period helpers. All dates are ISO yyyy-mm-dd strings in the profile's calendar. */
export type PeriodKey = "this_month" | "last_month" | "this_quarter" | "this_fy" | "last_fy" | "custom";
export interface Period { key: PeriodKey; start: string; end: string; label: string }

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const endOfMonth = (y: number, m: number) => iso(y, m + 1, 0);

export function todayISO(now = new Date()): string {
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}

export function financialYear(date: string, fyStartMonth = 4) {
  const [y, m] = date.split("-").map(Number);
  const startYear = m >= fyStartMonth ? y : y - 1;
  return { start: iso(startYear, fyStartMonth - 1, 1), end: iso(startYear + 1, fyStartMonth - 1, 0), label: fyStartMonth === 1 ? `${startYear}` : `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}` };
}

export function resolvePeriod(key: PeriodKey, today: string, fyStartMonth = 4, custom?: { start?: string; end?: string }): Period {
  const [y, m1] = today.split("-").map(Number);
  const m = m1 - 1;
  switch (key) {
    case "last_month":
      return { key, start: iso(y, m - 1, 1), end: endOfMonth(y, m - 1), label: "Last month" };
    case "this_quarter": {
      const q = Math.floor(m / 3) * 3;
      return { key, start: iso(y, q, 1), end: endOfMonth(y, q + 2), label: "This quarter" };
    }
    case "this_fy": {
      const fy = financialYear(today, fyStartMonth);
      return { key, start: fy.start, end: fy.end, label: fy.label };
    }
    case "last_fy": {
      const cur = financialYear(today, fyStartMonth);
      const fy = financialYear(addDays(cur.start, -1), fyStartMonth);
      return { key, start: fy.start, end: fy.end, label: fy.label };
    }
    case "custom": {
      const start = custom?.start && /^\d{4}-\d{2}-\d{2}$/.test(custom.start) ? custom.start : iso(y, m, 1);
      const end = custom?.end && /^\d{4}-\d{2}-\d{2}$/.test(custom.end) && custom.end >= start ? custom.end : today;
      return { key, start, end, label: `${start} – ${end}` };
    }
    default:
      return { key: "this_month", start: iso(y, m, 1), end: endOfMonth(y, m), label: "This month" };
  }
}

/** The equally long period immediately preceding `p` (month-aligned when p is a whole month). */
export function previousPeriod(p: { start: string; end: string }): { start: string; end: string } {
  const s = new Date(p.start + "T00:00:00Z");
  const e = new Date(p.end + "T00:00:00Z");
  const wholeMonths = s.getUTCDate() === 1 && new Date(e.getTime() + 86400000).getUTCDate() === 1;
  if (wholeMonths) {
    const months = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + e.getUTCMonth() - s.getUTCMonth() + 1;
    return { start: iso(s.getUTCFullYear(), s.getUTCMonth() - months, 1), end: iso(s.getUTCFullYear(), s.getUTCMonth(), 0) };
  }
  const days = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  return { start: addDays(p.start, -days), end: addDays(p.start, -1) };
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function addMonthsClamped(date: string, n: number, day?: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return iso(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day ?? d, last));
}

export function monthsBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(to + "T00:00:00Z").getTime() - new Date(from + "T00:00:00Z").getTime()) / 86400000);
}

/** Next occurrence after `date` for a recurrence rule. */
export function nextOccurrence(date: string, frequency: "daily" | "weekly" | "monthly" | "quarterly" | "yearly", interval = 1, anchorDay?: number): string {
  switch (frequency) {
    case "daily": return addDays(date, interval);
    case "weekly": return addDays(date, 7 * interval);
    case "monthly": return addMonthsClamped(date, interval, anchorDay);
    case "quarterly": return addMonthsClamped(date, 3 * interval, anchorDay);
    case "yearly": return addMonthsClamped(date, 12 * interval, anchorDay);
  }
}

export function monthKeys(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
