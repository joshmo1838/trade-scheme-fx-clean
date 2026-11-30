"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { WorkspaceEvidence } from "@/app/components/WorkspaceEvidence";
import MasterWorkspace from "./v4/workspace";
import WorkspaceQuickSwitch from "@/app/components/WorkspaceQuickSwitch";
import LiveCandleChart from "@/app/components/LiveCandleChart";
import WorkspaceOperationsStatus from "@/app/components/WorkspaceOperationsStatus";

type Props = {
  name: string;
  email: string;
  userId: string;
  derivStatus: string;
  derivExpiry: string | null;
  derivError: boolean;
};

type DerivAccount = {
  account_id: string;
  balance: number | string;
  currency: string;
  account_type: string;
  status: string;
};

const currencyFlags: Record<string, string> = {
  USD: "🇺🇸", EUR: "🇪🇺", GBP: "🇬🇧", AUD: "🇦🇺", CAD: "🇨🇦",
  CHF: "🇨🇭", JPY: "🇯🇵", KES: "🇰🇪", NZD: "🇳🇿", ZAR: "🇿🇦",
};
const currencySymbols: Record<string, string> = {
  USD: "$", EUR: "€", GBP: "£", AUD: "A$", CAD: "C$",
  CHF: "CHF ", JPY: "¥", KES: "KSh ", NZD: "NZ$", ZAR: "R",
};
function accountAmount(account: DerivAccount): string {
  const amount = Number(account.balance);
  if (!Number.isFinite(amount)) return "Balance unavailable";
  const code = String(account.currency || "").toUpperCase();
  const symbol = currencySymbols[code] || (code ? code + " " : "");
  return symbol + amount.toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2});
}

/** Account data comes only from authenticated server endpoints, never a fabricated balance. */
export function DerivBalanceMenu({ connectionStatus, trading = false }: { connectionStatus: string; trading?: boolean }) {
  const [accounts, setAccounts] = useState<DerivAccount[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const [balancePulse, setBalancePulse] = useState(false);
  const selectedIdRef = useRef("");
  const balanceSnapshot = useRef(new Map<string, string>());
  const pulseTimer = useRef<number | null>(null);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      // The authenticated account endpoint returns both account data and the
      // saved selection from this same Deriv connection.
      const accountsResponse = await fetch("/api/deriv/account", { cache: "no-store", credentials: "same-origin" });
      const accountsData = await accountsResponse.json();
      if (!accountsResponse.ok || accountsData.success !== true) {
        throw new Error(accountsData.error || "Could not load Deriv accounts.");
      }
      // The customer workspace is Demo-only: never surface a real balance or
      // allow selecting a real account from this screen.
      const rows = Array.isArray(accountsData.accounts)
        ? (accountsData.accounts as DerivAccount[]).filter(account => account.account_type === "demo")
        : [];
      const savedId = String(accountsData.active_account_id || "");
      const nextSelectedId = rows.some(account => account.account_id === savedId) ? savedId : "";
      const active = rows.find(account => account.account_id === (nextSelectedId || selectedIdRef.current));
      if (active) {
        const currentBalance = `${active.currency}:${Number(active.balance)}`;
        const previousBalance = balanceSnapshot.current.get(active.account_id);
        if (previousBalance !== undefined && previousBalance !== currentBalance) {
          setBalancePulse(true);
          if (pulseTimer.current !== null) window.clearTimeout(pulseTimer.current);
          pulseTimer.current = window.setTimeout(() => setBalancePulse(false), 1100);
        }
        balanceSnapshot.current.set(active.account_id, currentBalance);
      }
      setAccounts(rows);
      selectedIdRef.current = nextSelectedId;
      setSelectedId(nextSelectedId);
    } catch (cause) {
      if (!silent) {
        setAccounts([]);
        selectedIdRef.current = "";
        setSelectedId("");
        setError(cause instanceof Error ? cause.message : "Could not load Deriv accounts.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!trading) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [refresh, trading]);
  useEffect(() => () => { if (pulseTimer.current !== null) window.clearTimeout(pulseTimer.current); }, []);

  async function choose(account: DerivAccount) {
    if (saving || account.status !== "active" || account.account_type !== "demo") return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/deriv/select-account", {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "same-origin", body: JSON.stringify({ account_id: account.account_id }),
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) {
        throw new Error(result.error || "Could not select your Deriv account.");
      }
      setSelectedId(result.active_account_id);
      selectedIdRef.current = result.active_account_id;
      await refresh();
      setOpened(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Account selection failed.");
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    if (disconnecting || saving) return;
    if (!window.confirm("Disconnect this Deriv account from Trade Scheme FX? Your saved authorization will be removed. This does not revoke access in Deriv itself.")) return;
    setDisconnecting(true);
    setError("");
    try {
      const response = await fetch("/api/deriv/disconnect", {
        method: "POST", credentials: "same-origin",
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) {
        throw new Error(result.error || "Could not disconnect Deriv.");
      }
      window.location.assign("/dashboard?deriv=disconnected");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not disconnect Deriv.");
      setDisconnecting(false);
    }
  }

  const selected = accounts.find(account => account.account_id === selectedId);
  const currency = selected ? String(selected.currency || "").toUpperCase() : "";
  const flag = currencyFlags[currency] || "💱";
  const headline = loading ? "Loading…" :
    selected ? accountAmount(selected) :
    connectionStatus === "Connected" ? "Select Demo account" : "Connect Deriv";

  return (
    <div className="senfxBalanceWrap" onKeyDown={event => {
      if (event.key === "Escape") setOpened(false);
    }}>
      <button type="button" className={`senfxBalanceButton${balancePulse ? " balancePulse" : ""}`} onClick={() => setOpened(previous => !previous)}
        aria-expanded={opened} aria-label="View your selected Deriv account and balance">
        <span className="senfxBalanceFlag" aria-hidden="true">{selected ? flag : "🧪"}</span>
        <span className="senfxBalanceText">
          <small>{selected ? "DEMO · " + currency : "DERIV DEMO"}</small>
          <strong>{headline}</strong>
        </span>
        <span className="senfxBalanceChevron" aria-hidden="true">⌄</span>
      </button>
      {opened && (
        <div className="senfxAccountMenu">
          <div className="senfxAccountMenuTop">
            <strong>Deriv Demo account</strong>
            <button type="button" disabled={saving || loading} onClick={() => void refresh()}>↻ Refresh</button>
          </div>
          <p className="senfxAccountHint">This workspace is restricted to virtual Demo funds. Real accounts and deposits are not available here.</p>
          {loading && <p role="status">Retrieving your account balances…</p>}
          {error && <p className="senfxBalanceError" role="alert">{error}</p>}
          {!loading && accounts.length === 0 && (
            <p>No connected Deriv account data is available yet. Please connect or reconnect your account.</p>
          )}
          {!loading && accounts.map(account => {
            const code = String(account.currency || "").toUpperCase();
            const isSelected = selectedId === account.account_id;
            return (
              <button type="button" className={isSelected ? "senfxAccountOption selected" : "senfxAccountOption"}
                key={account.account_id} disabled={saving || account.status !== "active"}
                onClick={() => void choose(account)}>
                <span aria-hidden="true">{currencyFlags[code] || "💱"}</span>
                <span><strong>{accountAmount(account)}</strong>
                  <small>{account.account_type === "demo" ? "Demo" : "Real"} · {code} · {account.account_id}</small></span>
                <em>{isSelected ? "Selected" : account.status === "active" ? "Choose" : "Unavailable"}</em>
              </button>
            );
          })}
          <Link className="senfxAccountConnect" href="/api/deriv/connect">
            {connectionStatus === "Connected" ? "Reconnect Deriv ↗" : "Connect Deriv ↗"}
          </Link>
          {connectionStatus === "Connected" && (
            <button type="button" className="senfxAccountConnect" disabled={saving || disconnecting}
              onClick={() => void disconnect()}>
              {disconnecting ? "Disconnecting…" : "Disconnect Deriv"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function TradingWorkspace({derivStatus, derivError}: Props) {
 const searchParams = useSearchParams();
 const trading = searchParams.has("senfx_strategy");
 const [tradeSound, setTradeSound] = useState(true);
 function toggleTradeSound() {
   const enabled = !tradeSound;
   setTradeSound(enabled);
   window.dispatchEvent(new CustomEvent("tsfx:trade-sound", {detail: {enabled}}));
 }
 return <main className="workspaceShell workspaceVideo"><header className={`workspaceTopbar${trading ? " workspaceTopbarTrading" : ""}`}><Link className="workspaceBrand" href="/">TRADE SCHEME <span>FX</span></Link><div className="workspaceTopActions"><WorkspaceQuickSwitch />{trading&&<button type="button" className="workspaceTradeSound" aria-label={tradeSound ? "Turn trade sound off" : "Turn trade sound on"} aria-pressed={tradeSound} onClick={toggleTradeSound}>{tradeSound?"◖♪":"◖×"}</button>}<DerivBalanceMenu connectionStatus={derivStatus} trading={trading}/><form action="/auth/signout" method="post"><button className="workspaceSignout">Sign out</button></form></div></header><MasterWorkspace /><details style={{margin:"12px",padding:"12px"}}><summary>Market charts, risk and paper bot controls</summary><nav aria-label="Workspace tools" style={{display:"flex",gap:"16px",flexWrap:"wrap",padding:"12px 0"}}><Link href="/charts">Charts</Link><Link href="/risk-center">Risk center</Link><Link href="/bot-center">Bot center</Link><Link href="/bot-controls">Paper bot controls</Link></nav><div className="dashGrid" aria-label="Workspace evidence and safety">
            <WorkspaceEvidence
              label="Deriv account connection"
              state={derivError ? "unavailable" : derivStatus === "Connected" ? "verified" : "unavailable"}
              source="Authenticated account connection status"
            >
              <p className="muted">Connection: {derivStatus}. Connected does not mean a bot is running or a trade was placed.</p>
            </WorkspaceEvidence>
            <WorkspaceEvidence label="Paper practice" state="simulation" source="Workspace paper practice tools">
              <p className="muted">Hypothetical outcomes are not broker transactions or verified returns.</p>
            </WorkspaceEvidence>
          </div>
          <LiveCandleChart embedded /><WorkspaceOperationsStatus derivStatus={derivStatus} /></details></main>;
}
