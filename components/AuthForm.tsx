"use client";

import Link from "next/link";
import { useActionState } from "react";
import { loginAction, registerAction } from "@/app/actions";
import { Field } from "@/components/ui/client";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const [state, action, pending] = useActionState(mode === "login" ? loginAction : registerAction, null);
  const e = state?.errors ?? {};
  return (
    <form action={action} className="auth-card" aria-label={mode === "login" ? "Sign in" : "Create account"}>
      <div>
        <div className="brand" style={{ color: "var(--text)", padding: 0, marginBottom: 24 }}><span className="brand-mark">N</span> Nexus Finance</div>
        <h1 className="page-title">{mode === "login" ? "Welcome back" : "Create your account"}</h1>
        <p className="page-sub">{mode === "login" ? "Sign in to your financial overview." : "One private profile for all your money."}</p>
      </div>
      {mode === "register" && <Field spec={{ name: "full_name", label: "Full name", type: "text", required: true }} error={e.full_name} />}
      <Field spec={{ name: "email", label: "Email", type: "email", required: true }} error={e.email} />
      <Field spec={{ name: "password", label: "Password", type: "password", required: true, hint: mode === "register" ? "At least 10 characters with a letter and a number." : undefined }} error={e.password} />
      {state?.message && <div className="alert error" role="alert">{state.message}</div>}
      <button className="btn btn-primary" type="submit" disabled={pending} style={{ height: 44 }}>{pending ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
      <p className="meta" style={{ textAlign: "center" }}>
        {mode === "login" ? <>New to Nexus? <Link className="card-link" href="/register">Create an account</Link></> : <>Already registered? <Link className="card-link" href="/login">Sign in</Link></>}
      </p>
    </form>
  );
}

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-wrap">
      <div className="auth-side">
        <div className="brand" style={{ padding: 0 }}><span className="brand-mark">N</span> Nexus Finance</div>
        <div>
          <h2 style={{ fontSize: 34, letterSpacing: "-0.02em", margin: "0 0 12px", maxWidth: 440 }}>Your Money. Your Life. Your Control.</h2>
          <p style={{ color: "#a9b2c3", maxWidth: 420 }}>A double-entry ledger beneath a calm, private-banking interface. Every figure you see is derived from your own records.</p>
        </div>
        <p style={{ color: "#5d6779", fontSize: 12 }}>Bank-grade row-level security · Balanced journals · Your data only</p>
      </div>
      <main className="auth-main">{children}</main>
    </div>
  );
}
