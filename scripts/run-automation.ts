/**
 * Runs the automation engine once (all users, all jobs). Safe to run repeatedly: every job is
 * keyed by a run key and posts nothing twice. Use from a system cron when /api/cron is not used.
 *   npm run automation:run [-- --job=recurring --date=2026-12-15 --force]
 */
import { JOBS, runAutomation, type JobName } from "../lib/automation";
import { closePool } from "../lib/db";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];

async function main() {
  const job = arg("job") as JobName | undefined;
  if (job && !JOBS.includes(job)) throw new Error(`Unknown job ${job}. Jobs: ${JOBS.join(", ")}`);
  const results = await runAutomation({ jobs: job ? [job] : undefined, today: arg("date"), force: process.argv.includes("--force") });
  for (const r of results) console.log(`${r.status.padEnd(9)} ${r.job.padEnd(20)} ${r.userId}${r.error ? ` — ${r.error}` : ""}`);
  if (results.some((r) => r.status === "failed")) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(closePool);
