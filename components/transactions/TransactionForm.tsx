"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { postTransactionAction, uploadDocumentAction } from "@/app/actions";
import { ConfirmDialog, Drawer, useActionToast, useMoney, usePrefs, useToast } from "@/components/ui/client";
import { D } from "@/lib/finance/decimal";

export interface Lookups {
  accounts: { id: string; name: string; type: string }[];
  categories: { id: string; name: string; type: string; parent: string | null }[];
  merchants: string[];
}

type TxType = "expense" | "income" | "transfer" | "refund";
const TYPES: { v: TxType; l: string }[] = [{ v: "expense", l: "Expense" }, { v: "income", l: "Income" }, { v: "transfer", l: "Transfer" }, { v: "refund", l: "Refund" }];
const METHODS = [["upi", "UPI"], ["debit_card", "Debit card"], ["credit_card", "Credit card"], ["net_banking", "Net banking"], ["cash", "Cash"], ["cheque", "Cheque"], ["auto_debit", "Auto-debit"], ["wallet", "Wallet"], ["other", "Other"]];

function CategoryOptions({ cats, type }: { cats: Lookups["categories"]; type: string }) {
  const list = cats.filter((c) => c.type === (type === "income" ? "income" : "expense"));
  return <>{list.map((c) => <option key={c.id} value={c.id}>{c.parent ? `${c.parent} › ${c.name}` : c.name}</option>)}</>;
}

export function TransactionForm({ lookups, onDone }: { lookups: Lookups; onDone?: () => void }) {
  const { today } = usePrefs();
  const m = useMoney();
  const toast = useToast();
  const [state, action, pending] = useActionState(postTransactionAction, null);
  const [type, setType] = useState<TxType>("expense");
  const [amount, setAmount] = useState("");
  const [splitMode, setSplitMode] = useState(false);
  const [splits, setSplits] = useState<{ category_id: string; amount: string; description: string }[]>([{ category_id: "", amount: "", description: "" }, { category_id: "", amount: "", description: "" }]);
  const [confirm, setConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const confirmed = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const key = useMemo(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now())), []);

  const splitTotal = splits.reduce((a, s) => (/^\d+(\.\d+)?$/.test(s.amount) ? a.plus(D(s.amount)) : a), D(0));
  const splitOk = !splitMode || (/^\d+(\.\d+)?$/.test(amount) && splitTotal.eq(D(amount)) && splits.every((s) => s.category_id));
  const err = state?.errors ?? {};

  useActionToast(state, onDone);
  useEffect(() => {
    if (state?.ok && state.id && fileRef.current?.files?.[0]) {
      const fd = new FormData();
      const f = fileRef.current.files[0];
      fd.set("file", f);
      fd.set("document_name", `Receipt — ${f.name}`);
      fd.set("document_type", "receipt");
      fd.set("linked_transaction_id", state.id);
      uploadDocumentAction(null, fd).then((r) => toast(r?.ok ? "Receipt attached" : r?.errors?.file ?? r?.message ?? "Receipt upload failed", r?.ok ? "ok" : "error"));
    }
  }, [state, toast]);

  const accounts = lookups.accounts;
  return (
    <form ref={formRef} action={action} onSubmit={(e) => {
      if (!confirmed.current) { e.preventDefault(); if (formRef.current?.reportValidity() && splitOk) setConfirm(true); }
      confirmed.current = false;
    }} aria-label="Add transaction">
      <input type="hidden" name="idempotency_key" value={`ui:${key}`} />
      <input type="hidden" name="transaction_type" value={type} />
      {splitMode && type !== "transfer" && <input type="hidden" name="json:splits" value={JSON.stringify(splits.filter((s) => s.category_id || s.amount).map((s) => ({ ...s, description: s.description || undefined })))} />}
      <div className="stack-lg">
        <div className="segmented" role="group" aria-label="Transaction type">
          {TYPES.map((t) => <button type="button" key={t.v} aria-pressed={type === t.v} onClick={() => setType(t.v)}>{t.l}</button>)}
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="tx-amount">Amount <span className="neg" aria-hidden>*</span></label>
            <input id="tx-amount" name="amount" className="input input-money" inputMode="decimal" required pattern="^\d+(\.\d{1,4})?$" placeholder="0.00"
              value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!err.amount} data-autofocus="true" />
            {err.amount && <span className="error">{err.amount}</span>}
          </div>
          <div className="field">
            <label htmlFor="tx-date">Date <span className="neg" aria-hidden>*</span></label>
            <input id="tx-date" name="transaction_date" type="date" className="input" required defaultValue={today} max={today.slice(0, 4) + "-12-31"} />
            {err.transaction_date && <span className="error">{err.transaction_date}</span>}
          </div>
          <div className="field full">
            <label htmlFor="tx-desc">Description <span className="neg" aria-hidden>*</span></label>
            <input id="tx-desc" name="description" className="input" required maxLength={300} placeholder={type === "transfer" ? "e.g. Credit card bill payment" : "e.g. Weekly groceries"} aria-invalid={!!err.description} />
            {err.description && <span className="error">{err.description}</span>}
          </div>
          <div className="field">
            <label htmlFor="tx-account">{type === "transfer" ? "From account" : type === "income" || type === "refund" ? "Into account" : "Paid from"} <span className="neg" aria-hidden>*</span></label>
            <select id="tx-account" name="account_id" className="input" required defaultValue={accounts.length === 1 ? accounts[0].id : ""}>
              <option value="" disabled>Select account</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            {err.account_id && <span className="error">{err.account_id}</span>}
          </div>
          {type === "transfer" ? (
            <div className="field">
              <label htmlFor="tx-to">To account <span className="neg" aria-hidden>*</span></label>
              <select id="tx-to" name="counter_account_id" className="input" required defaultValue="">
                <option value="" disabled>Select account</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              {err.counter_account_id && <span className="error">{err.counter_account_id}</span>}
              <span className="hint">Card bill payments and investments are transfers — not expenses.</span>
            </div>
          ) : !splitMode ? (
            <div className="field">
              <label htmlFor="tx-cat">Category <span className="neg" aria-hidden>*</span></label>
              <select id="tx-cat" name="category_id" className="input" required defaultValue="" key={type}>
                <option value="" disabled>Select category</option>
                <CategoryOptions cats={lookups.categories} type={type} />
              </select>
              {err.category_id && <span className="error">{err.category_id}</span>}
            </div>
          ) : <div />}
          {type !== "transfer" && (
            <div className="field">
              <label htmlFor="tx-merchant">{type === "income" ? "Payer" : "Merchant"}</label>
              <input id="tx-merchant" name="merchant_name" className="input" list="merchant-list" maxLength={120} placeholder="Optional" />
              <datalist id="merchant-list">{lookups.merchants.map((mm) => <option key={mm} value={mm} />)}</datalist>
            </div>
          )}
          <div className="field">
            <label htmlFor="tx-method">Payment method</label>
            <select id="tx-method" name="payment_method" className="input" defaultValue="">
              <option value="">Not specified</option>
              {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="tx-ben">For (family member)</label>
            <input id="tx-ben" name="beneficiary" className="input" maxLength={80} placeholder="Optional tag" />
          </div>
          <div className="field">
            <label htmlFor="tx-status">Status</label>
            <select id="tx-status" name="status" className="input" defaultValue="posted"><option value="posted">Posted</option><option value="cleared">Cleared</option></select>
          </div>
        </div>

        {type !== "transfer" && (
          <div className="card card-tight" style={{ background: "var(--surface-2)" }}>
            <label className="check"><input type="checkbox" checked={splitMode} onChange={(e) => setSplitMode(e.target.checked)} /> Split across categories</label>
            {splitMode && (
              <div className="stack" style={{ marginTop: 12 }}>
                {splits.map((s, i) => (
                  <div key={i} className="row" style={{ alignItems: "flex-end" }}>
                    <div className="field grow">
                      <label htmlFor={`sp-c-${i}`}>Category</label>
                      <select id={`sp-c-${i}`} className="input" value={s.category_id} onChange={(e) => setSplits(splits.map((x, j) => (j === i ? { ...x, category_id: e.target.value } : x)))}>
                        <option value="">Select</option><CategoryOptions cats={lookups.categories} type={type} />
                      </select>
                    </div>
                    <div className="field" style={{ width: 130 }}>
                      <label htmlFor={`sp-a-${i}`}>Amount</label>
                      <input id={`sp-a-${i}`} className="input input-money" inputMode="decimal" value={s.amount} onChange={(e) => setSplits(splits.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                    </div>
                    <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove split ${i + 1}`} onClick={() => setSplits(splits.filter((_, j) => j !== i))} disabled={splits.length <= 2}><Trash2 size={16} /></button>
                  </div>
                ))}
                <div className="row-between">
                  <button type="button" className="btn btn-sm" onClick={() => setSplits([...splits, { category_id: "", amount: "", description: "" }])}><Plus size={14} /> Add split</button>
                  <span className={`meta ${splitOk ? "pos" : "neg"}`} aria-live="polite">Allocated {m(splitTotal.toString())} of {/^\d+(\.\d+)?$/.test(amount) ? m(amount) : "—"}</span>
                </div>
                {(err.splits || (!splitOk && amount)) && <span className="error">{err.splits ?? "Split amounts must add up to the total and each needs a category."}</span>}
              </div>
            )}
          </div>
        )}

        <div className="form-grid">
          <div className="field full">
            <label htmlFor="tx-notes">Notes</label>
            <textarea id="tx-notes" name="notes" className="input" maxLength={2000} />
          </div>
          <div className="field full">
            <label htmlFor="tx-receipt">Receipt</label>
            <input id="tx-receipt" ref={fileRef} type="file" className="input" style={{ paddingTop: 8 }} accept="application/pdf,image/png,image/jpeg,image/webp" />
            <span className="hint">PDF or image, up to 10 MB. Stored privately and linked to this transaction.</span>
          </div>
        </div>
        {state && !state.ok && state.message && !state.errors && <div className="alert error" role="alert">{state.message}</div>}
        {state && !state.ok && state.errors && <div className="alert error" role="alert">{state.message}</div>}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="submit" className="btn btn-primary" disabled={pending || !splitOk}>{pending ? "Posting…" : "Review & post"}</button>
        </div>
      </div>
      <ConfirmDialog open={confirm} title="Post this transaction?" confirmLabel="Post transaction" busy={pending}
        text={<>You are about to post a <strong>{type}</strong> of <strong className="money">{/^\d+(\.\d+)?$/.test(amount) ? m(amount) : amount}</strong>. Posted entries are immutable; corrections are made by voiding, which records a reversal.</>}
        onCancel={() => setConfirm(false)} onConfirm={() => { confirmed.current = true; setConfirm(false); formRef.current?.requestSubmit(); }} />
    </form>
  );
}

export function AddTransactionButton({ lookups, label = "Add transaction", className, icon }: { lookups: Lookups; label?: string; className?: string; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  return (
    <>
      <button type="button" className={className ?? "btn btn-primary"} onClick={() => { setN(n + 1); setOpen(true); }} aria-label={label}>{icon ?? <Plus size={16} aria-hidden />}{className?.includes("fab") ? null : label}</button>
      <Drawer open={open} onClose={() => setOpen(false)} title="New transaction">
        {lookups.accounts.length === 0
          ? <div className="alert info">Add an account first — every transaction is posted to an account.</div>
          : <TransactionForm key={n} lookups={lookups} onDone={() => setOpen(false)} />}
      </Drawer>
    </>
  );
}
