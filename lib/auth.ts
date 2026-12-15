import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { withAdmin } from "./db";
import { SESSION_COOKIE, signSession, verifySession, type SessionPayload } from "./session";

export type AuthProvider = "supabase" | "local";
export function authProvider(): AuthProvider {
  return process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ? "supabase" : "local";
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(pw, salt, 64).toString("hex")}`;
}

export function verifyPassword(pw: string, stored: string | null): boolean {
  if (!stored?.startsWith("scrypt$")) return false;
  const [, salt, hash] = stored.split("$");
  const a = Buffer.from(hash, "hex");
  const b = scryptSync(pw, salt, 64);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function supabase() {
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
}

export async function authenticate(email: string, password: string): Promise<SessionPayload> {
  email = email.trim().toLowerCase();
  if (authProvider() === "supabase") {
    const sb = await supabase();
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error || !data.user) throw new Error("Invalid email or password");
    return { sub: data.user.id, email, name: (data.user.user_metadata?.full_name as string) ?? undefined };
  }
  const row = await withAdmin(async (db) =>
    (await db.query(
      "select u.id, u.encrypted_password, p.full_name from auth.users u left join public.profiles p on p.id = u.id where lower(u.email) = $1",
      [email],
    )).rows[0]);
  if (!row || !verifyPassword(password, row.encrypted_password)) throw new Error("Invalid email or password");
  return { sub: row.id, email, name: row.full_name };
}

export async function register(fullName: string, email: string, password: string): Promise<SessionPayload> {
  email = email.trim().toLowerCase();
  if (authProvider() === "supabase") {
    const sb = await supabase();
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
    if (error || !data.user) throw new Error(error?.message ?? "Sign-up failed");
    if (!data.session) throw new Error("Check your inbox to confirm your email, then sign in.");
    return { sub: data.user.id, email, name: fullName };
  }
  return withAdmin(async (db) => {
    const exists = await db.query("select 1 from auth.users where lower(email) = $1", [email]);
    if (exists.rowCount) throw new Error("An account with this email already exists");
    const r = await db.query(
      "insert into auth.users(email, encrypted_password, raw_user_meta_data) values ($1,$2,$3) returning id",
      [email, hashPassword(password), JSON.stringify({ full_name: fullName })],
    );
    return { sub: r.rows[0].id, email, name: fullName };
  });
}

export async function startSession(p: SessionPayload) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession(p), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.NEXUS_INSECURE_COOKIES !== "1",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function endSession() {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
}

export async function getSession(): Promise<SessionPayload | null> {
  return verifySession((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function requireUser(): Promise<SessionPayload> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}
