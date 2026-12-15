"use client";

import { useActionState, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { uploadDocumentAction } from "@/app/actions";
import { Drawer, Field, useActionToast } from "@/components/ui/client";

const TYPES = ["receipt", "invoice", "statement", "insurance", "tax", "identity", "property", "warranty", "loan", "investment", "other"];

export function DocumentUploadButton({ transactions }: { transactions: { id: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn btn-primary" onClick={() => setOpen(true)}><Upload size={16} /> Upload document</button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Upload document"><UploadForm transactions={transactions} onDone={() => setOpen(false)} /></Drawer>
    </>
  );
}

function UploadForm({ transactions, onDone }: { transactions: { id: string; label: string }[]; onDone: () => void }) {
  const [state, action, pending] = useActionState(uploadDocumentAction, null);
  const nameRef = useRef<HTMLInputElement>(null);
  useActionToast(state, onDone);
  const e = state?.errors ?? {};
  return (
    <form action={action} className="stack-lg" encType="multipart/form-data">
      <div className="field">
        <label htmlFor="doc-file">File <span className="neg" aria-hidden>*</span></label>
        <input id="doc-file" name="file" type="file" className="input" style={{ paddingTop: 8 }} required accept="application/pdf,image/png,image/jpeg,image/webp,image/heic,text/csv,.xlsx"
          onChange={(ev) => { const f = ev.target.files?.[0]; if (f && nameRef.current && !nameRef.current.value) nameRef.current.value = f.name.replace(/\.[^.]+$/, ""); }} aria-invalid={!!e.file} />
        {e.file ? <span className="error">{e.file}</span> : <span className="hint">PDF, image, CSV or Excel · max 10 MB · stored privately</span>}
      </div>
      <div className="form-grid">
        <div className="field full"><label htmlFor="doc-name">Name <span className="neg" aria-hidden>*</span></label><input ref={nameRef} id="doc-name" name="document_name" className="input" required maxLength={200} />{e.document_name && <span className="error">{e.document_name}</span>}</div>
        <Field spec={{ name: "document_type", label: "Type", type: "select", required: true, options: TYPES.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) })) }} error={e.document_type} />
        <Field spec={{ name: "linked_transaction_id", label: "Link to transaction", type: "select", options: transactions.map((t) => ({ value: t.id, label: t.label })), placeholder: "None" }} />
        <Field spec={{ name: "issue_date", label: "Issue date", type: "date" }} error={e.issue_date} />
        <Field spec={{ name: "expiry_date", label: "Expiry / renewal date", type: "date", hint: "You'll be reminded 30 and 7 days before." }} error={e.expiry_date} />
      </div>
      {state && !state.ok && state.message && !state.errors && <div className="alert error" role="alert">{state.message}</div>}
      <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn btn-primary" disabled={pending}>{pending ? "Uploading…" : "Upload"}</button></div>
    </form>
  );
}
