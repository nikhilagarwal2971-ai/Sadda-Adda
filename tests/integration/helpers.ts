import { randomUUID } from "node:crypto";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/nexus_test";
process.env.DATABASE_URL = TEST_DB;

let migrated = false;
export async function setupDb() {
  if (!migrated) {
    const { migrate } = await import("../../scripts/migrate");
    await migrate(TEST_DB, { reset: true, log: false });
    migrated = true;
  }
}

export async function createUser(name = "Test User"): Promise<string> {
  const { withAdmin } = await import("../../lib/db");
  const id = randomUUID();
  await withAdmin((db) => db.query("insert into auth.users(id, email, raw_user_meta_data) values ($1,$2,$3)", [id, `${id}@test.local`, JSON.stringify({ full_name: name })]));
  return id;
}

export async function catId(db: import("pg").PoolClient, key: string): Promise<string> {
  return (await db.query("select id from categories where system_key = $1", [key])).rows[0].id;
}

export async function balance(db: import("pg").PoolClient, accountId: string): Promise<string> {
  return (await db.query("select balance from v_account_balances where account_id = $1", [accountId])).rows[0].balance;
}
