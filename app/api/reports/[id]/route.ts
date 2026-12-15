import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { dbErrorMessage, withUser } from "@/lib/db";
import { toCSV, toPDF, toXLSX } from "@/lib/export";
import { todayIn } from "@/lib/page";
import { buildReport, REPORTS } from "@/lib/services/reports";
import { getProfile } from "@/lib/services/core";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const { id } = await params;
  if (!REPORTS.some((r) => r.id === id)) return NextResponse.json({ error: "Unknown report" }, { status: 404 });
  const u = new URL(req.url).searchParams;
  const format = u.get("format") ?? "csv";
  try {
    const report = await withUser(s.sub, async (db) => {
      const profile = await getProfile(db);
      const today = todayIn(profile.timezone);
      const from = DATE.test(u.get("from") ?? "") ? u.get("from")! : `${today.slice(0, 4)}-01-01`;
      const to = DATE.test(u.get("to") ?? "") ? u.get("to")! : today;
      return buildReport(db, id, { from, to: to < from ? from : to, today, account: UUID.test(u.get("account") ?? "") ? u.get("account")! : undefined, loan: UUID.test(u.get("loan") ?? "") ? u.get("loan")! : undefined });
    });
    const name = `nexus-${id}-${new Date().toISOString().slice(0, 10)}`;
    if (format === "xlsx") return new NextResponse(new Uint8Array(await toXLSX(report)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}.xlsx"` } });
    if (format === "pdf") return new NextResponse(new Uint8Array(await toPDF(report)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"` } });
    return new NextResponse(toCSV(report), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` } });
  } catch (e) {
    return NextResponse.json({ error: dbErrorMessage(e) }, { status: 400 });
  }
}
