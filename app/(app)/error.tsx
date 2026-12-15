"use client";

import { AlertTriangle } from "lucide-react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card">
      <div className="empty" role="alert">
        <span className="icon-tile neg" aria-hidden><AlertTriangle size={20} /></span>
        <h3>Something went wrong loading this page</h3>
        <p>Your data is safe — no changes were made. {error.digest ? `Reference: ${error.digest}` : ""}</p>
        <button className="btn btn-primary btn-sm" onClick={reset}>Try again</button>
      </div>
    </div>
  );
}
