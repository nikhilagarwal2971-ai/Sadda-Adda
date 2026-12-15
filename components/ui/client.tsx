"use client";

import { createContext, useActionState, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { CheckCircle2, X, XCircle } from "lucide-react";
import { formatMoney } from "@/lib/format";
import type { ActionState } from "@/app/actions/types";

// ---------------------------------------------------------------- formatting prefs
const PrefsCtx = createContext({ currency: "INR", locale: "en-IN", today: "" });
export function PrefsProvider({ value, children }: { value: { currency: string; locale: string; today: string }; children: ReactNode }) {
  return <PrefsCtx.Provider value={value}>{children}</PrefsCtx.Provider>;
}
export function usePrefs() { return useContext(PrefsCtx); }
export function useMoney() {
  const p = usePrefs();
  return useCallback((v: string | number | null | undefined, o: { compact?: boolean; sign?: boolean; dp?: number } = {}) => (v === null || v === undefined ? "—" : formatMoney(String(v), p.currency, p.locale, o)), [p]);
}

// ---------------------------------------------------------------- toasts
interface Toast { id: number; text: string; kind: "ok" | "error" }
const ToastCtx = createContext<(text: string, kind?: "ok" | "error") => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === "error" ? "error" : ""}`}>
            {t.kind === "error" ? <XCircle size={16} aria-hidden /> : <CheckCircle2 size={16} aria-hidden />} {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export function useToast() { return useContext(ToastCtx); }

// ---------------------------------------------------------------- focus trap helper
function useFocusTrap(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []);
    setTimeout(() => (focusables().find((f) => f.dataset.autofocus === "true") ?? focusables()[1] ?? focusables()[0])?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; prev?.focus?.(); };
  }, [open, onClose]);
  return ref;
}

export function Drawer({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useFocusTrap(open, onClose);
  const id = useId();
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className="overlay" onClick={onClose} aria-hidden />
      <div className="drawer" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="drawer-head">
          <h2 id={id} className="section-title">{title}</h2>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </div>
    </>,
    document.body,
  );
}

export function ConfirmDialog({ open, title, text, confirmLabel = "Confirm", danger, onConfirm, onCancel, busy, children }: {
  open: boolean; title: string; text?: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onCancel: () => void; busy?: boolean; children?: ReactNode;
}) {
  const ref = useFocusTrap(open, onCancel);
  const id = useId();
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className="overlay" style={{ zIndex: 95 }} onClick={onCancel} aria-hidden />
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="stack">
          <h2 id={id} className="section-title">{title}</h2>
          {text && <div className="muted">{text}</div>}
          {children}
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 8 }}>
            <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} data-autofocus="true" onClick={onConfirm} disabled={busy}>{busy ? "Working…" : confirmLabel}</button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

// ---------------------------------------------------------------- forms
export type FieldSpec =
  | { name: string; label: string; type: "text" | "date" | "email" | "password" | "money" | "number" | "textarea"; required?: boolean; placeholder?: string; hint?: string; full?: boolean; defaultValue?: string; step?: string; min?: string; max?: string }
  | { name: string; label: string; type: "select"; options: { value: string; label: string; group?: string }[]; required?: boolean; hint?: string; full?: boolean; defaultValue?: string; placeholder?: string }
  | { name: string; label: string; type: "checkbox"; hint?: string; full?: boolean; defaultValue?: boolean }
  | { name: string; type: "hidden"; defaultValue: string; label?: string };

export function Field({ spec, error }: { spec: FieldSpec; error?: string }) {
  const id = useId();
  if (spec.type === "hidden") return <input type="hidden" name={spec.name} defaultValue={spec.defaultValue} />;
  if (spec.type === "checkbox") {
    return (
      <div className={`field ${spec.full ? "full" : ""}`}>
        <input type="hidden" name={spec.name} value="false" />
        <label className="check"><input type="checkbox" name={spec.name} value="true" defaultChecked={spec.defaultValue} /> {spec.label}</label>
        {spec.hint && <span className="hint">{spec.hint}</span>}
      </div>
    );
  }
  const common = { id, name: spec.name, required: spec.required, "aria-invalid": error ? true : undefined, "aria-describedby": error ? `${id}-err` : undefined, defaultValue: spec.defaultValue };
  let control: ReactNode;
  if (spec.type === "select") {
    const groups = [...new Set(spec.options.map((o) => o.group ?? ""))];
    control = (
      <select className="input" {...common}>
        {spec.placeholder !== undefined && <option value="">{spec.placeholder}</option>}
        {groups.map((g) => (g ? (
          <optgroup key={g} label={g}>{spec.options.filter((o) => o.group === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
        ) : spec.options.filter((o) => !o.group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)))}
      </select>
    );
  } else if (spec.type === "textarea") {
    control = <textarea className="input" placeholder={spec.placeholder} {...common} />;
  } else {
    const isMoney = spec.type === "money";
    control = (
      <input className={`input ${isMoney ? "input-money" : ""}`} type={isMoney ? "text" : spec.type} inputMode={isMoney || spec.type === "number" ? "decimal" : undefined}
        placeholder={spec.placeholder ?? (isMoney ? "0.00" : undefined)} pattern={isMoney ? "^\\d+(\\.\\d{1,4})?$" : undefined} step={spec.step} min={spec.min} max={spec.max}
        autoComplete={spec.type === "password" ? "current-password" : spec.type === "email" ? "email" : "off"} {...common} />
    );
  }
  return (
    <div className={`field ${spec.full ? "full" : ""}`}>
      <label htmlFor={id}>{spec.label}{spec.required && <span className="neg" aria-hidden> *</span>}</label>
      {control}
      {spec.hint && !error && <span className="hint">{spec.hint}</span>}
      {error && <span className="error" id={`${id}-err`}>{error}</span>}
    </div>
  );
}

export function useActionToast(state: ActionState, onSuccess?: () => void) {
  const toast = useToast();
  const router = useRouter();
  const last = useRef<ActionState>(null);
  useEffect(() => {
    if (!state || state === last.current) return;
    last.current = state;
    if (state.ok) { if (state.message) toast(state.message); router.refresh(); onSuccess?.(); }
    else if (state.message && !state.errors) toast(state.message, "error");
  }, [state, toast, router, onSuccess]);
}

/** Generic validated form bound to a server action. */
export function ActionForm({ action, fields, submitLabel, onDone, children, confirm, extra }: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>; fields: FieldSpec[]; submitLabel: string; onDone?: () => void;
  children?: ReactNode; confirm?: string; extra?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [confirming, setConfirming] = useState(false);
  const confirmed = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  useActionToast(state, onDone);
  return (
    <form ref={formRef} action={formAction} onSubmit={(e) => {
      if (confirm && !confirmed.current) { e.preventDefault(); if (formRef.current?.reportValidity()) setConfirming(true); }
      confirmed.current = false;
    }}>
      <div className="form-grid">
        {fields.map((f) => <Field key={f.name} spec={f} error={state?.errors?.[f.name]} />)}
        {children}
      </div>
      {state && !state.ok && state.message && <div className="alert error" role="alert" style={{ marginTop: 16 }}>{state.message}</div>}
      {extra}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 20 }}>
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : submitLabel}</button>
      </div>
      {confirm && (
        <ConfirmDialog open={confirming} title="Please confirm" text={confirm} confirmLabel={submitLabel} busy={pending}
          onCancel={() => setConfirming(false)} onConfirm={() => { confirmed.current = true; setConfirming(false); formRef.current?.requestSubmit(); }} />
      )}
    </form>
  );
}

/** Button that opens a drawer containing an ActionForm. */
export function FormDrawerButton({ label, title, icon, className, defaultOpen, intro, ...form }: {
  label: string; title: string; icon?: ReactNode; className?: string; defaultOpen?: boolean; intro?: ReactNode;
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>; fields: FieldSpec[]; submitLabel: string; confirm?: string; children?: ReactNode;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <>
      <button type="button" className={className ?? "btn btn-primary"} onClick={() => setOpen(true)}>{icon}{label}</button>
      <Drawer open={open} onClose={() => setOpen(false)} title={title}>
        {intro && <div className="alert info" style={{ marginBottom: 16 }}>{intro}</div>}
        <ActionForm {...form} onDone={() => setOpen(false)} />
      </Drawer>
    </>
  );
}

/** Small inline server-action button (e.g. Post / Skip / Mark read) with optional confirmation. */
export function ActionButton({ action, payload, label, className, confirm, danger, icon }: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>; payload: Record<string, string>; label: string; className?: string; confirm?: string; danger?: boolean; icon?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  useActionToast(state);
  return (
    <form ref={ref} action={formAction} style={{ display: "inline" }} onSubmit={(e) => { if (confirm && !open) { e.preventDefault(); setOpen(true); } }}>
      {Object.entries(payload).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <button type="submit" className={className ?? "btn btn-sm"} disabled={pending}>{icon}{pending ? "…" : label}</button>
      {confirm && <ConfirmDialog open={open} title={label} text={confirm} danger={danger} confirmLabel={label} busy={pending}
        onCancel={() => setOpen(false)} onConfirm={() => { ref.current?.requestSubmit(); setOpen(false); }} />}
    </form>
  );
}
