import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ActiveSymbol = {
  underlying_symbol: string;
  underlying_symbol_name: string;
  market: string;
  submarket: string;
};

export async function GET() {
  if (typeof WebSocket === "undefined") {
    return NextResponse.json({ error: "This runtime cannot connect to Deriv market data." }, { status: 503 });
  }

  try {
    const symbols = await new Promise<ActiveSymbol[]>((resolve, reject) => {
      const socket = new WebSocket("wss://api.derivws.com/trading/v1/options/ws/public");
      const timeout = setTimeout(() => {
        socket.close();
        reject(new Error("Deriv market discovery timed out."));
      }, 9000);

      const finish = (error?: Error, value?: ActiveSymbol[]) => {
        clearTimeout(timeout);
        try { socket.close(); } catch {}
        if (error) reject(error);
        else resolve(value || []);
      };

      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ active_symbols: "full", req_id: 1 }));
      }, { once: true });

      socket.addEventListener("message", event => {
        let data: { msg_type?: string; req_id?: number; active_symbols?: unknown };
        try { data = JSON.parse(String(event.data)); }
        catch { finish(new Error("Deriv returned an unreadable market response.")); return; }
        if (data.req_id !== 1 || data.msg_type !== "active_symbols") return;
        if (!Array.isArray(data.active_symbols)) {
          finish(new Error("Deriv did not return its active market list."));
          return;
        }
        const clean = data.active_symbols.filter((item): item is ActiveSymbol =>
          !!item && typeof item === "object" &&
          typeof (item as ActiveSymbol).underlying_symbol === "string" &&
          typeof (item as ActiveSymbol).underlying_symbol_name === "string" &&
          typeof (item as ActiveSymbol).market === "string" &&
          typeof (item as ActiveSymbol).submarket === "string" &&
          (item as { exchange_is_open?: number }).exchange_is_open === 1 &&
          (item as { is_trading_suspended?: number }).is_trading_suspended === 0
        );
        finish(undefined, clean);
      });

      socket.addEventListener("error", () => finish(new Error("Could not connect to Deriv market data.")), { once: true });
      socket.addEventListener("close", () => finish(new Error("Deriv market connection closed before discovery completed.")), { once: true });
    });

    return NextResponse.json({ symbols }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Deriv market discovery failed.";
    return NextResponse.json({ error: message }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
