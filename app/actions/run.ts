import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { dbErrorMessage, withUser, type Db } from "@/lib/db";
import type { SessionPayload } from "@/lib/session";
import type { ActionState } from "./types";

/** FormData → plain object. Last value wins (checkbox hidden-false pattern); "json:" prefixed fields are parsed. */
export function formToObject(fd: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of new Set(fd.keys())) {
    if (key.startsWith("$ACTION")) continue;
    const all = fd.getAll(key);
    const v = all[all.length - 1];
    if (typeof v !== "string") { out[key] = v; continue; }
    if (key.startsWith("json:")) { try { out[key.slice(5)] = JSON.parse(v); } catch { out[key.slice(5)] = undefined; } continue; }
    if (v === "") continue; // blank inputs are "not provided"
    out[key] = v === "true" ? true : v === "false" ? false : v;
  }
  return out;
}

export function zodErrors(e: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const i of e.issues) {
    const k = String(i.path[0] ?? "_");
    if (!errors[k]) errors[k] = i.code === "invalid_type" && i.message.includes("undefined") ? "This field is required" : i.message;
  }
  return errors;
}

/** Validate → run as the signed-in user inside an RLS-scoped transaction → typed ActionState. */
export async function runAction<S extends z.ZodTypeAny>(
  schema: S, fd: FormData, fn: (db: Db, data: z.infer<S>, session: SessionPayload) => Promise<string | void>, success: string,
): Promise<ActionState> {
  const session = await requireUser();
  const parsed = schema.safeParse(formToObject(fd));
  if (!parsed.success) {
    const errors = zodErrors(parsed.error);
    return { ok: false, errors, message: errors._ ?? errors.splits ?? errors.allocations ?? "Please correct the highlighted fields." };
  }
  try {
    const id = await withUser(session.sub, (db) => fn(db, parsed.data, session));
    return { ok: true, message: success, id: id ?? undefined };
  } catch (e) {
    return { ok: false, message: dbErrorMessage(e) };
  }
}
