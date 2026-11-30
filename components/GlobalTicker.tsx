"use client";
import { usePathname } from "next/navigation";
import MarketTicker from "@/components/MarketTicker";

/** Keep the public market ticker off trading and builder screens. */
export default function GlobalTicker() {
  const pathname = usePathname();
  const tradingWorkspace = pathname === "/dashboard";
  const botBuilder = pathname.startsWith("/builder/");
  return pathname === "/" || tradingWorkspace || botBuilder ? null : <MarketTicker />;
}
