"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./trader-chart.module.css";

export const PUBLIC_TICK_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
export const OPEN_POSITION_STATES = ["open", "buy_unknown"];
export const CLOSED_POSITION_STATES = ["won", "lost", "sold"];

export function TraderChart({ prices, status, precision = 2 }: {
  prices: number[];
  status: string;
  precision?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = prices.at(-1);
  const label = latest === undefined ? "—" : latest.toLocaleString("en-US", {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    function draw() {
      if (!element) return;
      const { width, height } = element.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      const ctx = element.getContext("2d");
      if (!ctx || width < 1 || height < 1) return;
      ctx.scale(scale, scale);
      const bottom = height - 24;
      ctx.strokeStyle = "#24324a";
      ctx.lineWidth = 1;
      for (let line = 0; line < 5; line++) {
        const y = 24 + line * (bottom - 24) / 4;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      if (latest === undefined) return;
      const min = Math.min(...prices);
      const range = Math.max(...prices) - min;
      const project = (value: number) => range ? bottom - (value - min) / range * (bottom - 24) : height / 2;
      const end = width - 24;
      const spacing = (end - 12) / 59;
      const start = end - (prices.length - 1) * spacing;
      ctx.beginPath();
      ctx.moveTo(start, project(prices[0]));
      prices.forEach((value, index) => ctx.lineTo(start + index * spacing, project(value)));
      ctx.strokeStyle = "#6be8cd";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(end, project(latest), 4, 0, Math.PI * 2);
      ctx.fillStyle = "#99ffe4";
      ctx.fill();
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [latest, prices]);

  return <figure className={styles.chart}>
    <figcaption><span>Market ticks · {status}</span><strong>{label}</strong></figcaption>
    <canvas ref={canvas} role="img" aria-label={`Recent market tick prices. Latest price ${label}.`} />
  </figure>;
}

export function PublicTraderChart({ market }: { market: string }) {
  const [feed, setFeed] = useState<{ market: string; prices: number[]; precision: number }>({
    market, prices: [], precision: 2,
  });
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState("Connecting");

  useEffect(() => {
    const socket = new WebSocket(PUBLIC_TICK_URL);
    let active = true;
    setFeed({ market, prices: [], precision: 2 });
    setStatus("Connecting");
    const timeout = window.setTimeout(() => socket.close(), 12000);
    socket.onopen = () => socket.send(JSON.stringify({ ticks: market, subscribe: 1 }));
    socket.onmessage = event => {
      if (!active) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.error) { socket.close(); return; }
      if (message.msg_type !== "tick" || message.tick?.symbol !== market) return;
      const quote = Number(message.tick.quote);
      if (!Number.isFinite(quote) || quote <= 0) return;
      const decimals = Number(message.tick.pip_size);
      const precision = Number.isInteger(decimals) && decimals >= 0 && decimals <= 10 ? decimals : 2;
      clearTimeout(timeout);
      setStatus("Live");
      setFeed(previous => ({ market, prices: [...previous.prices.slice(-59), quote], precision }));
    };
    socket.onclose = () => { if (active) setStatus("Disconnected"); };
    return () => {
      active = false;
      clearTimeout(timeout);
      socket.close();
    };
  }, [market, revision]);

  return <>
    <TraderChart prices={feed.market === market ? feed.prices : []} precision={feed.precision} status={status} />
    {status === "Disconnected" && <button type="button" onClick={() => setRevision(value => value + 1)}>Reconnect chart</button>}
  </>;
}
