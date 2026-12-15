"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

const OPTIONS = [
  ["this_month", "This month"], ["last_month", "Last month"], ["this_quarter", "This quarter"],
  ["this_fy", "This financial year"], ["last_fy", "Last financial year"], ["custom", "Custom"],
] as const;

export function PeriodSelector({ value, start, end }: { value: string; start: string; end: string }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [custom, setCustom] = useState({ start, end });
  const push = (k: string, extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(params.toString());
    p.set("period", k);
    p.delete("start"); p.delete("end");
    Object.entries(extra).forEach(([a, b]) => p.set(a, b));
    router.push(`${path}?${p.toString()}`);
  };
  return (
    <div className="row wrap">
      <label className="sr-only" htmlFor="period">Period</label>
      <select id="period" className="input" style={{ width: "auto", height: 36 }} value={value} onChange={(e) => (e.target.value === "custom" ? push("custom", custom) : push(e.target.value))}>
        {OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {value === "custom" && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); push("custom", custom); }}>
          <input aria-label="Start date" type="date" className="input" style={{ height: 36, width: 150 }} value={custom.start} onChange={(e) => setCustom({ ...custom, start: e.target.value })} required />
          <input aria-label="End date" type="date" className="input" style={{ height: 36, width: 150 }} value={custom.end} min={custom.start} onChange={(e) => setCustom({ ...custom, end: e.target.value })} required />
          <button className="btn btn-sm" type="submit">Apply</button>
        </form>
      )}
    </div>
  );
}
