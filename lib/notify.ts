import type { Db } from "./db";

/**
 * Notification channels. In-app is always stored in `notifications`.
 * Email/push are delivered only when a provider is configured; otherwise they are recorded as
 * not delivered (never reported as sent).
 *   EMAIL: RESEND_API_KEY + NOTIFY_FROM_EMAIL (Resend HTTP API)
 *   PUSH:  PUSH_WEBHOOK_URL (POSTs JSON to your push gateway)
 */
export interface NotificationInput {
  title: string; message: string;
  type: "payment_due" | "credit_card_due" | "emi_due" | "insurance_renewal" | "budget_alert" | "monthly_summary" | "document_expiry" | "recurring_posted" | "system";
  dedupeKey: string; link?: string;
}

/** Inserts an in-app notification once per dedupe key. Returns true if newly created. */
export async function notify(db: Db, n: NotificationInput): Promise<boolean> {
  const r = await db.query(
    `insert into notifications(title, message, notification_type, dedupe_key, link, status, sent_at)
     values ($1,$2,$3,$4,$5,'sent', now()) on conflict (user_id, dedupe_key) do nothing returning id`,
    [n.title, n.message, n.type, n.dedupeKey, n.link ?? null]);
  return (r.rowCount ?? 0) > 0;
}

export function emailConfigured() { return !!(process.env.RESEND_API_KEY && process.env.NOTIFY_FROM_EMAIL); }
export function pushConfigured() { return !!process.env.PUSH_WEBHOOK_URL; }

export async function sendEmail(to: string, subject: string, text: string): Promise<{ delivered: boolean; reason?: string }> {
  if (!emailConfigured()) return { delivered: false, reason: "Email provider not configured" };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.NOTIFY_FROM_EMAIL, to, subject, text }),
  });
  return res.ok ? { delivered: true } : { delivered: false, reason: `Email provider returned ${res.status}` };
}

export async function sendPush(userId: string, title: string, body: string): Promise<{ delivered: boolean; reason?: string }> {
  if (!pushConfigured()) return { delivered: false, reason: "Push gateway not configured" };
  const res = await fetch(process.env.PUSH_WEBHOOK_URL!, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, title, body }) });
  return res.ok ? { delivered: true } : { delivered: false, reason: `Push gateway returned ${res.status}` };
}
