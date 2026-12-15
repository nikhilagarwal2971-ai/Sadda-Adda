import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { D } from "./finance/decimal";
import { formatDate, formatMoney, formatNumber } from "./format";
import type { Report, ReportColumn } from "./services/reports";

function display(col: ReportColumn, v: string | null | undefined, r: Report): string {
  if (v === null || v === undefined || v === "") return "";
  switch (col.type) {
    case "money": return formatMoney(v, r.currency, r.locale);
    case "percent": return `${D(v).toFixed(2)}%`;
    case "date": return formatDate(v, r.locale);
    case "number": return formatNumber(v, 4, r.locale);
    default: return String(v);
  }
}

function csvCell(s: string): string {
  // neutralise spreadsheet formula injection and quote
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCSV(r: Report): string {
  const lines = [r.columns.map((c) => csvCell(c.label)).join(",")];
  const raw = (c: ReportColumn, v: string | null | undefined) => (v === null || v === undefined ? "" : c.type === "money" ? D(v).toFixed(2) : String(v));
  for (const row of r.rows) lines.push(r.columns.map((c) => csvCell(raw(c, row[c.key]))).join(","));
  if (r.totals) lines.push(r.columns.map((c) => csvCell(raw(c, r.totals![c.key]))).join(","));
  return "﻿" + lines.join("\r\n");
}

export async function toXLSX(r: Report): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Nexus Finance";
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
  ws.addRow([r.title]).font = { bold: true, size: 14 };
  ws.addRow([r.subtitle]).font = { color: { argb: "FF7A8496" } };
  ws.addRow([]);
  const header = ws.addRow(r.columns.map((c) => c.label));
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF111827" } }; });
  const numFmt = r.currency === "INR" ? '[$₹-4009]#,##,##0.00;-[$₹-4009]#,##,##0.00' : "#,##0.00";
  const add = (row: Record<string, string | null>, bold = false) => {
    const xr = ws.addRow(r.columns.map((c) => {
      const v = row[c.key];
      if (v === null || v === undefined || v === "") return null;
      if (c.type === "money" || c.type === "number") return D(v).toNumber();
      if (c.type === "percent") return D(v).div(100).toNumber();
      if (c.type === "date") return new Date(String(v).slice(0, 10) + "T00:00:00Z");
      return v;
    }));
    r.columns.forEach((c, i) => {
      const cell = xr.getCell(i + 1);
      if (c.type === "money") cell.numFmt = numFmt;
      if (c.type === "percent") cell.numFmt = "0.00%";
      if (c.type === "date") cell.numFmt = "dd-mmm-yyyy";
    });
    if (bold) xr.font = { bold: true };
  };
  r.rows.forEach((row) => add(row));
  if (r.totals) add(r.totals, true);
  if (r.notes) { ws.addRow([]); ws.addRow([r.notes]).font = { italic: true, color: { argb: "FF7A8496" } }; }
  r.columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.type === "text" ? 28 : 18; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Standard PDF fonts are WinAnsi-only, so the rupee sign is written as "Rs." */
function pdfSafe(s: string): string {
  return s.replace(/₹/g, "Rs.").replace(/[–—]/g, "-").replace(/[^\x20-\x7E]/g, "");
}

export async function toPDF(r: Report): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(r.title);
  pdf.setProducer("Nexus Finance");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const landscape = r.columns.length > 5;
  const [W, H] = landscape ? [842, 595] : [595, 842];
  const margin = 36;
  const usable = W - margin * 2;
  const weights = r.columns.map((c) => (c.type === "text" ? 2 : 1.2));
  const tw = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / tw) * usable);
  const size = 8.5;
  let page = pdf.addPage([W, H]);
  let y = H - margin;
  const navy = rgb(0.067, 0.094, 0.153);
  const muted = rgb(0.478, 0.518, 0.588);

  const fit = (s: string, w: number, f = font) => {
    let t = pdfSafe(s);
    while (t.length > 1 && f.widthOfTextAtSize(t, size) > w - 6) t = t.slice(0, -2) + ".";
    return t;
  };
  const header = () => {
    page.drawRectangle({ x: margin, y: y - 14, width: usable, height: 18, color: navy });
    let x = margin;
    r.columns.forEach((c, i) => {
      const t = fit(c.label, widths[i], bold);
      const tx = c.type === "text" || c.type === "date" ? x + 3 : x + widths[i] - 3 - bold.widthOfTextAtSize(t, size);
      page.drawText(t, { x: tx, y: y - 9, size, font: bold, color: rgb(1, 1, 1) });
      x += widths[i];
    });
    y -= 22;
  };
  page.drawText("NEXUS FINANCE", { x: margin, y, size: 9, font: bold, color: rgb(0.322, 0.404, 0.91) });
  y -= 20;
  page.drawText(pdfSafe(r.title), { x: margin, y, size: 16, font: bold, color: navy });
  y -= 16;
  page.drawText(pdfSafe(r.subtitle), { x: margin, y, size: 9, font, color: muted });
  y -= 20;
  header();
  const drawRow = (row: Record<string, string | null>, isBold = false) => {
    if (y < margin + 20) { page = pdf.addPage([W, H]); y = H - margin; header(); }
    let x = margin;
    const f = isBold ? bold : font;
    r.columns.forEach((c, i) => {
      const t = fit(display(c, row[c.key], r), widths[i], f);
      const tx = c.type === "text" || c.type === "date" ? x + 3 : x + widths[i] - 3 - f.widthOfTextAtSize(t, size);
      page.drawText(t, { x: tx, y: y - 9, size, font: f, color: navy });
      x += widths[i];
    });
    page.drawLine({ start: { x: margin, y: y - 13 }, end: { x: margin + usable, y: y - 13 }, thickness: 0.4, color: rgb(0.91, 0.925, 0.949) });
    y -= 16;
  };
  r.rows.forEach((row) => drawRow(row));
  if (r.totals) drawRow(r.totals, true);
  if (r.notes) { y -= 10; page.drawText(pdfSafe(r.notes), { x: margin, y, size: 8, font, color: muted }); }
  pdf.getPages().forEach((p, i, all) => p.drawText(`Page ${i + 1} of ${all.length} · Generated ${new Date().toISOString().slice(0, 10)}`, { x: margin, y: 18, size: 7, font, color: muted }));
  return Buffer.from(await pdf.save());
}

export { display as displayCell };
