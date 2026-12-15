import { cache } from "react";
import { requireUser } from "./auth";
import { inSeries, withUser, type Db } from "./db";
import { financialYear } from "./finance/periods";
import { getProfile, listAccounts, listCategories, listMerchants } from "./services/core";
import type { Lookups } from "@/components/transactions/TransactionForm";

/** Today's date in the profile's timezone. */
export function todayIn(tz: string): string {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); }
}

/** Per-request session + profile (deduplicated across layout and page). */
export const pageContext = cache(async () => {
  const session = await requireUser();
  const profile = await withUser(session.sub, (db) => getProfile(db));
  const today = todayIn(profile.timezone);
  return { session, profile, today, fmt: { currency: profile.base_currency, locale: profile.locale }, fy: financialYear(today, profile.financial_year_start_month) };
});

export async function userQuery<T>(fn: (db: Db, ctx: Awaited<ReturnType<typeof pageContext>>) => Promise<T>): Promise<T> {
  const ctx = await pageContext();
  return withUser(ctx.session.sub, (db) => fn(db, ctx));
}

export async function loadLookups(db: Db): Promise<Lookups> {
  const [accounts, categories, merchants] = await inSeries([() => listAccounts(db), () => listCategories(db), () => listMerchants(db)]);
  return {
    accounts: accounts.map((a) => ({ id: a.account_id, name: a.account_name, type: a.account_type })),
    categories: categories.filter((c) => c.is_active && ["income", "expense"].includes(c.category_type)).map((c) => ({ id: c.id, name: c.name, type: c.category_type, parent: c.parent_name })),
    merchants: merchants.map((m) => m.merchant_name),
  };
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export function sp(params: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const v = params[key];
  return Array.isArray(v) ? v[0] : v;
}
