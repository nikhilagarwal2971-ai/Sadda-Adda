"use client";

import { useActionState, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { createBudgetAction, reviseBudgetAction } from "@/app/actions";
import { Drawer, useActionToast, useMoney, usePrefs } from "@/components/ui/client";
import { D } from "@/lib/finance/decimal";

interface Cat { id: string; name: string }
interface Alloc { category_id: string; allocated_amount: string; alert_threshold: number }

function monthBounds(today: string) {
  const [y, m] = today.split("-").map(Number);
  return { start: `${today.slice(0, 7)}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

export function BudgetForm({ categories, existing, onDone }: { categories: Cat[]; existing?: { id: string; total_budget: string; allocations: Alloc[] }; onDone?: () => void }) {
  const { today } = usePrefs();
  const m = useMoney();
  const [state, action, pending] = useActionState(existing ? reviseBudgetAction : createBudgetAction, null);
  const [period, setPeriod] = useState<"monthly" | "annual" | "custom">("monthly");
  const mb = monthBounds(today);
  const [dates, setDates] = useState(mb);
  const [total, setTotal] = useState(existing ? D(existing.total_budget).toFixed(2) : "");
  const [allocs, setAllocs] = useState<Alloc[]>(existing?.allocations ?? [{ category_id: "", allocated_amount: "", alert_threshold: 80 }]);
  useActionToast(state, onDone);
  const allocated = allocs.reduce((a, x) => (/^\d+(\.\d+)?$/.test(x.allocated_amount) ? a.plus(D(x.allocated_amount)) : a), D(0));
  const over = /^\d+(\.\d+)?$/.test(total) && allocated.gt(D(total));
  const e = state?.errors ?? {};

  const setP = (p: typeof period) => {
    setPeriod(p);
    if (p === "monthly") setDates(mb);
    if (p === "annual") { const y = Number(today.slice(0, 4)); const fyStart = Number(today.slice(5, 7)) >= 4 ? y : y - 1; setDates({ start: `${fyStart}-04-01`, end: `${fyStart + 1}-03-31` }); }
  };

  return (
    <form action={action} className="stack-lg" aria-label={existing ? "Revise budget" : "Create budget"}>
      {existing && <input type="hidden" name="id" value={existing.id} />}
      <input type="hidden" name="json:allocations" value={JSON.stringify(allocs.filter((a) => a.category_id && a.allocated_amount))} />
      {!existing && (
        <>
          <div className="field"><label htmlFor="b-name">Budget name</label><input id="b-name" name="budget_name" className="input" required defaultValue={`${new Date(dates.start + "T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })} budget`} />{e.budget_name && <span className="error">{e.budget_name}</span>}</div>
          <div className="segmented" role="group" aria-label="Budget period">
            {(["monthly", "annual", "custom"] as const).map((p) => <button key={p} type="button" aria-pressed={period === p} onClick={() => setP(p)}>{p[0].toUpperCase() + p.slice(1)}</button>)}
          </div>
          <input type="hidden" name="period_type" value={period} />
          <div className="form-grid">
            <div className="field"><label htmlFor="b-start">Start</label><input id="b-start" type="date" name="start_date" className="input" required value={dates.start} onChange={(ev) => setDates({ ...dates, start: ev.target.value })} readOnly={period !== "custom"} /></div>
            <div className="field"><label htmlFor="b-end">End</label><input id="b-end" type="date" name="end_date" className="input" required value={dates.end} min={dates.start} onChange={(ev) => setDates({ ...dates, end: ev.target.value })} readOnly={period !== "custom"} />{e.end_date && <span className="error">{e.end_date}</span>}</div>
          </div>
          <label className="check"><input type="hidden" name="rollover_enabled" value="false" /><input type="checkbox" name="rollover_enabled" value="true" /> Roll unspent amounts into the next period</label>
        </>
      )}
      <div className="field">
        <label htmlFor="b-total">Total budget</label>
        <input id="b-total" name="total_budget" className="input input-money" inputMode="decimal" required pattern="^\d+(\.\d{1,4})?$" value={total} onChange={(ev) => setTotal(ev.target.value)} />
        {e.total_budget && <span className="error">{e.total_budget}</span>}
      </div>
      <div className="stack">
        <div className="row-between"><span className="label">Category allocations</span><span className={`meta ${over ? "neg" : ""}`}>Allocated {m(allocated.toString())}{total ? ` of ${m(total)}` : ""}</span></div>
        {allocs.map((a, i) => (
          <div className="row" key={i} style={{ alignItems: "flex-end" }}>
            <div className="field grow"><label htmlFor={`al-c-${i}`}>Category</label>
              <select id={`al-c-${i}`} className="input" value={a.category_id} onChange={(ev) => setAllocs(allocs.map((x, j) => (j === i ? { ...x, category_id: ev.target.value } : x)))}>
                <option value="">Select</option>{categories.map((c) => <option key={c.id} value={c.id} disabled={allocs.some((x, j) => j !== i && x.category_id === c.id)}>{c.name}</option>)}
              </select></div>
            <div className="field" style={{ width: 120 }}><label htmlFor={`al-a-${i}`}>Amount</label><input id={`al-a-${i}`} className="input input-money" inputMode="decimal" value={a.allocated_amount} onChange={(ev) => setAllocs(allocs.map((x, j) => (j === i ? { ...x, allocated_amount: ev.target.value } : x)))} /></div>
            <div className="field" style={{ width: 84 }}><label htmlFor={`al-t-${i}`}>Alert %</label><input id={`al-t-${i}`} type="number" min={1} max={200} className="input" value={a.alert_threshold} onChange={(ev) => setAllocs(allocs.map((x, j) => (j === i ? { ...x, alert_threshold: Number(ev.target.value) } : x)))} /></div>
            <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove allocation ${i + 1}`} onClick={() => setAllocs(allocs.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
          </div>
        ))}
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setAllocs([...allocs, { category_id: "", allocated_amount: "", alert_threshold: 80 }])}><Plus size={14} /> Add category</button>
        {(e.allocations || over) && <span className="error">{e.allocations ?? "Category allocations exceed the total budget."}</span>}
      </div>
      {existing && <div className="field"><label htmlFor="b-note">Revision note</label><input id="b-note" name="note" className="input" maxLength={200} placeholder="Why the change?" /></div>}
      {state && !state.ok && state.message && <div className="alert error" role="alert">{state.message}</div>}
      <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn btn-primary" disabled={pending || over}>{pending ? "Saving…" : existing ? "Save revision" : "Create budget"}</button></div>
    </form>
  );
}

export function BudgetDrawerButton({ label, categories, existing, className }: { label: string; categories: Cat[]; existing?: { id: string; total_budget: string; allocations: Alloc[] }; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={className ?? "btn btn-primary"} onClick={() => setOpen(true)}>{!existing && <Plus size={16} />}{label}</button>
      <Drawer open={open} onClose={() => setOpen(false)} title={existing ? "Revise budget" : "New budget"}><BudgetForm categories={categories} existing={existing} onDone={() => setOpen(false)} /></Drawer>
    </>
  );
}
