"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ManualPaperTicket from "./ManualPaperTicket";
import ProAIDemoWorkspace from "@/app/dashboard/v4/ProAIDemoWorkspace";
import styles from "./trade-desk-workspace.module.css";

type DeskMode = "manual" | "bot";

export default function TradeDeskWorkspace() {
  const [mode, setMode] = useState<DeskMode>("manual");
  const [balance, setBalance] = useState<number | null>(null);
  const [accountReady, setAccountReady] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch("/api/deriv/demo/manual-digit", { cache: "no-store" });
        const data = await response.json();
        if (!active) return;
        setAccountReady(response.ok && data.enabled === true && data.account?.accountType === "demo");
        setBalance(response.ok && data.enabled === true ? Number(data.account?.balance) : null);
      } catch {
        if (active) {
          setAccountReady(false);
          setBalance(null);
        }
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <main className={styles.desk}>
      <header className={styles.topbar}>
        <Link className={styles.brand} href="/" aria-label="Trade Scheme FX home">
          <span className={styles.logo} aria-hidden="true">✦</span>
          <span>TRADE SCHEME <b>FX</b></span>
        </Link>
        <div className={styles.account}>
          <i data-linked={accountReady} />
          <span>{balance === null ? "DEMO · NOT LINKED" : `DEMO · USD ${balance.toFixed(2)}`}</span>
        </div>
        {!accountReady && <Link className={styles.connect} href="/dashboard">Connect Demo</Link>}
      </header>

      <nav className={styles.tabs} aria-label="Trading mode">
        <button type="button" aria-pressed={mode === "manual"} onClick={() => setMode("manual")}>
          <span aria-hidden="true">↗</span> Manual Trader
        </button>
        <button type="button" aria-pressed={mode === "bot"} onClick={() => setMode("bot")}>
          <span aria-hidden="true">✦</span> AI Bot Trader
        </button>
        <span className={styles.demoOnly}>DERIV DEMO ONLY · REAL ACCOUNT PURCHASES DISABLED</span>
      </nav>

      <section className={styles.body}>
        {mode === "manual" ? <ManualPaperTicket embedded /> : <ProAIDemoWorkspace embedded />}
      </section>
    </main>
  );
}
