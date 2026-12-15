import { Pool, types, type PoolClient } from "pg";

// Return DATE as 'yyyy-mm-dd' strings and NUMERIC/BIGINT as strings (never JS floats).
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1700, (v) => v);
types.setTypeParser(20, (v) => v);

const g = globalThis as unknown as { __nexusPool?: Pool };

export function databaseUrl(): string {
  return process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/nexus";
}

export function pool(): Pool {
  if (!g.__nexusPool) {
    g.__nexusPool = new Pool({ connectionString: databaseUrl(), max: Number(process.env.DB_POOL_MAX ?? 10) });
  }
  return g.__nexusPool;
}

export async function closePool() {
  if (g.__nexusPool) {
    await g.__nexusPool.end();
    g.__nexusPool = undefined;
  }
}

export type Db = PoolClient;

/** Runs fn inside a transaction as role `authenticated` with the user's JWT claims, so RLS applies. */
export async function withUser<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("Invalid user id");
  const client = await pool().connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Privileged connection: only for auth bootstrap and automation orchestration. */
export async function withAdmin<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Translate Postgres errors raised by posting functions into user-facing messages. */
export function dbErrorMessage(e: unknown): string {
  const err = e as { code?: string; message?: string };
  if (["22023", "23514", "42501", "P0001"].includes(err?.code ?? "")) return err.message ?? "Invalid request";
  if (err?.code === "23505") return "A record with these details already exists.";
  if (err?.code === "23503") return "This record is referenced elsewhere or refers to a missing record.";
  if (["23502", "22P02", "22007", "22008", "22003"].includes(err?.code ?? "")) return "Some fields are missing or invalid.";
  if (err instanceof Error && err.message.startsWith("Validation:")) return err.message.slice(11).trim();
  console.error(e);
  return "Something went wrong. Please try again.";
}

/**
 * Runs queries one after another on the same client. A PoolClient (and its transaction) can only
 * execute one statement at a time; issuing them concurrently is deprecated in pg and serialised anyway.
 */
export async function inSeries<const T extends readonly (() => Promise<unknown>)[]>(fns: T): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const out: unknown[] = [];
  for (const f of fns) out.push(await f());
  return out as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
}
