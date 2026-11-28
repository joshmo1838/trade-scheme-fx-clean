"use client";

import Link from "next/link";
import { DerivBalanceMenu } from "@/app/dashboard/trading-workspace";
import WorkspaceQuickSwitch from "@/app/components/WorkspaceQuickSwitch";

const links = [
  { label: "Volt AI", href: "/dashboard" },
  { label: "Free Bots", href: "/bot-center" },
  { label: "Bulk Trader", href: "/bulk-trader" },
  { label: "Bot Builder", href: "/builder" },
];

export default function FreeBotWorkspaceTopbar({connectionStatus}:{connectionStatus:string}) {
  return <>
    <header className="freeBlocklyTopbar">
      <Link className="freeBlocklyBrand" href="/dashboard" aria-label="Trade Scheme FX workspace">TS</Link>
      <div className="freeBlocklyTopActions">
        <WorkspaceQuickSwitch />
        <DerivBalanceMenu connectionStatus={connectionStatus} />
      </div>
    </header>
    <nav className="freeBlocklyNav" aria-label="Trading workspace">
      {links.map(link => <Link key={link.label} href={link.href} aria-current={link.label === "Free Bots" ? "page" : undefined}>{link.label}</Link>)}
    </nav>
  </>;
}
