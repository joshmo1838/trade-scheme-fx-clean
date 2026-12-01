"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

type Direction = "OVER" | "UNDER";
type Market = { symbol: string; name: string };
type DemoOrder = {
  id: string;
  market_symbol: string;
  contract_type: string;
  barrier: string;
  stake: number;
  status: string;
  ask_price: number | null;
  payout: number | null;
  profit: number | null;
  pending_reason: string | null;
  reconciliation_status: string | null;
  created_at: string;
  buy_requested_at: string | null;
  settled_at: string | null;
};
type QuotePreview = {
  orderId: string;
  purchaseEnabled: boolean;
  quote: { marketSymbol: string; contractType: string; barrier: number; duration: number; durationUnit: string; stake: number; askPrice: number; payout: number; longcode: string; expiresAt: string };
  gate: { allowed?: boolean; code?: string | null; shortRate?: number; mediumRate?: number; longRate?: number; threshold?: number };
  edge: { allowed?: boolean; status?: string; reason?: string; sampleSize?: number; winRate?: number | null; wilsonLower?: number | null; wilsonUpper?: number | null };
  reason?: string | null;
};
type DemoSnapshot = { enabled?: boolean; account?: { balance: number; currency: string; accountType: string }; risk?: { dailyLoss: number; dailyLossLimit: number; confirmedTrades: number; tradeLimit: number }; activeOrder?: DemoOrder | null; orders?: DemoOrder[]; error?: string; code?: string; reason?: string };

const MARKETS: Market[] = [
  { symbol: "1HZ25V", name: "Volatility 25 (1s) Index" },
  { symbol: "1HZ50V", name: "Volatility 50 (1s) Index" },
  { symbol: "1HZ75V", name: "Volatility 75 (1s) Index" },
  { symbol: "1HZ100V", name: "Volatility 100 (1s) Index" },
  { symbol: "R_25", name: "Volatility 25 Index" },
  { symbol: "R_100", name: "Volatility 100 Index" },
];
const WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const HISTORY_SIZE = 100;
const MIN_STAKE = 0.35;
const MAX_STAKE = 10;

function lastDigit(price: number, pipSize?: number) {
  const decimals = Number.isInteger(pipSize) && Number(pipSize) >= 0 && Number(pipSize) <= 10
    ? Number(pipSize)
    : 2;
  const text = price.toFixed(decimals);
  const digit = Number(text.replace(/\D/g, "").slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
}

function formatPrice(value: number | null, pipSize = 2) {
  return value === null ? "—" : value.toLocaleString("en-US", {
    minimumFractionDigits: Math.min(pipSize, 5),
    maximumFractionDigits: Math.min(pipSize, 5),
  });
}

const CSS = [
  "body>.marketTicker:has(+.digitTrader){display:none}",
  ".digitTrader{--ink:#132638;--muted:#718094;--line:#e6ebf0;--navy:#092c4a;--teal:#48b6bc;min-height:100svh;background:#f6f8fa;color:var(--ink);font-family:Arial,Helvetica,sans-serif;padding-bottom:32px}",
  ".dtTop{height:60px;padding:0 max(14px,calc((100% - 1160px)/2));display:flex;align-items:center;gap:13px;background:#fff;border-bottom:1px solid #e4e8ed;position:sticky;top:0;z-index:20}",
  ".dtBrand{display:flex;align-items:center;gap:9px;color:#102a43;font-weight:900;font-size:14px;letter-spacing:.02em;text-decoration:none;white-space:nowrap}",
  ".dtLogo{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:#101b2e;color:#f2d783;font-size:14px}",
  ".dtMenu{border:0;background:transparent;color:#293b4c;font-size:22px;padding:5px 8px;cursor:pointer}",
  ".dtBalance{margin-left:auto;display:flex;align-items:center;gap:8px;color:#44aaac;font-weight:800;font-size:14px;white-space:nowrap}",
  ".dtDemoDot{width:9px;height:9px;border-radius:50%;background:#43bf7a;box-shadow:0 0 0 4px #e2f7eb}",
  ".dtNav{height:48px;display:flex;justify-content:center;align-items:stretch;gap:4px;padding:0 10px;background:#08243e;overflow-x:auto;white-space:nowrap}",
  ".dtNav a{display:flex;align-items:center;padding:0 18px;color:#edf6ff;font-size:13px;font-weight:700;text-decoration:none;border-bottom:3px solid transparent;opacity:.88}",
  ".dtNav a:hover{background:#103956}.dtNav a[aria-current=page]{background:#a22468;border-bottom-color:#ff5c9b;opacity:1}",
  ".dtMain{width:min(980px,calc(100% - 28px));margin:20px auto}",
  ".dtHead{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}",
  ".dtHead h1{font-size:21px;margin:0;color:#182a3b}.dtHead p{margin:5px 0 0;color:var(--muted);font-size:12px}",
  ".dtPaperBadge{display:inline-flex;align-items:center;gap:7px;border:1px solid #f2d369;background:#fff8d8;color:#6e5914;border-radius:7px;padding:7px 10px;font-size:10px;font-weight:900;letter-spacing:.05em;white-space:nowrap}",
  ".dtCard{background:#fff;border:1px solid #e5e9ee;border-radius:13px;box-shadow:0 4px 16px #122b430b;padding:16px;margin-bottom:14px}",
  ".dtMarket{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border:1px solid #e7ebf0;border-radius:9px;background:#fff}",
  ".dtMarketName{display:flex;align-items:center;gap:10px;min-width:0}.dtMarketIcon{width:35px;height:35px;border-radius:10px;background:#eff8fa;color:#41aeb3;display:grid;place-items:center;font-size:19px}",
  ".dtMarketName strong{font-size:14px;display:block}.dtMarketName small{font-size:11px;color:#8c99a8;display:block;margin-top:3px;font-variant-numeric:tabular-nums}",
  ".dtSelect{border:0;background:transparent;color:#4e5f70;font-size:18px;padding:6px;max-width:48%;font-family:inherit;outline-color:#42b5bc}",
  ".dtSelect option{font-size:14px}",
  ".dtTicker{display:flex;align-items:center;gap:6px;font-size:11px;color:#8d99a6;white-space:nowrap}.dtTicker b{color:#38a46d}",
  ".dtStatsLabel{display:flex;justify-content:space-between;align-items:center;margin:19px 2px 10px}.dtStatsLabel strong{font-size:13px}.dtStatsLabel span{color:#7c8998;font-size:10px}",
  ".dtDigits{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:9px}",
  ".dtDigit{position:relative;min-width:0;aspect-ratio:1/1;border:1px solid #e4e9ed;border-radius:50%;background:#fff;color:#253746;display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;transition:transform .18s,border-color .18s,box-shadow .18s;overflow:visible}",
  ".dtDigit:hover{transform:translateY(-2px);border-color:#75d1c4;box-shadow:0 4px 14px #35bda328}",
  ".dtDigit strong{font-size:clamp(16px,3.8vw,24px);line-height:1}.dtDigit small{font-size:clamp(9px,2.4vw,12px);margin-top:5px;color:#8b98a5}",
  ".dtDigit.selected{background:#172342;color:#fff;border-color:#172342;box-shadow:0 0 0 4px #dce3f2}",
  ".dtDigit.selected small{color:#ced7e7}.dtDigit.hot:not(.selected){border-bottom:4px solid #36b9a7}.dtDigit.cold:not(.selected){border-bottom:4px solid #ef6370}",
  ".dtDigit.latest:after{content:'';position:absolute;right:-1px;top:0;width:10px;height:10px;border-radius:50%;background:#ea4f63;box-shadow:0 0 0 3px #fff}",
  ".dtDigit.tickFlash{animation:digitFlash .42s ease-out}",
  "@keyframes digitFlash{0%{transform:scale(1);box-shadow:0 0 0 0 #42d2c270}45%{transform:scale(1.08);box-shadow:0 0 0 9px #42d2c200}100%{transform:scale(1)}}",
  ".dtSectionTitle{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:800;margin:17px 2px 10px}",
  ".dtTradeType{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px;border:1px solid #e9edf0;border-radius:9px;color:#425565;font-size:12px}",
  ".dtDirectionTabs{display:flex;gap:6px}.dtDirectionTabs button{border:1px solid #dfe5ea;border-radius:6px;background:#fff;color:#617081;padding:7px 10px;font-size:11px;font-weight:700;cursor:pointer}.dtDirectionTabs button.active{background:#eaf6f5;border-color:#8bd6c7;color:#168c79}",
  ".dtDigitsPick{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-top:9px}.dtDigitPick{border:0;border-radius:5px;padding:9px 2px;color:#3f5366;background:#f1f3f6;font-weight:700;cursor:pointer}.dtDigitPick.active{background:#1d2845;color:#fff;box-shadow:inset 0 0 0 2px #72c9bc}",
  ".dtControls{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}.dtControl{border:1px solid #e7ebef;border-radius:8px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px}.dtControl label{font-size:10px;color:#8a96a3;display:block}.dtControl strong{display:block;font-size:13px;margin-top:4px}.dtControl input{width:90px;max-width:42%;border:0;outline:0;text-align:right;color:#24394b;font-size:15px;font-weight:800;font-family:inherit}",
  ".dtTradeButtons{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:13px}",
  ".dtTradeButton{min-height:68px;border:0;border-radius:8px;color:#fff;padding:10px 12px;text-align:left;cursor:pointer;font-family:inherit;transition:filter .15s,transform .15s;box-shadow:0 5px 13px #122b4318}",
  ".dtTradeButton:hover:not(:disabled){filter:brightness(1.04);transform:translateY(-1px)}.dtTradeButton:disabled{opacity:.47;cursor:not-allowed}",
  ".dtTradeButton.over{background:#4bbca8}.dtTradeButton.under{background:#e74f57}.dtTradeButton strong{display:block;font-size:14px}.dtTradeButton small{display:block;margin-top:5px;font-size:10px;opacity:.92}",
  ".dtNoBuy{margin-top:12px;border-left:3px solid #efc845;background:#fff9df;padding:9px 10px;border-radius:4px;color:#76601e;font-size:10px;line-height:1.5}",
  ".dtQuote{margin-top:12px;padding:12px;border:1px solid #cbdce9;border-radius:9px;background:#f4f9fc;color:#30495e;font-size:11px;line-height:1.5}.dtQuote strong{font-size:12px}.dtQuoteGrid{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:8px 0}.dtQuoteGrid span{padding:7px;border-radius:6px;background:#fff}.dtConfirm{width:100%;border:0;border-radius:7px;padding:12px;background:#39a979;color:#fff;font-size:13px;font-weight:800;cursor:pointer}.dtConfirm:disabled{opacity:.5;cursor:not-allowed}.dtQuoteBlocked{color:#a75b2c;font-weight:800}.dtDemoUnavailable{margin-top:10px;padding:9px;background:#fff0ef;border:1px solid #ffd1cc;border-radius:7px;color:#8e3532;font-size:11px}",
  ".dtLiveStatus{display:flex;align-items:center;gap:8px;margin:12px 1px 0;color:#718090;font-size:11px}.dtLiveStatus i{width:7px;height:7px;border-radius:50%;background:#43bf7a;box-shadow:0 0 0 3px #e1f6e9}.dtLiveStatus i.off{background:#ef6268;box-shadow:0 0 0 3px #ffebeb}",
  ".dtOpen{margin-top:11px;padding:12px;border-radius:8px;background:#f1f7fb;border:1px solid #dce8ef;color:#3a5368;font-size:11px;animation:openIn .25s ease-out}@keyframes openIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}",
  ".dtResultsHead{display:flex;align-items:center;justify-content:space-between;gap:12px}.dtResultsHead h2{margin:0;font-size:14px}.dtResultsHead button{border:1px solid #dce3e8;border-radius:6px;background:#fff;padding:7px 9px;font-size:10px;color:#647486;cursor:pointer}",
  ".dtSummary{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:14px;text-align:center}.dtSummary div{padding:10px 5px;border-radius:7px;background:#f7f8fa}.dtSummary small{display:block;color:#85919d;font-size:9px}.dtSummary strong{display:block;margin-top:5px;color:#30475b;font-size:14px;font-variant-numeric:tabular-nums}",
  ".dtTrades{margin-top:14px}.dtTradeRow{display:grid;grid-template-columns:1fr 1fr auto;align-items:center;gap:7px;border-top:1px solid #edf0f2;padding:10px 2px;font-size:11px}.dtTradeRow small{display:block;color:#84919e;margin-top:3px}.dtWon{color:#159c70;font-weight:800}.dtLost{color:#dc4d5b;font-weight:800}",
  ".dtFoot{margin:10px 3px;color:#94a0ac;font-size:9px;line-height:1.6}",
  "@media(min-width:760px){.dtMain{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(280px,.8fr);gap:14px;align-items:start}.dtHead{grid-column:1/-1}.dtMarketCard{grid-column:1}.dtTicketCard{grid-column:2;grid-row:2}.dtResultsCard{grid-column:1/-1}.dtDigits{grid-template-columns:repeat(5,minmax(54px,1fr));max-width:470px}.dtDigit{max-width:78px}.dtTradeButtons{gap:12px}.dtNav{justify-content:center}}",
  "@media(max-width:420px){.dtTop{height:54px;padding:0 10px;gap:6px}.dtBrand{font-size:11px;gap:5px}.dtLogo{width:26px;height:26px}.dtMenu{padding:4px}.dtBalance{font-size:10px;gap:5px}.dtNav{height:43px;justify-content:flex-start}.dtNav a{font-size:11px;padding:0 12px}.dtMain{width:calc(100% - 18px);margin:13px auto}.dtCard{padding:12px}.dtHead h1{font-size:18px}.dtMarket{padding:9px}.dtDigits{gap:6px}.dtDigit{min-width:0}.dtSummary{gap:5px}.dtSummary strong{font-size:12px}}",
  ".digitTrader.embedded{min-height:0;background:transparent;color:#e8f2ff;padding:0;font-family:Arial,Helvetica,sans-serif}",
  ".digitTrader.embedded .dtMain{width:100%;margin:0;gap:12px}",
  ".digitTrader.embedded .dtHead{display:none}",
  ".digitTrader.embedded .dtCard{background:linear-gradient(145deg,#101d2e,#0a1524);border-color:#2a405b;border-radius:12px;box-shadow:0 12px 32px #0004;color:#e8f2ff}",
  ".digitTrader.embedded .dtMarket{background:#091421;border-color:#283d56;color:#e8f2ff}",
  ".digitTrader.embedded .dtMarketName strong,.digitTrader.embedded .dtSectionTitle,.digitTrader.embedded .dtResultsHead h2{color:#f3f8ff}",
  ".digitTrader.embedded .dtMarketName small,.digitTrader.embedded .dtFoot,.digitTrader.embedded .dtStatsLabel span{color:#93a8bf}",
  ".digitTrader.embedded .dtDigit{background:#0c1929;border-color:#263c55;color:#e2edfa}",
  ".digitTrader.embedded .dtDigit.selected{background:#142742;border-color:#33dce7;box-shadow:0 0 0 3px #0a5362}",
  ".digitTrader.embedded .dtDigit.selected small{color:#cae4f8}",
  ".digitTrader.embedded .dtTradeType,.digitTrader.embedded .dtControl{background:#091421;border-color:#283d56;color:#c5d5e8}",
  ".digitTrader.embedded .dtDirectionTabs button,.digitTrader.embedded .dtResultsHead button{background:#102137;border-color:#2d4a63;color:#b9cee2}",
  ".digitTrader.embedded .dtDirectionTabs button.active{background:#083d3d;border-color:#28d9c4;color:#8dffe6}",
  ".digitTrader.embedded .dtControl strong{color:#f1f7ff}",
  ".digitTrader.embedded .dtControl input{background:transparent;color:#f1f7ff}",
  ".digitTrader.embedded .dtSummary div,.digitTrader.embedded .dtTradeRow{background:#0a1727;border-color:#21374f}",
  ".digitTrader.embedded .dtSummary strong,.digitTrader.embedded .dtTradeRow{color:#dceafa}",
  ".digitTrader.embedded .dtQuote{background:#0b1a2a;border-color:#31516d;color:#d8e8f5}",
  ".digitTrader.embedded .dtQuoteGrid span{background:#10243a}",
  ".digitTrader.embedded .dtOpen{background:#0a2630;border-color:#1d5962;color:#d4f7f2}",
  ".digitTrader.embedded .dtDemoUnavailable{background:#321923;border-color:#82424d;color:#ffdadd}",
  ".digitTrader.embedded .dtMarketCard{grid-column:2;grid-row:1}",
  ".digitTrader.embedded .dtTicketCard{grid-column:3;grid-row:1}",
  ".digitTrader.embedded .dtResultsCard{grid-column:1;grid-row:1}",
  ".dtPriceChart{height:170px;margin:10px 0 16px;position:relative;overflow:hidden;border:1px solid #223b55;border-radius:9px;background:linear-gradient(180deg,#071321,#0a1b2b)}",
  ".dtPriceChart:before{content:'';position:absolute;inset:0;background-image:linear-gradient(#72a8d014 1px,transparent 1px),linear-gradient(90deg,#72a8d014 1px,transparent 1px);background-size:100% 25%,12.5% 100%}",
  ".dtPriceChart svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}",
  ".dtPriceChart polyline{fill:none;stroke:#f5fbff;stroke-width:2.3;vector-effect:non-scaling-stroke;filter:drop-shadow(0 0 4px #5ceaff88)}",
  ".dtPriceChart .dtChartGuide{stroke:#23d7bf;stroke-width:1;stroke-dasharray:4 5;opacity:.7}",
  ".dtChartLabel{position:absolute;left:10px;top:8px;z-index:2;color:#9bb2c9;font-size:10px}",
  ".dtChartPrice{position:absolute;right:8px;top:8px;z-index:2;color:#ecfaff;font-size:12px;font-weight:800;font-variant-numeric:tabular-nums}",
  "@media(max-width:900px){.digitTrader.embedded .dtMain{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,.85fr)}.digitTrader.embedded .dtMarketCard{grid-column:1;grid-row:1}.digitTrader.embedded .dtTicketCard{grid-column:2;grid-row:1}.digitTrader.embedded .dtResultsCard{grid-column:1/-1;grid-row:2}}",
  "@media(max-width:620px){.digitTrader.embedded .dtMain{display:flex;flex-direction:column}.digitTrader.embedded .dtCard{margin-bottom:10px}.digitTrader.embedded .dtMarketCard{order:1}.digitTrader.embedded .dtTicketCard{order:2}.digitTrader.embedded .dtResultsCard{order:3}.dtPriceChart{height:145px}}",
  "@media(prefers-reduced-motion:reduce){.dtDigit,.dtOpen,.dtDigit.tickFlash{animation:none!important;transition:none!important}}",
].join("\n");

export default function ManualPaperTicket({ embedded = false }: { embedded?: boolean }) {
  const [market, setMarket] = useState("1HZ100V");
  const [stakeText, setStakeText] = useState("2");
  const [barrier, setBarrier] = useState(8);
  const [direction, setDirection] = useState<Direction>("OVER");
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState("Connecting to public Deriv market data…");
  const [connected, setConnected] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [pipSize, setPipSize] = useState(2);
  const [latestDigit, setLatestDigit] = useState<number | null>(null);
  const [flashDigit, setFlashDigit] = useState<number | null>(null);
  const [digitHistory, setDigitHistory] = useState<number[]>([]);
  const [priceHistory, setPriceHistory] = useState<number[]>([]);
  const [snapshot, setSnapshot] = useState<DemoSnapshot | null>(null);
  const [demoLoading, setDemoLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [quotePreview, setQuotePreview] = useState<QuotePreview | null>(null);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const flashTimer = useRef<number | null>(null);

  useEffect(() => {
    let mounted = true;
    let opened = false;
    setConnected(false);
    setPrice(null);
    setLatestDigit(null);
    setDigitHistory([]);
    setStatus("Connecting to the live public tick feed…");

    const ws = new WebSocket(WS_URL);
    const timeout = window.setTimeout(() => {
      if (mounted && !opened) {
        setStatus("Market feed connection timed out. Tap reconnect to try again.");
        ws.close();
      }
    }, 12_000);

    ws.onopen = () => {
      if (!mounted) return;
      opened = true;
      window.clearTimeout(timeout);
      ws.send(JSON.stringify({ ticks: market, subscribe: 1 }));
      setConnected(true);
      setStatus("Live market feed connected · awaiting the signed-in Demo account.");
    };

    ws.onmessage = event => {
      if (!mounted) return;
      let message: any;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.error) {
        setStatus("Market feed error: " + String(message.error.message || message.error.code || "Unknown error"));
        ws.close();
        return;
      }
      if (message.msg_type !== "tick" || !message.tick ||
          (message.tick.symbol && message.tick.symbol !== market)) return;
      const nextPrice = Number(message.tick.quote);
      const nextPip = Number(message.tick.pip_size);
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) return;
      const precision = Number.isInteger(nextPip) && nextPip >= 0 && nextPip <= 10 ? nextPip : 2;
      const digit = lastDigit(nextPrice, precision);
      if (digit === null) return;
      setPrice(nextPrice);
      setPriceHistory(previous => [...previous, nextPrice].slice(-72));
      setPipSize(precision);
      setLatestDigit(digit);
      setFlashDigit(digit);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlashDigit(null), 450);
      setDigitHistory(previous => [digit, ...previous].slice(0, HISTORY_SIZE));

    };

    ws.onerror = () => {
      if (mounted) setStatus("Market feed error. Tap reconnect to try again.");
    };
    ws.onclose = () => {
      if (!mounted) return;
      setConnected(false);
      setStatus(previous => previous.includes("error") || previous.includes("timed out")
        ? previous
        : "Public feed disconnected. Tap reconnect to try again.");
    };

    return () => {
      mounted = false;
      window.clearTimeout(timeout);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
    };
  }, [market, retry]);

  async function refreshDemo() {
    setDemoLoading(true);
    try {
      const response = await fetch("/api/deriv/demo/manual-digit", { cache: "no-store" });
      const data = await response.json();
      setSnapshot(data);
      if (!response.ok || data.enabled !== true) setActionError(data.reason || data.error || "Connect a verified Deriv Demo USD account to continue.");
      else setActionError("");
    } catch {
      setActionError("Could not check the linked Deriv Demo account.");
    } finally {
      setDemoLoading(false);
    }
  }

  useEffect(() => { void refreshDemo(); }, []);

  useEffect(() => {
    const current = snapshot?.activeOrder;
    if (!current || !["reserved", "open", "buy_unknown"].includes(current.status)) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch("/api/deriv/demo/manual-digit", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "status", orderId: current.id }), cache: "no-store",
        });
        const data = await response.json();
        if (!cancelled) await refreshDemo();
        if (!cancelled && data.status === "settled") setActionMessage(`Deriv confirmed settlement. Demo P/L: ${Number(data.profit || 0).toFixed(2)} USD.`);
      } catch { /* Keep pending tickets visible until the next reconciliation poll. */ }
    };
    void poll();
    const timer = window.setInterval(poll, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [snapshot?.activeOrder?.id, snapshot?.activeOrder?.status]);

  async function requestQuote(nextDirection: Direction) {
    setDirection(nextDirection);
    setQuotePreview(null);
    setActionMessage("");
    setActionError("");
    setBusy(true);
    try {
      const response = await fetch("/api/deriv/demo/manual-digit", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "quote", marketSymbol: market, direction: nextDirection, barrier, stake: Number(stakeText) }),
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok || data.success !== true) throw new Error(data.error || data.code || "Demo quote request failed.");
      setQuotePreview(data);
      setActionMessage(data.purchaseEnabled ? "Fresh Demo quote received. Review it, then confirm below." : "Market flow or validation check blocked purchase. No purchase was sent.");
      await refreshDemo();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Demo quote request failed.");
    } finally { setBusy(false); }
  }

  async function confirmPurchase() {
    if (!quotePreview?.purchaseEnabled) return;
    setBusy(true); setActionError(""); setActionMessage("");
    try {
      const response = await fetch("/api/deriv/demo/manual-digit", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "buy", orderId: quotePreview.orderId, confirmDemoPurchase: true }),
        cache: "no-store",
      });
      const data = await response.json();
      await refreshDemo();
      if (response.status === 202 || data.status === "buy_unknown") {
        setActionMessage("Purchase result is being reconciled with Deriv. Do not submit another purchase.");
      } else if (!response.ok || data.success !== true) {
        throw new Error(data.error || data.message || data.code || "Demo purchase was not placed.");
      } else {
        setActionMessage(data.status === "settled"
          ? `Deriv confirmed settlement. Demo P/L: ${Number(data.profit || 0).toFixed(2)} USD.`
          : "Deriv confirmed the Demo purchase. Contract is pending settlement.");
      }
      setQuotePreview(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Demo purchase could not be confirmed.");
    } finally { setBusy(false); }
  }

  const counts = useMemo(() => Array.from({ length: 10 }, (_, digit) =>
    digitHistory.filter(value => value === digit).length,
  ), [digitHistory]);
  const trades = snapshot?.orders || [];
  const settledTrades = trades.filter(trade => ["won", "lost", "sold"].includes(trade.status));
  const sessionProfit = settledTrades.reduce((sum, trade) => sum + Number(trade.profit || 0), 0);
  const active = snapshot?.activeOrder || null;
  const activeBlocksNewQuote = Boolean(active && active.status !== "quoted");
  const locked = !connected || price === null || busy || demoLoading || snapshot?.enabled !== true || activeBlocksNewQuote;
  const selectedMarket = MARKETS.find(item => item.symbol === market) || MARKETS[0];
  const chartPoints = useMemo(() => {
    if (priceHistory.length < 2) return "";
    const low = Math.min(...priceHistory);
    const high = Math.max(...priceHistory);
    const span = high - low || Math.max(Math.abs(low) * 0.00001, 0.0001);
    return priceHistory.map((value, index) => `${(index / (priceHistory.length - 1)) * 100},${92 - ((value - low) / span) * 78}`).join(" ");
  }, [priceHistory]);

  return (
    <div className={`digitTrader${embedded ? " embedded" : ""}`}>
      <style jsx global>{CSS}</style>
      {!embedded && <header className="dtTop">
        <Link className="dtBrand" href="/" aria-label="Trade Scheme FX home">
          <span className="dtLogo" aria-hidden="true">✦</span>
          <span>TRADE SCHEME <b>FX</b></span>
        </Link>
        <button className="dtMenu" type="button" aria-label="Workspace menu">☰</button>
        <div className="dtBalance" aria-label="Linked Deriv Demo balance">
          <i className="dtDemoDot" />
          <span>{snapshot?.account ? `DEMO · USD ${Number(snapshot.account.balance).toFixed(2)}` : "DEMO · NOT LINKED"}</span>
        </div>
      </header>}

      {!embedded && <nav className="dtNav" aria-label="Trading workspace">
        <Link href="/bots">◈ Quick Bot</Link>
        <Link href="/bulk-trader">▱ Bulk Trader</Link>
        <Link href="/manual-trader" aria-current="page">▣ Manual Trader</Link>
        <Link href="/copy-trading">◉ Copy Trading</Link>
      </nav>}

      <main className="dtMain">
        <div className="dtHead">
          <div>
            <h1>Manual Trader</h1>
            <p>Adaptive digit flow · one-tick Deriv Demo tickets</p>
          </div>
          <span className="dtPaperBadge"><i className="dtDemoDot" /> VIRTUAL DEMO ONLY</span>
        </div>

        <section className="dtCard dtMarketCard" aria-label="Market and live digit statistics">
          <div className="dtMarket">
            <div className="dtMarketName">
              <span className="dtMarketIcon" aria-hidden="true">⌁</span>
              <div>
                <strong>{selectedMarket.name}</strong>
                <small>{formatPrice(price, pipSize)} · {latestDigit === null ? "—" : "last digit " + latestDigit}</small>
              </div>
            </div>
            <select
              className="dtSelect"
              aria-label="Select market"
              disabled={busy || Boolean(active && active.status !== "quoted")}
              value={market}
              onChange={event => setMarket(event.target.value)}
            >
              {MARKETS.map(item => <option key={item.symbol} value={item.symbol}>{item.name}</option>)}
            </select>
          </div>

          <div className="dtPriceChart" role="img" aria-label={connected ? `${selectedMarket.name} live price chart` : "Waiting for live market prices"}>
            <span className="dtChartLabel">LIVE DERIV MARKET · {selectedMarket.symbol}</span>
            <span className="dtChartPrice">{formatPrice(price, pipSize)}</span>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <line className="dtChartGuide" x1="0" x2="100" y1="55" y2="55"/>
              {chartPoints && <polyline points={chartPoints}/>}
            </svg>
          </div>

          <div className="dtStatsLabel">
            <strong>Last digit statistics</strong>
            <span>{digitHistory.length} / {HISTORY_SIZE} observed ticks</span>
          </div>
          <div className="dtDigits" role="group" aria-label="Select prediction digit">
            {counts.map((count, digit) => {
              const percentage = digitHistory.length ? (count / digitHistory.length) * 100 : null;
              const tone = percentage === null ? "" : percentage >= 13 ? "hot" : percentage <= 7 ? "cold" : "";
              const isSelected = barrier === digit;
              const isLatest = latestDigit === digit;
              return (
                <button
                  key={digit}
                  type="button"
                  className={[
                    "dtDigit",
                    tone,
                    isSelected ? "selected" : "",
                    isLatest ? "latest" : "",
                    flashDigit === digit ? "tickFlash" : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => setBarrier(digit)}
                  aria-pressed={isSelected}
                  aria-label={"Digit " + digit + (percentage === null ? ", no observations yet" : ", " + percentage.toFixed(1) + " percent observed")}
                >
                  <strong>{digit}</strong>
                  <small>{percentage === null ? "—" : percentage.toFixed(1) + "%"}</small>
                </button>
              );
            })}
          </div>
          <p className="dtFoot">Percentages describe only the recent public tick sample. They are historical observations, not a prediction or win probability.</p>
        </section>

        <section className="dtCard dtTicketCard" aria-label="Demo trade ticket">
          <div className="dtSectionTitle"><span aria-hidden="true">↗</span> Over / Under</div>
          <div className="dtTradeType">
            <span>Contract type</span>
            <div className="dtDirectionTabs">
              <button type="button" className={direction === "OVER" ? "active" : ""} onClick={() => setDirection("OVER")} aria-pressed={direction === "OVER"}>Over</button>
              <button type="button" className={direction === "UNDER" ? "active" : ""} onClick={() => setDirection("UNDER")} aria-pressed={direction === "UNDER"}>Under</button>
            </div>
          </div>
          <div className="dtDigitsPick" role="group" aria-label="Barrier digit">
            {Array.from({ length: 10 }, (_, digit) => (
              <button type="button" key={digit} className={"dtDigitPick" + (barrier === digit ? " active" : "")}
                onClick={() => setBarrier(digit)} aria-pressed={barrier === digit}>{digit}</button>
            ))}
          </div>

          <div className="dtControls">
            <div className="dtControl">
              <div><label>Duration</label><strong>1 tick</strong></div>
              <span aria-hidden="true">⌄</span>
            </div>
            <div className="dtControl">
              <div><label>Demo stake · USD</label><strong>Deriv quote required</strong></div>
              <input aria-label="Demo stake in USD" inputMode="decimal" type="number" min={MIN_STAKE} max={MAX_STAKE} step="0.01"
                value={stakeText} disabled={busy || active !== null} onChange={event => setStakeText(event.target.value)} />
            </div>
          </div>

          <div className="dtTradeButtons">
            <button type="button" className="dtTradeButton over" disabled={locked} onClick={() => void requestQuote("OVER")}>
              <strong>↑ Get Demo Over {barrier} quote</strong>
              <small>1 tick · fresh quote · explicit confirmation</small>
            </button>
            <button type="button" className="dtTradeButton under" disabled={locked} onClick={() => void requestQuote("UNDER")}>
              <strong>↓ Get Demo Under {barrier} quote</strong>
              <small>1 tick · fresh quote · explicit confirmation</small>
            </button>
          </div>
          <div className="dtNoBuy"><strong>DERIV DEMO ONLY.</strong> Live account purchases are disabled. A fresh quote, adaptive flow check, validated settled-trade edge, risk reservation, and your separate confirmation are required.</div>
          <div className="dtLiveStatus" role="status"><i className={connected ? "" : "off"} />{status}</div>
          {actionError && <div className="dtDemoUnavailable" role="alert">{actionError}</div>}
          {actionMessage && <div className="dtOpen" role="status">{actionMessage}</div>}
          {quotePreview && <div className="dtQuote" role="region" aria-label="Fresh Deriv Demo quote">
            <strong>{quotePreview.purchaseEnabled ? "Review fresh Demo quote" : "Quote blocked by safety checks"}</strong>
            <div className="dtQuoteGrid">
              <span>Ask price<br /><b>{quotePreview.quote.askPrice.toFixed(2)} USD</b></span>
              <span>Potential payout<br /><b>{quotePreview.quote.payout.toFixed(2)} USD</b></span>
              <span>Adaptive flow<br /><b>{quotePreview.gate.allowed ? "Open" : "Blocked"}</b></span>
              <span>Settled evidence<br /><b>{quotePreview.edge.sampleSize ?? 0} observations</b></span>
            </div>
            {Number.isFinite(quotePreview.gate.shortRate) && <div>Adaptive flow now: short {((quotePreview.gate.shortRate || 0) * 100).toFixed(1)}% · medium {((quotePreview.gate.mediumRate || 0) * 100).toFixed(1)}% · 300 tick {((quotePreview.gate.longRate || 0) * 100).toFixed(1)}% · changing threshold {((quotePreview.gate.threshold || 0) * 100).toFixed(1)}%.</div>}
            {!quotePreview.purchaseEnabled && <div className="dtQuoteBlocked">{quotePreview.edge.status || quotePreview.reason || "Entry checks did not authorize a purchase."} · no purchase sent</div>}
            <p>{quotePreview.quote.longcode}</p>
            {quotePreview.purchaseEnabled && <button type="button" className="dtConfirm" disabled={busy || !active || active.id !== quotePreview.orderId || active.status !== "quoted"} onClick={() => void confirmPurchase()}>Confirm ${quotePreview.quote.stake.toFixed(2)} Demo purchase</button>}
          </div>}
          {active && <div className="dtOpen" role="status">{active.status.toUpperCase()} · {active.contract_type} {active.barrier} · age {Math.max(0, Math.floor((Date.now() - new Date(active.buy_requested_at || active.created_at).getTime()) / 1000))}s · {active.pending_reason || "Awaiting Deriv reconciliation."} · {active.reconciliation_status || "status pending"}</div>}
        </section>

        <section className="dtCard dtResultsCard" aria-label="Paper session results">
          <div className="dtResultsHead">
            <h2>Deriv Demo transactions</h2>
            <button type="button" onClick={() => void refreshDemo()} disabled={busy || demoLoading}>Refresh</button>
          </div>
          <div className="dtSummary">
            <div><small>Settled Demo P/L</small><strong>{sessionProfit > 0 ? "+" : ""}{sessionProfit.toFixed(2)} USD</strong></div>
            <div><small>Daily loss limit</small><strong>{Number(snapshot?.risk?.dailyLoss || 0).toFixed(2)} / {Number(snapshot?.risk?.dailyLossLimit || 20).toFixed(2)} USD</strong></div>
            <div><small>Confirmed trades</small><strong>{snapshot?.risk?.confirmedTrades || 0} / {snapshot?.risk?.tradeLimit || 20}</strong></div>
          </div>
          <div className="dtTrades">
            {trades.length === 0 ? <p className="dtFoot">No Deriv Demo tickets recorded yet.</p> : trades.map(trade => (
              <div className="dtTradeRow" key={trade.id}>
                <div><strong>{trade.contract_type} {trade.barrier}</strong><small>{new Date(trade.created_at).toLocaleTimeString()} · {trade.market_symbol}</small></div>
                <div>{trade.status.toUpperCase()}<small>{["quoted", "reserved", "buy_unknown", "open"].includes(trade.status) ? `age ${Math.max(0, Math.floor((Date.now() - new Date(trade.buy_requested_at || trade.created_at).getTime()) / 1000))}s · ` : ""}{trade.pending_reason || trade.reconciliation_status || ""} · {trade.reconciliation_status || "not applicable"}</small></div>
                <div className={trade.status === "won" ? "dtWon" : trade.status === "lost" ? "dtLost" : ""}>{trade.profit == null ? `USD ${Number(trade.ask_price || trade.stake).toFixed(2)}` : `${Number(trade.profit) > 0 ? "+" : ""}${Number(trade.profit).toFixed(2)} USD`}<small>{trade.status === "open" || trade.status === "buy_unknown" ? "PENDING" : trade.status.toUpperCase()}</small></div>
              </div>
            ))}
          </div>
        </section>

        <p className="dtFoot">Recent digit frequency is descriptive only. The adaptive flow gate tracks current market conditions but does not guarantee profit. Purchases use only a linked Deriv Demo USD account.</p>
      </main>
    </div>
  );
}
