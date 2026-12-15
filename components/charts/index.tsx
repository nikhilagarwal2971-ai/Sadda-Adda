"use client";

import Link from "next/link";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useMoney } from "@/components/ui/client";

const PALETTE = ["#5267E8", "#7C5CE0", "#3FA7D6", "#159B73", "#F2A541", "#E0607E", "#D9825B", "#6B7A99", "#A3ACBD"];
export const colourAt = (i: number) => PALETTE[i % PALETTE.length];
const AXIS = { fontSize: 11.5, fill: "#7A8496" };
const num = (v: string | number) => Number(v);

function monthLabel(key: string) {
  if (/^\d{4}-\d{2}$/.test(key)) return new Date(key + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return new Date(key + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
  return key;
}

function useAxisMoney() {
  const m = useMoney();
  return (v: number) => m(v, { compact: true });
}

/** Income / expenses / net line chart with rich tooltip. */
export function CashFlowChart({ data, granularity }: { data: { key: string; income: string; expenses: string; net: string }[]; granularity: "week" | "month" }) {
  const m = useMoney();
  const ax = useAxisMoney();
  const rows = data.map((d) => ({ key: d.key, income: num(d.income), expenses: num(d.expenses), net: num(d.net), raw: d }));
  return (
    <div style={{ width: "100%", height: 290 }} role="img" aria-label={`Cash flow by ${granularity}: income, expenses and net savings`}>
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="#E8ECF2" vertical={false} />
          <XAxis dataKey="key" tickFormatter={monthLabel} tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis tickFormatter={ax} tick={AXIS} axisLine={false} tickLine={false} width={64} />
          <Tooltip content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const r = (payload[0].payload as { raw: { key: string; income: string; expenses: string; net: string } }).raw;
            return (
              <div className="chart-tooltip">
                <strong>{granularity === "week" ? `Week of ${monthLabel(r.key)}` : monthLabel(r.key)}</strong>
                <div className="row-between"><span><span className="dot" style={{ background: "#159B73" }} /> Income</span><span className="money">{m(r.income)}</span></div>
                <div className="row-between"><span><span className="dot" style={{ background: "#D95757" }} /> Expenses</span><span className="money">{m(r.expenses)}</span></div>
                <div className="row-between"><span><span className="dot" style={{ background: "#5267E8" }} /> Net cash flow</span><strong className="money">{m(r.net)}</strong></div>
              </div>
            );
          }} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="income" name="Income" stroke="#159B73" strokeWidth={2.2} dot={false} activeDot={{ r: 4 }} />
          <Line type="monotone" dataKey="expenses" name="Expenses" stroke="#D95757" strokeWidth={2.2} dot={false} activeDot={{ r: 4 }} />
          <Line type="monotone" dataKey="net" name="Net savings" stroke="#5267E8" strokeWidth={2.2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut + clickable legend. */
export function DonutChart({ data, centerLabel, centerValue, height = 220, legend }: {
  data: { label: string; value: string; colour?: string; href?: string; sub?: string; percent?: string }[]; centerLabel?: string; centerValue?: string; height?: number; legend?: boolean;
}) {
  const m = useMoney();
  const rows = data.map((d, i) => ({ ...d, v: num(d.value), fill: d.colour ?? colourAt(i) }));
  return (
    <div className="grid" style={{ gridTemplateColumns: legend === false ? "1fr" : "minmax(0, 220px) minmax(0, 1fr)", alignItems: "center" }}>
      <div style={{ width: "100%", height, position: "relative" }} role="img" aria-label={`Breakdown: ${rows.map((r) => `${r.label} ${m(r.value)}`).join(", ")}`}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={rows} dataKey="v" nameKey="label" innerRadius="68%" outerRadius="96%" paddingAngle={1.5} stroke="none" isAnimationActive={false}>
              {rows.map((r) => <Cell key={r.label} fill={r.fill} />)}
            </Pie>
            <Tooltip formatter={(v, n) => [m(Number(v)), n]} />
          </PieChart>
        </ResponsiveContainer>
        {centerValue && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none", textAlign: "center" }}>
            <div><div className="meta">{centerLabel}</div><div className="money" style={{ fontWeight: 700, fontSize: 16 }}>{centerValue}</div></div>
          </div>
        )}
      </div>
      {legend !== false && (
        <div className="legend">
          {rows.map((r) => {
            const inner = (
              <>
                <span className="dot" style={{ background: r.fill }} />
                <span className="truncate">{r.label}{r.sub && <span className="meta"> · {r.sub}</span>}</span>
                <span className="meta">{r.percent ? `${Number(r.percent).toFixed(1)}%` : ""}</span>
                <span className="money" style={{ fontWeight: 600 }}>{m(r.value, { dp: 0 })}</span>
              </>
            );
            return r.href ? <Link key={r.label} href={r.href}>{inner}</Link> : <div key={r.label} className="li">{inner}</div>;
          })}
        </div>
      )}
    </div>
  );
}

export function Sparkline({ data, height = 70, stroke = "#A9B5FF" }: { data: { date: string; value: string }[]; height?: number; stroke?: string }) {
  const m = useMoney();
  const rows = data.map((d) => ({ date: d.date, v: num(d.value) }));
  return (
    <div style={{ width: "100%", height }} aria-hidden>
      <ResponsiveContainer>
        <AreaChart data={rows} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs><linearGradient id="spark" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={stroke} stopOpacity={0.45} /><stop offset="100%" stopColor={stroke} stopOpacity={0} /></linearGradient></defs>
          <Tooltip cursor={false} contentStyle={{ borderRadius: 10, fontSize: 12 }} labelFormatter={(l) => monthLabel(String(l))} formatter={(v) => [m(Number(v)), "Net worth"]} />
          <XAxis dataKey="date" hide />
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Area type="monotone" dataKey="v" stroke={stroke} strokeWidth={2} fill="url(#spark)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendLines({ data, series, height = 280 }: { data: Record<string, string>[]; series: { key: string; label: string; colour: string; dashed?: boolean; area?: boolean }[]; height?: number }) {
  const m = useMoney();
  const ax = useAxisMoney();
  const rows = data.map((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, k === "date" || k === "key" ? v : num(v)])));
  const xKey = "date" in (data[0] ?? {}) ? "date" : "key";
  return (
    <div style={{ width: "100%", height }} role="img" aria-label={series.map((s) => s.label).join(", ") + " over time"}>
      <ResponsiveContainer>
        <AreaChart data={rows} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="#E8ECF2" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={monthLabel} tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis tickFormatter={ax} tick={AXIS} axisLine={false} tickLine={false} width={64} />
          <Tooltip labelFormatter={(l) => monthLabel(String(l))} formatter={(v, n) => [m(Number(v)), n]} contentStyle={{ borderRadius: 10, fontSize: 12 }} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
          {series.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.colour} strokeWidth={2.2} strokeDasharray={s.dashed ? "5 4" : undefined} fill={s.colour} fillOpacity={s.area ? 0.12 : 0} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Bars({ data, series, height = 260, horizontal }: { data: Record<string, string>[]; series: { key: string; label: string; colour: string }[]; height?: number; horizontal?: boolean }) {
  const m = useMoney();
  const ax = useAxisMoney();
  const rows = data.map((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, k === "label" || k === "key" ? v : num(v)])));
  const xKey = "label" in (data[0] ?? {}) ? "label" : "key";
  return (
    <div style={{ width: "100%", height }} role="img" aria-label={series.map((s) => s.label).join(" and ") + " by " + xKey}>
      <ResponsiveContainer>
        <BarChart data={rows} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="#E8ECF2" vertical={!!horizontal} horizontal={!horizontal} />
          {horizontal ? <><XAxis type="number" tickFormatter={ax} tick={AXIS} axisLine={false} tickLine={false} /><YAxis type="category" dataKey={xKey} tick={AXIS} width={110} axisLine={false} tickLine={false} /></>
            : <><XAxis dataKey={xKey} tickFormatter={monthLabel} tick={AXIS} axisLine={false} tickLine={false} /><YAxis tickFormatter={ax} tick={AXIS} axisLine={false} tickLine={false} width={64} /></>}
          <Tooltip labelFormatter={(l) => monthLabel(String(l))} formatter={(v, n) => [m(Number(v)), n]} contentStyle={{ borderRadius: 10, fontSize: 12 }} cursor={{ fill: "rgba(82,103,232,0.06)" }} />
          {series.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
          {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.colour} radius={horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0]} maxBarSize={36} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
