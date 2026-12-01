"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

type Direction = "OVER" | "UNDER";
type Market = { symbol: string; name: string };
type PaperPosition = {
  id: number;
  market: string;
  direction: Direction;
  barrier: number;
  stake: number;
  entry: number;
  entryDigit: number;
  ticksRemaining: number;
  createdAt: number;
};
type PaperResult = PaperPosition & {
  exit: number;
  exitDigit: number;
  profit: number;
  won: boolean;
  closedAt: number;
};

const MARKETS: Market[] = [
  { symbol: "1HZ25V", name: "Volatility 25 (1s) Index" },
  { symbol: "1HZ50V", name: "Volatility 50 (1s) Index" },
  { symbol: "1HZ75V", name: "Volatility 75 (1s) Index" },
  { symbol: "1HZ100V", name: "Volatility 100 (1s) Index" },
  { symbol: "R_25", name: "Volatility 25 Index" },
  { symbol: "R_100", name: "Volatility 100 Index" },
];
const WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const MAX_SESSION_LOSS = 20;
const MAX_SESSION_TRADES = 20;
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
  ".dtLiveStatus{display:flex;align-items:center;gap:8px;margin:12px 1px 0;color:#718090;font-size:11px}.dtLiveStatus i{width:7px;height:7px;border-radius:50%;background:#43bf7a;box-shadow:0 0 0 3px #e1f6e9}.dtLiveStatus i.off{background:#ef6268;box-shadow:0 0 0 3px #ffebeb}",
  ".dtOpen{margin-top:11px;padding:12px;border-radius:8px;background:#f1f7fb;border:1px solid #dce8ef;color:#3a5368;font-size:11px;animation:openIn .25s ease-out}@keyframes openIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}",
  ".dtResultsHead{display:flex;align-items:center;justify-content:space-between;gap:12px}.dtResultsHead h2{margin:0;font-size:14px}.dtResultsHead button{border:1px solid #dce3e8;border-radius:6px;background:#fff;padding:7px 9px;font-size:10px;color:#647486;cursor:pointer}",
  ".dtSummary{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:14px;text-align:center}.dtSummary div{padding:10px 5px;border-radius:7px;background:#f7f8fa}.dtSummary small{display:block;color:#85919d;font-size:9px}.dtSummary strong{display:block;margin-top:5px;color:#30475b;font-size:14px;font-variant-numeric:tabular-nums}",
  ".dtTrades{margin-top:14px}.dtTradeRow{display:grid;grid-template-columns:1fr 1fr auto;align-items:center;gap:7px;border-top:1px solid #edf0f2;padding:10px 2px;font-size:11px}.dtTradeRow small{display:block;color:#84919e;margin-top:3px}.dtWon{color:#159c70;font-weight:800}.dtLost{color:#dc4d5b;font-weight:800}",
  ".dtFoot{margin:10px 3px;color:#94a0ac;font-size:9px;line-height:1.6}",
  "@media(min-width:760px){.dtMain{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(280px,.8fr);gap:14px;align-items:start}.dtHead{grid-column:1/-1}.dtMarketCard{grid-column:1}.dtTicketCard{grid-column:2;grid-row:2}.dtResultsCard{grid-column:1/-1}.dtDigits{grid-template-columns:repeat(5,minmax(54px,1fr));max-width:470px}.dtDigit{max-width:78px}.dtTradeButtons{gap:12px}.dtNav{justify-content:center}}",
  "@media(max-width:420px){.dtTop{height:54px;padding:0 10px;gap:6px}.dtBrand{font-size:11px;gap:5px}.dtLogo{width:26px;height:26px}.dtMenu{padding:4px}.dtBalance{font-size:10px;gap:5px}.dtNav{height:43px;justify-content:flex-start}.dtNav a{font-size:11px;padding:0 12px}.dtMain{width:calc(100% - 18px);margin:13px auto}.dtCard{padding:12px}.dtHead h1{font-size:18px}.dtMarket{padding:9px}.dtDigits{gap:6px}.dtDigit{min-width:0}.dtSummary{gap:5px}.dtSummary strong{font-size:12px}}",
  "@media(prefers-reduced-motion:reduce){.dtDigit,.dtOpen,.dtDigit.tickFlash{animation:none!important;transition:none!important}}",
].join("\n");

export default function ManualPaperTicket() {
  const [market, setMarket] = useState("1HZ25V");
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
  const [active, setActive] = useState<PaperPosition | null>(null);
  const [trades, setTrades] = useState<PaperResult[]>([]);
  const lastPrice = useRef<number | null>(null);
  const lastDigitRef = useRef<number | null>(null);
  const position = useRef<PaperPosition | null>(null);
  const nextId = useRef(1);
  const risk = useRef({ losses: 0, trades: 0 });
  const flashTimer = useRef<number | null>(null);

  useEffect(() => {
    let mounted = true;
    let opened = false;
    setConnected(false);
    setPrice(null);
    setLatestDigit(null);
    setDigitHistory([]);
    lastPrice.current = null;
    lastDigitRef.current = null;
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
      setStatus("Live public feed connected · paper practice only.");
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
      lastPrice.current = nextPrice;
      lastDigitRef.current = digit;
      setPrice(nextPrice);
      setPipSize(precision);
      setLatestDigit(digit);
      setFlashDigit(digit);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlashDigit(null), 450);
      setDigitHistory(previous => [digit, ...previous].slice(0, HISTORY_SIZE));

      const openPosition = position.current;
      if (!openPosition) return;
      const won = openPosition.direction === "OVER"
        ? digit > openPosition.barrier
        : digit < openPosition.barrier;
      const profit = won ? openPosition.stake : -openPosition.stake;
      const result: PaperResult = {
        ...openPosition,
        ticksRemaining: 0,
        exit: nextPrice,
        exitDigit: digit,
        won,
        profit,
        closedAt: Date.now(),
      };
      risk.current.trades += 1;
      if (profit < 0) risk.current.losses += -profit;
      position.current = null;
      setActive(null);
      setTrades(previous => [result, ...previous].slice(0, MAX_SESSION_TRADES));
      setStatus(
        "Paper ticket settled · closing digit " + digit +
        (won ? " met the selected rule." : " did not meet the selected rule.") +
        " No Deriv purchase was sent.",
      );
    };

    ws.onerror = () => {
      if (mounted) setStatus("Market feed error. Tap reconnect to try again.");
    };
    ws.onclose = () => {
      if (!mounted) return;
      setConnected(false);
      if (position.current) {
        position.current = null;
        setActive(null);
        setStatus("Feed disconnected; the open paper ticket was canceled and was not scored.");
      } else {
        setStatus(previous => previous.includes("error") || previous.includes("timed out")
          ? previous
          : "Public feed disconnected. Tap reconnect to try again.");
      }
    };

    return () => {
      mounted = false;
      window.clearTimeout(timeout);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
    };
  }, [market, retry]);

  function openPaper(nextDirection: Direction) {
    const stake = Number(stakeText);
    if (!connected || lastPrice.current === null || lastDigitRef.current === null || position.current !== null) {
      setStatus("Wait for a current tick and an available paper ticket.");
      return;
    }
    if (!Number.isFinite(stake) || stake < MIN_STAKE || stake > MAX_STAKE) {
      setStatus("Choose a paper stake between 0.35 and 10 USD.");
      return;
    }
    if (risk.current.losses + stake > MAX_SESSION_LOSS || risk.current.trades >= MAX_SESSION_TRADES) {
      setStatus("Paper session guardrail reached. Reset the practice session to continue.");
      return;
    }
    const opened: PaperPosition = {
      id: nextId.current++,
      market,
      direction: nextDirection,
      barrier,
      stake,
      entry: lastPrice.current,
      entryDigit: lastDigitRef.current,
      ticksRemaining: 1,
      createdAt: Date.now(),
    };
    position.current = opened;
    setActive(opened);
    setStatus(
      "Paper " + nextDirection + " ticket opened · waiting for the next tick. " +
      "No Deriv purchase was sent.",
    );
  }

  function resetSession() {
    if (position.current) {
      setStatus("Wait for the open paper ticket to settle before resetting.");
      return;
    }
    risk.current = { losses: 0, trades: 0 };
    setTrades([]);
    setStatus("Paper session reset. This did not affect any Deriv account.");
  }

  const counts = useMemo(() => Array.from({ length: 10 }, (_, digit) =>
    digitHistory.filter(value => value === digit).length,
  ), [digitHistory]);
  const sessionProfit = trades.reduce((sum, trade) => sum + trade.profit, 0);
  const locked = !connected || price === null || active !== null ||
    risk.current.losses >= MAX_SESSION_LOSS || risk.current.trades >= MAX_SESSION_TRADES;
  const selectedMarket = MARKETS.find(item => item.symbol === market) || MARKETS[0];

  return (
    <div className="digitTrader">
      <style jsx global>{CSS}</style>
      <header className="dtTop">
        <Link className="dtBrand" href="/" aria-label="Trade Scheme FX home">
          <span className="dtLogo" aria-hidden="true">✦</span>
          <span>TRADE SCHEME <b>FX</b></span>
        </Link>
        <button className="dtMenu" type="button" aria-label="Workspace menu">☰</button>
        <div className="dtBalance" aria-label="Demo paper mode">
          <i className="dtDemoDot" />
          <span>PRACTICE · USD</span>
        </div>
      </header>

      <nav className="dtNav" aria-label="Trading workspace">
        <Link href="/bots">◈ Quick Bot</Link>
        <Link href="/bulk-trader">▱ Bulk Trader</Link>
        <Link href="/manual-trader" aria-current="page">▣ Manual Trader</Link>
        <Link href="/copy-trading">◉ Copy Trading</Link>
      </nav>

      <main className="dtMain">
        <div className="dtHead">
          <div>
            <h1>Manual Trader</h1>
            <p>Live digit flow · one-tick paper practice</p>
          </div>
          <span className="dtPaperBadge"><i className="dtDemoDot" /> DEMO PRACTICE ONLY</span>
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
              disabled={active !== null}
              value={market}
              onChange={event => setMarket(event.target.value)}
            >
              {MARKETS.map(item => <option key={item.symbol} value={item.symbol}>{item.name}</option>)}
            </select>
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

        <section className="dtCard dtTicketCard" aria-label="Paper trade ticket">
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
              <div><label>Virtual stake · USD</label><strong>Local paper only</strong></div>
              <input aria-label="Virtual paper stake in USD" inputMode="decimal" type="number" min={MIN_STAKE} max={MAX_STAKE} step="0.01"
                value={stakeText} disabled={active !== null} onChange={event => setStakeText(event.target.value)} />
            </div>
          </div>

          <div className="dtTradeButtons">
            <button type="button" className="dtTradeButton over" disabled={locked} onClick={() => openPaper("OVER")}>
              <strong>↑ Practice Over {barrier}</strong>
              <small>Next digit greater than {barrier}</small>
            </button>
            <button type="button" className="dtTradeButton under" disabled={locked} onClick={() => openPaper("UNDER")}>
              <strong>↓ Practice Under {barrier}</strong>
              <small>Next digit less than {barrier}</small>
            </button>
          </div>
          <div className="dtNoBuy"><strong>NO BROKER PURCHASES.</strong> These buttons settle a local paper exercise from the next public tick. They do not use your Deriv balance.</div>
          <div className="dtLiveStatus" role="status"><i className={connected ? "" : "off"} />{status}</div>
          {active && <div className="dtOpen" role="status">PAPER TICKET OPEN · {active.direction} {active.barrier} · entry digit {active.entryDigit} · waiting for the next tick</div>}
        </section>

        <section className="dtCard dtResultsCard" aria-label="Paper session results">
          <div className="dtResultsHead">
            <h2>Session results</h2>
            <button type="button" onClick={resetSession} disabled={active !== null}>Reset practice</button>
          </div>
          <div className="dtSummary">
            <div><small>Paper P/L</small><strong>{sessionProfit > 0 ? "+" : ""}{sessionProfit.toFixed(2)} USD</strong></div>
            <div><small>Won / lost</small><strong>{trades.filter(trade => trade.won).length} / {trades.filter(trade => !trade.won).length}</strong></div>
            <div><small>Practice trades</small><strong>{risk.current.trades} / {MAX_SESSION_TRADES}</strong></div>
          </div>
          <div className="dtTrades">
            {trades.length === 0 ? <p className="dtFoot">No paper tickets settled in this browser session.</p> : trades.map(trade => (
              <div className="dtTradeRow" key={trade.id}>
                <div><strong>{trade.direction} {trade.barrier}</strong><small>{new Date(trade.closedAt).toLocaleTimeString()} · {trade.market}</small></div>
                <div>digit {trade.entryDigit} → {trade.exitDigit}<small>{formatPrice(trade.entry, pipSize)} → {formatPrice(trade.exit, pipSize)}</small></div>
                <div className={trade.won ? "dtWon" : "dtLost"}>{trade.won ? "PAPER WIN" : "PAPER LOSS"}<small>{trade.profit > 0 ? "+" : ""}{trade.profit.toFixed(2)}</small></div>
              </div>
            ))}
          </div>
        </section>

        <p className="dtFoot">Recent digit frequency is descriptive only. This practice screen does not place or confirm Deriv contracts and does not represent a broker quote, payout, or account balance.</p>
      </main>
    </div>
  );
}
