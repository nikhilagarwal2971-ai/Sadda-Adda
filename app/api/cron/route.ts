import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { JOBS, runAutomation, type JobName } from "@/lib/automation";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Scheduler entry point (Vercel Cron / Supabase pg_cron + http / any scheduler). Requires `Authorization: Bearer $CRON_SECRET`. */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const job = new URL(req.url).searchParams.get("job");
  const jobs = job && (JOBS as readonly string[]).includes(job) ? [job as JobName] : undefined;
  const results = await runAutomation({ jobs });
  const failed = results.filter((r) => r.status === "failed").length;
  return NextResponse.json({ ran: results.length, failed, results }, { status: failed ? 207 : 200 });
}
export const GET = POST;
