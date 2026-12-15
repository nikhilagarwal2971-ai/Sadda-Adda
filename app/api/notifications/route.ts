import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { withUser } from "@/lib/db";

export async function GET() {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const items = await withUser(s.sub, async (db) =>
    (await db.query("select id, title, message, link, created_at, read_at from notifications where status <> 'dismissed' order by created_at desc limit 30")).rows);
  return NextResponse.json({ items });
}
