"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight, BarChart3, CalendarClock, CreditCard, FileText, Gauge, Goal, Landmark, LayoutDashboard, LineChart, PiggyBank,
  Settings, Wallet, Menu,
} from "lucide-react";
import { useState } from "react";
import { Drawer } from "@/components/ui/client";

export const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/transactions", label: "Transactions", icon: ArrowLeftRight },
  { href: "/accounts", label: "Accounts", icon: Wallet },
  { href: "/cards", label: "Cards", icon: CreditCard },
  { href: "/budgets", label: "Budgets", icon: PiggyBank },
  { href: "/investments", label: "Investments", icon: LineChart },
  { href: "/loans", label: "Loans", icon: Landmark },
  { href: "/net-worth", label: "Net Worth", icon: Gauge },
  { href: "/goals", label: "Goals", icon: Goal },
  { href: "/recurring", label: "Recurring Payments", icon: CalendarClock },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(href + "/");
}

export function SidebarNav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {NAV.map((n, i) => (
        <div key={n.href}>
          {i === 0 && <div className="nav-label">Overview</div>}
          {i === 4 && <div className="nav-label">Planning & wealth</div>}
          {i === 10 && <div className="nav-label">Records</div>}
          <Link href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}>
            <n.icon size={17} aria-hidden /> {n.label}
          </Link>
        </div>
      ))}
    </nav>
  );
}

export function BottomNav() {
  const path = usePathname();
  const [more, setMore] = useState(false);
  const main = [NAV[0], NAV[1], NAV[4], NAV[7]];
  return (
    <>
      <nav className="bottom-nav" aria-label="Main mobile">
        {main.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}>
            <n.icon size={20} aria-hidden />{n.label === "Net Worth" ? "Wealth" : n.label}
          </Link>
        ))}
        <a href="#more" onClick={(e) => { e.preventDefault(); setMore(true); }} aria-haspopup="dialog"><Menu size={20} aria-hidden />More</a>
      </nav>
      <Drawer open={more} onClose={() => setMore(false)} title="All sections">
        <div className="grid g3" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setMore(false)} className="card card-tight stack" style={{ alignItems: "center", textAlign: "center", gap: 6 }}>
              <span className="icon-tile"><n.icon size={18} aria-hidden /></span><span style={{ fontSize: 12, fontWeight: 600 }}>{n.label}</span>
            </Link>
          ))}
        </div>
      </Drawer>
    </>
  );
}
