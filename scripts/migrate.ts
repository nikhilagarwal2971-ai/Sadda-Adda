/* Applies supabase/migrations in order. Tracks applied files in nexus_migrations.
 * Usage: tsx scripts/migrate.ts [--reset] [--no-shim]
 * The auth shim (supabase/local) is applied automatically unless the target already has
 * Supabase's auth schema (auth.users) or --no-shim is passed. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

export async function migrate(databaseUrl: string, opts: { reset?: boolean; shim?: boolean; log?: boolean } = {}) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const log = (m: string) => opts.log !== false && console.log(m);
  try {
    if (opts.reset) {
      log("Resetting public schema…");
      await client.query("drop schema if exists public cascade; create schema public; grant usage on schema public to public;");
      await client.query("drop table if exists auth.users cascade");
    }
    const hasAuth = (await client.query("select to_regclass('auth.users') is not null as ok")).rows[0].ok as boolean;
    if (opts.shim !== false && (!hasAuth || opts.reset)) {
      log("Applying local auth shim");
      await client.query(readFileSync(join(process.cwd(), "supabase/local/000_auth_shim.sql"), "utf8"));
    }
    await client.query("create table if not exists public.nexus_migrations (name text primary key, applied_at timestamptz not null default now())");
    const dir = join(process.cwd(), "supabase/migrations");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const applied = new Set((await client.query("select name from public.nexus_migrations")).rows.map((r) => r.name));
    for (const f of files) {
      if (applied.has(f)) continue;
      log(`Applying ${f}`);
      await client.query("begin");
      try {
        await client.query(readFileSync(join(dir, f), "utf8"));
        await client.query("insert into public.nexus_migrations(name) values ($1)", [f]);
        await client.query("commit");
      } catch (e) {
        await client.query("rollback");
        throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      }
    }
    await client.query("revoke all on public.nexus_migrations from authenticated, anon");
    log("Migrations complete");
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  const url = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/nexus";
  migrate(url, { reset: process.argv.includes("--reset"), shim: !process.argv.includes("--no-shim") }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
