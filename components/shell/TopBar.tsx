"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, CalendarDays, LogOut, Search, Settings } from "lucide-react";
import { logoutAction, markNotificationsReadAction } from "@/app/actions";
import { useMoney } from "@/components/ui/client";
import { AddTransactionButton, type Lookups } from "@/components/transactions/TransactionForm";

interface SearchResults {
  transactions: { id: string; description: string; transaction_date: string; amount: string; transaction_type: string; merchant_name: string | null }[];
  accounts: { id: string; account_name: string; account_type: string; institution_name: string | null }[];
  categories: { id: string; name: string; category_type: string }[];
  merchants: { id: string; merchant_name: string }[];
}

function GlobalSearch() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchResults | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const router = useRouter();
  const m = useMoney();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal }).then((r) => (r.ok ? r.json() : null)).then((d) => { setRes(d); setActive(0); }).catch(() => undefined);
    }, 180);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); box.current?.querySelector("input")?.focus(); } };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, []);

  const items: { href: string; label: string; meta: string }[] = res ? [
    ...res.transactions.map((t) => ({ href: `/transactions?tx=${t.id}`, label: t.description || t.merchant_name || "Transaction", meta: `${t.transaction_date} · ${m(t.amount)}` })),
    ...res.accounts.map((a) => ({ href: `/accounts/${a.id}`, label: a.account_name, meta: `Account · ${a.institution_name ?? a.account_type}` })),
    ...res.categories.map((c) => ({ href: `/transactions?category=${c.id}`, label: c.name, meta: `Category · ${c.category_type}` })),
    ...res.merchants.map((mm) => ({ href: `/transactions?merchant=${mm.id}`, label: mm.merchant_name, meta: "Merchant" })),
  ] : [];

  const go = (href: string) => { setOpen(false); setQ(""); router.push(href); };
  return (
    <div className="search" ref={box} role="combobox" aria-expanded={open && !!res} aria-haspopup="listbox" aria-controls="search-results">
      <Search size={16} className="lead" aria-hidden />
      <input className="input" type="search" placeholder="Search transactions, accounts, merchants…  ⌘K" value={q} aria-label="Global search"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter") { e.preventDefault(); if (items[active]) go(items[active].href); else if (q.trim()) go(`/transactions?q=${encodeURIComponent(q.trim())}`); }
          if (e.key === "Escape") setOpen(false);
        }} />
      {open && res && (
        <div className="search-results" id="search-results" role="listbox">
          {items.length === 0 && <div className="meta" style={{ padding: 10 }}>No matches for “{q}”.</div>}
          {items.map((it, i) => (
            <a key={it.href + i} href={it.href} role="option" aria-selected={i === active} data-active={i === active} onClick={(e) => { e.preventDefault(); go(it.href); }}>
              <span className="truncate">{it.label}</span><span className="meta">{it.meta}</span>
            </a>
          ))}
          {q.trim() && <a href={`/transactions?q=${encodeURIComponent(q.trim())}`} onClick={(e) => { e.preventDefault(); go(`/transactions?q=${encodeURIComponent(q.trim())}`); }}><span>See all transactions matching “{q}”</span></a>}
        </div>
      )}
    </div>
  );
}

interface Notification { id: string; title: string; message: string; created_at: string; read_at: string | null; link: string | null }

function Notifications({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [count, setCount] = useState(unread);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setCount(unread), [unread]);
  useEffect(() => {
    if (!open) return;
    fetch("/api/notifications").then((r) => r.json()).then((d) => setItems(d.items)).catch(() => setItems([]));
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button className="btn btn-ghost btn-icon" aria-label={`Notifications${count ? `, ${count} unread` : ""}`} aria-expanded={open} onClick={() => setOpen(!open)} style={{ position: "relative" }}>
        <Bell size={18} />
        {count > 0 && <span style={{ position: "absolute", top: 6, right: 6, minWidth: 16, height: 16, borderRadius: 8, background: "var(--negative)", color: "#fff", fontSize: 10, fontWeight: 700, display: "grid", placeItems: "center", padding: "0 4px" }}>{count}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notifications">
          <div className="row-between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--border)" }}>
            <strong>Notifications</strong>
            <button className="btn btn-sm btn-ghost" disabled={!count} onClick={async () => { await markNotificationsReadAction(null, new FormData()); setCount(0); setItems((it) => it?.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })) ?? null); }}>Mark all read</button>
          </div>
          {items === null && <div className="meta" style={{ padding: 14 }}>Loading…</div>}
          {items?.length === 0 && <div className="meta" style={{ padding: 14 }}>You&apos;re all caught up. Reminders, budget alerts and summaries appear here.</div>}
          {items?.map((n) => (
            <div key={n.id} className={`notif-item ${n.read_at ? "" : "unread"}`}>
              <div className="row-between"><strong>{n.title}</strong><span className="meta">{n.created_at.slice(0, 10)}</span></div>
              <div className="muted" style={{ marginTop: 2 }}>{n.message}</div>
              {n.link && <Link href={n.link} className="card-link" onClick={() => setOpen(false)}>Open</Link>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBar({ lookups, unread, periodLabel, name }: { lookups: Lookups; unread: number; periodLabel: string; name: string }) {
  const [menu, setMenu] = useState(false);
  const initials = name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "U";
  return (
    <header className="topbar">
      <Link href="/" className="mobile-brand brand" style={{ color: "var(--text)", padding: 0 }} aria-label="Nexus Finance home"><span className="brand-mark">N</span></Link>
      <GlobalSearch />
      <span className="badge hide-mobile" title="Current financial year"><CalendarDays size={13} aria-hidden /> {periodLabel}</span>
      <div style={{ marginLeft: "auto" }} className="row">
        <span className="hide-mobile"><AddTransactionButton lookups={lookups} label="Quick add" /></span>
        <Notifications unread={unread} />
        <Link href="/settings" className="btn btn-ghost btn-icon hide-mobile" aria-label="Settings"><Settings size={18} /></Link>
        <div style={{ position: "relative" }}>
          <button className="avatar" style={{ border: 0, cursor: "pointer" }} aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{initials}</button>
          {menu && (
            <div className="notif-panel" style={{ width: 220 }} role="menu">
              <div className="notif-item"><strong>{name}</strong></div>
              <Link href="/settings" className="notif-item" style={{ display: "block" }} role="menuitem" onClick={() => setMenu(false)}>Profile & settings</Link>
              <form action={logoutAction}><button className="notif-item btn-ghost" style={{ width: "100%", textAlign: "left", border: 0, background: "none", cursor: "pointer", display: "flex", gap: 8 }} role="menuitem"><LogOut size={15} /> Sign out</button></form>
            </div>
          )}
        </div>
      </div>
      <div className="fab-wrap"><AddTransactionButton lookups={lookups} className="fab" label="Add transaction" /></div>
    </header>
  );
}
