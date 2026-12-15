import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { storage } from "@/lib/storage";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // RLS ensures only the owner's document row is visible
  const doc = await withUser(s.sub, async (db) => (await db.query("select document_name, storage_path, mime_type from documents where id = $1", [id])).rows[0]);
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const data = await (await storage()).get(doc.storage_path);
    const ext = doc.storage_path.split(".").pop();
    return new NextResponse(new Uint8Array(data), { headers: {
      "Content-Type": doc.mime_type ?? "application/octet-stream",
      "Content-Disposition": `inline; filename="${doc.document_name.replace(/[^\w .-]/g, "_")}${ext && !doc.document_name.endsWith(ext) ? "." + ext : ""}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox",
    } });
  } catch {
    return NextResponse.json({ error: "File missing from storage" }, { status: 410 });
  }
}
