import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { evaluateAdaptiveDemoFlow } from "@/lib/quantum/demo-market-flow-gate.mjs";
import { summarizeSettledDemoOrders, evaluateSettledQuoteEdge } from "@/lib/quantum/demo-settled-edge.mjs";
import {
  getDemoStatement, getDerivDemoContext, openDerivDemoSession, safeDemoError,
} from "@/lib/deriv/demo-server";
import { validBrokerProposal } from "@/lib/quantum/demo-worker-safety.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const headers = { "Cache-Control": "no-store, max-age=0" };
const PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const STRATEGY_VERSION = "manual-digit-flow-v1";
const MIN_SETTLED_SAMPLE = 1000;
const MIN_STAKE = 0.35;
const MAX_STAKE = 10;
const MARKETS = new Set(["1HZ25V", "1HZ50V", "1HZ75V", "1HZ100V", "R_25", "R_100"]);
type Side = "OVER" | "UNDER";

function fail(code: string, status = 400, message = "Demo request could not be completed.") {
  return NextResponse.json({ success: false, code, error: message }, { status, headers });
}
function enabled() {
  return process.env.SENFX_MANUAL_DIGIT_DEMO_BUY_ENABLED === "true" &&
    process.env.DERIV_DEMO_TRADING_ENABLED === "true" &&
    process.env.DERIV_DEMO_BROKER_BUY_ENABLED === "true";
}
function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return Boolean(origin && new URL(origin).origin === request.nextUrl.origin);
}
function digitFrom(quote: number, pipSize: number) {
  return Math.floor(Math.abs(quote * (10 ** pipSize)) + 1e-7) % 10;
}
function validSide(value: unknown): value is Side { return value === "OVER" || value === "UNDER"; }
function contractType(side: Side) { return side === "OVER" ? "DIGITOVER" : "DIGITUNDER"; }
function proposalFor(input: { marketSymbol: string; side: Side; barrier: number; stake: number }) {
  return {
    proposal: 1,
    amount: input.stake,
    basis: "stake",
    contract_type: contractType(input.side),
    currency: "USD",
    duration: 1,
    duration_unit: "t",
    barrier: String(input.barrier),
    underlying_symbol: input.marketSymbol,
  };
}
function validInput(body: any) {
  const stake = Number(body?.stake);
  return body && MARKETS.has(body.marketSymbol) && validSide(body.direction) &&
    Number.isInteger(body.barrier) && body.barrier >= 0 && body.barrier <= 9 &&
    Number.isFinite(stake) && stake >= MIN_STAKE && stake <= MAX_STAKE &&
    Number.isSafeInteger(Math.round(stake * 100)) && Math.abs(stake * 100 - Math.round(stake * 100)) < 1e-6;
}

async function requestPublicTicks(symbol: string) {
  const socket = new WebSocket(PUBLIC_WS);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("PUBLIC_TICK_TIMEOUT")), 8000);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("PUBLIC_TICK_CONNECT_FAILED")); }, { once: true });
    });
    const response = await new Promise<any>((resolve, reject) => {
      const reqId = 71;
      const timer = setTimeout(() => reject(new Error("PUBLIC_TICK_TIMEOUT")), 8000);
      const onMessage = (event: MessageEvent) => {
        let message: any;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (Number(message.req_id) !== reqId) return;
        clearTimeout(timer);
        socket.removeEventListener("message", onMessage);
        if (message.error) reject(new Error("PUBLIC_TICK_HISTORY_REJECTED"));
        else resolve(message);
      };
      socket.addEventListener("message", onMessage);
      socket.send(JSON.stringify({ ticks_history: symbol, count: 300, end: "latest", style: "ticks", req_id: reqId }));
    });
    const prices = response?.history?.prices;
    const times = response?.history?.times;
    const pipSize = Number(response?.pip_size);
    if (!Array.isArray(prices) || !Array.isArray(times) || prices.length !== times.length ||
        prices.length < 300 || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 12) {
      throw new Error("ADAPTIVE_FLOW_DATA_INSUFFICIENT");
    }
    const lastEpoch = Number(times[times.length - 1]);
    if (!Number.isSafeInteger(lastEpoch) || Date.now() - lastEpoch * 1000 > 10_000 || lastEpoch * 1000 > Date.now() + 2_000) {
      throw new Error("ADAPTIVE_FLOW_DATA_STALE");
    }
    return prices.slice(-300).map((quote: unknown, index: number) => ({
      quote: Number(quote),
      pip_size: pipSize,
      epoch: Number(times.slice(-300)[index]),
    }));
  } finally {
    try { socket.close(); } catch { /* Already closed. */ }
  }
}

async function activeDemoOrders(admin: any, userId: string) {
  const [manual, legacy, bots, quantum] = await Promise.all([
    admin.from("manual_digit_demo_orders").select("id,status").eq("user_id", userId).in("status", ["quoted", "reserved", "buy_unknown", "open"]).limit(1),
    admin.from("deriv_demo_orders").select("id,status").eq("user_id", userId).in("status", ["reserved", "buy_unknown", "open"]).limit(1),
    admin.from("senfx_demo_bot_orders").select("id,status").eq("user_id", userId).in("status", ["reserved", "buy_unknown", "open"]).limit(1),
    admin.from("quantum_demo_bot_orders").select("id,status").eq("user_id", userId).in("status", ["reserved", "buy_unknown", "open"]).limit(1),
  ]);
  if ([manual, legacy, bots, quantum].some(result => result.error)) throw new Error("DEMO_ORDER_LEDGER_UNAVAILABLE");
  return [...(manual.data || []), ...(legacy.data || []), ...(bots.data || []), ...(quantum.data || [])];
}

async function calibration(admin: any, userId: string, accountId: string, input: { marketSymbol: string; side: Side; barrier: number }) {
  const type = contractType(input.side);
  const result = await admin.from("manual_digit_demo_orders")
    .select("status,profit,settled_at")
    .eq("user_id", userId).eq("account_id", accountId)
    .eq("market_symbol", input.marketSymbol).eq("contract_type", type)
    .eq("barrier", String(input.barrier)).eq("duration", 1).eq("duration_unit", "t")
    .eq("strategy_version", STRATEGY_VERSION)
    .in("status", ["won", "lost", "sold"]).not("settled_at", "is", null).not("profit", "is", null)
    .order("settled_at", { ascending: false }).limit(20_000);
  if (result.error || !Array.isArray(result.data)) throw new Error("SETTLED_DEMO_CALIBRATION_UNAVAILABLE");
  return summarizeSettledDemoOrders(result.data);
}

function flow(history: any[], side: Side, barrier: number) {
  const wins = history.filter(tick => {
    const digit = digitFrom(Number(tick.quote), Number(tick.pip_size));
    return side === "OVER" ? digit > barrier : digit < barrier;
  }).length;
  return evaluateAdaptiveDemoFlow(history, {
    kind: side,
    barrier,
    sampleSize: history.length,
    historicalPercent: wins / history.length * 100,
  });
}

async function getQuote(session: Awaited<ReturnType<typeof openDerivDemoSession>>, input: { marketSymbol: string; side: Side; barrier: number; stake: number }, context: Awaited<ReturnType<typeof getDerivDemoContext>>) {
  const request = proposalFor(input);
  const available: any = await session.request("contracts_for", { contracts_for: input.marketSymbol }, 8000);
  const contracts = available?.contracts_for?.available;
  if (!Array.isArray(contracts) || !contracts.some((item: any) => item?.contract_type === request.contract_type)) {
    throw new Error("BROKER_CONTRACT_NOT_AVAILABLE");
  }
  const reply: any = await session.request("proposal", request, 8000);
  const quote = reply?.proposal;
  if (!validBrokerProposal(quote, input.stake, {
    market: input.marketSymbol,
    currency: "USD",
    contractType: request.contract_type,
    request,
    echoReq: reply?.echo_req,
    accountId: context.account.account_id,
    sessionAccountId: context.account.account_id,
    now: Date.now(),
  })) throw new Error("INVALID_OR_STALE_DERIV_DEMO_PROPOSAL");
  return { request, quote };
}

function finalContract(contract: any, order: any) {
  const status = String(contract?.status || "").toLowerCase();
  if (!contract || String(contract.contract_id) !== String(order.contract_id) ||
      contract.underlying_symbol !== order.market_symbol || contract.contract_type !== order.contract_type ||
      contract.currency !== order.currency || String(contract.barrier ?? "") !== String(order.barrier)) return null;
  if (!(status === "won" || status === "lost" || status === "sold" || contract.is_sold === 1 || contract.is_expired === 1)) return null;
  const buy = Number(contract.buy_price), profit = Number(contract.profit);
  const sell = contract.sell_price == null || contract.sell_price === "" ? buy + profit : Number(contract.sell_price);
  const tx = String(contract.transaction_ids?.buy || order.buy_transaction_id || "");
  if (!Number.isFinite(buy) || buy <= 0 || buy > Number(order.stake) || !Number.isFinite(profit) ||
      !Number.isFinite(sell) || sell < 0 || Math.abs(sell - buy - profit) > 0.02 || tx !== String(order.buy_transaction_id)) return null;
  return { status: status === "won" || status === "lost" || status === "sold" ? status : profit > 0 ? "won" : profit < 0 ? "lost" : "sold", buy, sell, profit, tx };
}

async function saveOpen(context: Awaited<ReturnType<typeof getDerivDemoContext>>, order: any, buy: any) {
  const opened = await context.admin.from("manual_digit_demo_orders").update({
    status: "open", contract_id: buy.contractId, buy_transaction_id: buy.transactionId,
    buy_price: buy.buyPrice, opened_at: new Date().toISOString(), pending_reason: "Waiting for Deriv settlement.",
    reconciliation_status: "contract_open_confirmed", updated_at: new Date().toISOString(),
  }).eq("id", order.id).eq("user_id", context.user.id).eq("status", "buy_unknown").select("id").maybeSingle();
  if (opened.error || !opened.data) throw new Error("PURCHASE_CONFIRMED_LEDGER_PENDING");
}

async function settle(context: Awaited<ReturnType<typeof getDerivDemoContext>>, order: any, settled: any) {
  const result = await context.admin.rpc("senfx_manual_digit_settle", {
    p_user_id: context.user.id, p_order_id: order.id, p_contract_id: String(order.contract_id),
    p_tx_id: settled.tx, p_status: settled.status, p_buy: settled.buy, p_sell: settled.sell, p_profit: settled.profit,
  });
  if (result.error || result.data?.settled !== true) throw new Error("DERIV_SETTLEMENT_LEDGER_PENDING");
  return result.data;
}

export async function GET() {
  try {
    if (!enabled()) return NextResponse.json({ enabled: false, mode: "demo", reason: "MANUAL_DIGIT_DEMO_BUY_DISABLED" }, { status: 503, headers });
    const context = await getDerivDemoContext();
    const riskDate = new Date().toISOString().slice(0, 10);
    const [riskResult, ordersResult] = await Promise.all([
      context.admin.from("manual_digit_demo_daily_risk").select("risk_date,currency,realized_loss,reserved_loss,daily_loss_limit,confirmed_trades")
        .eq("user_id", context.user.id).eq("account_id", context.account.account_id).eq("risk_date", riskDate).maybeSingle(),
      context.admin.from("manual_digit_demo_orders").select("id,market_symbol,contract_type,barrier,duration,duration_unit,stake,status,ask_price,payout,profit,pending_reason,reconciliation_status,created_at,buy_requested_at,opened_at,settled_at,contract_id")
        .eq("user_id", context.user.id).eq("account_id", context.account.account_id).order("created_at", { ascending: false }).limit(50),
    ]);
    if (riskResult.error || ordersResult.error) return fail("MANUAL_DIGIT_SCHEMA_NOT_READY", 503, "Demo ticket ledger is not ready. No purchase can be made.");
    const orders = ordersResult.data || [];
    return NextResponse.json({
      enabled: true,
      account: { accountId: context.account.account_id, accountType: "demo", currency: context.account.currency, balance: Number(context.account.balance) },
      risk: { dailyLoss: Number(riskResult.data?.realized_loss || 0), reservedLoss: Number(riskResult.data?.reserved_loss || 0), dailyLossLimit: 20, confirmedTrades: Number(riskResult.data?.confirmed_trades || 0), tradeLimit: 20 },
      activeOrder: orders.find((order: any) => ["quoted", "reserved", "buy_unknown", "open"].includes(order.status)) || null,
      orders,
      realMoneySupported: false,
    }, { headers });
  } catch (error) {
    const safe = safeDemoError(error);
    return NextResponse.json({ enabled: false, error: safe.error, code: safe.code }, { status: safe.status, headers });
  }
}

export async function POST(request: NextRequest) {
  let session: Awaited<ReturnType<typeof openDerivDemoSession>> | null = null;
  let orderId: string | null = null;
  let buyAttemptMarked = false;
  try {
    if (!sameOrigin(request)) return fail("SAME_ORIGIN_REQUIRED", 403, "Use the signed-in Trade Scheme page.");
    if (!enabled()) return fail("MANUAL_DIGIT_DEMO_BUY_DISABLED", 503, "Demo purchases are disabled for this deployment.");
    const raw = await request.text();
    if (raw.length > 4096) return fail("REQUEST_TOO_LARGE", 413);
    let body: any;
    try { body = JSON.parse(raw); } catch { return fail("INVALID_JSON"); }
    const context = await getDerivDemoContext();
    if (context.account.currency !== "USD") return fail("USD_DEMO_ACCOUNT_REQUIRED", 409);

    if (body?.action === "quote") {
      if (!validInput(body)) return fail("INVALID_MANUAL_DIGIT_TICKET");
      const input = { marketSymbol: body.marketSymbol as string, side: body.direction as Side, barrier: Number(body.barrier), stake: Number(body.stake) };
      if (!Number.isFinite(Number(context.account.balance)) || Number(context.account.balance) < input.stake) return fail("INSUFFICIENT_DEMO_BALANCE", 409);
      const expiredQuotes = await context.admin.from("manual_digit_demo_orders").update({ status: "expired", pending_reason: "Demo quote expired before confirmation; no purchase sent.", reconciliation_status: "terminal_no_purchase", updated_at: new Date().toISOString() })
        .eq("user_id", context.user.id).eq("account_id", context.account.account_id).eq("status", "quoted").lte("quote_expires_at", new Date().toISOString());
      if (expiredQuotes.error) return fail("DEMO_ORDER_LEDGER_UNAVAILABLE", 503, "Could not clear expired quotes. No purchase was sent.");
      if ((await activeDemoOrders(context.admin, context.user.id)).length) return fail("PRIOR_DEMO_ORDER_UNRESOLVED", 409, "Resolve the previous Demo order before requesting another quote.");

      const history = await requestPublicTicks(input.marketSymbol);
      const gate = flow(history, input.side, input.barrier);
      session = await openDerivDemoSession(context);
      const { request: proposalRequest, quote } = await getQuote(session, input, context);
      const settled = await calibration(context.admin, context.user.id, context.account.account_id, input);
      const selection = settled.sampleSize >= MIN_SETTLED_SAMPLE
        ? { selected: true, status: "validated", reason: null, stats: settled }
        : { selected: false, status: "shadow mode — not yet validated", reason: "INSUFFICIENT_SETTLED_SAMPLE" };
      const edge = evaluateSettledQuoteEdge(selection, quote, 0);
      const allowed = gate.allowed === true && edge.allowed === true;
      const quoteExpiresAt = new Date(Date.now() + 20_000).toISOString();
      const inserted = await context.admin.from("manual_digit_demo_orders").insert({
        request_id: randomUUID(), user_id: context.user.id, account_id: context.account.account_id,
        currency: "USD", market_symbol: input.marketSymbol, contract_type: contractType(input.side),
        barrier: String(input.barrier), duration: 1, duration_unit: "t", strategy_version: STRATEGY_VERSION,
        stake: input.stake, ask_price: Number(quote.ask_price), payout: Number(quote.payout), proposal_id: quote.id,
        longcode: String(quote.longcode).slice(0, 500), quote_spot: Number(quote.spot), quote_spot_time: Number(quote.spot_time),
        quote_expires_at: quoteExpiresAt, gate_details: gate, edge_details: { ...edge, sampleSize: settled.sampleSize, winRate: settled.winRate, wilsonLower: settled.wilsonLower, wilsonUpper: settled.wilsonUpper, netProfit: settled.netProfit, maxDrawdown: settled.maxDrawdown },
        status: allowed ? "quoted" : "skipped",
        pending_reason: allowed ? null : gate.allowed !== true ? String(gate.code || "ADAPTIVE_FLOW_GATE_BLOCKED") : "shadow mode — not yet validated",
        reconciliation_status: allowed ? "proposal_unpurchased" : "no_purchase_sent",
      }).select("id").single();
      if (inserted.error || !inserted.data?.id) return fail("MANUAL_DIGIT_QUOTE_SAVE_FAILED", 503, "The verified quote could not be recorded. No purchase was sent.");
      return NextResponse.json({
        success: true, orderId: inserted.data.id, purchaseEnabled: allowed,
        mode: "virtual-deriv-demo-only", accountType: "demo", currency: "USD",
        quote: { marketSymbol: input.marketSymbol, contractType: proposalRequest.contract_type, barrier: input.barrier, duration: 1, durationUnit: "t", stake: input.stake, askPrice: Number(quote.ask_price), payout: Number(quote.payout), longcode: quote.longcode, expiresAt: quoteExpiresAt },
        gate, edge: { ...edge, sampleSize: settled.sampleSize, winRate: settled.winRate, wilsonLower: settled.wilsonLower, wilsonUpper: settled.wilsonUpper, netProfit: settled.netProfit, maxDrawdown: settled.maxDrawdown },
        reason: allowed ? null : gate.allowed !== true ? gate.code : edge.status,
        brokerOrderPlaced: false, realMoneySupported: false,
      }, { headers });
    }

    if (body?.action === "buy") {
      if (body.confirmDemoPurchase !== true || typeof body.orderId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.orderId)) return fail("EXPLICIT_DEMO_CONFIRMATION_REQUIRED", 400, "Confirm this virtual Demo purchase first.");
      const found = await context.admin.from("manual_digit_demo_orders").select("*").eq("id", body.orderId).eq("user_id", context.user.id).maybeSingle();
      if (found.error || !found.data) return fail("DEMO_ORDER_NOT_FOUND", 404);
      const order = found.data;
      orderId = order.id;
      if (order.account_id !== context.account.account_id || order.currency !== "USD" || order.status !== "quoted" || new Date(order.quote_expires_at).getTime() <= Date.now()) return fail("DEMO_QUOTE_INVALID_OR_EXPIRED", 409, "The Demo quote expired or the selected account changed. Request a fresh quote.");
      if ((await activeDemoOrders(context.admin, context.user.id)).some((item: any) => item.id !== order.id)) return fail("PRIOR_DEMO_ORDER_UNRESOLVED", 409);

      const input = { marketSymbol: order.market_symbol, side: order.contract_type === "DIGITOVER" ? "OVER" as const : "UNDER" as const, barrier: Number(order.barrier), stake: Number(order.stake) };
      const history = await requestPublicTicks(input.marketSymbol);
      const gate = flow(history, input.side, input.barrier);
      session = await openDerivDemoSession(context);
      const { request: proposalRequest, quote } = await getQuote(session, input, context);
      const settled = await calibration(context.admin, context.user.id, context.account.account_id, input);
      const selection = settled.sampleSize >= MIN_SETTLED_SAMPLE ? { selected: true, status: "validated", reason: null, stats: settled } : { selected: false, status: "shadow mode — not yet validated", reason: "INSUFFICIENT_SETTLED_SAMPLE" };
      const edge = evaluateSettledQuoteEdge(selection, quote, 0);
      if (gate.allowed !== true || edge.allowed !== true ||
          Number(quote.ask_price) > Number(order.ask_price) || Number(quote.payout) < Number(order.payout)) {
        await context.admin.from("manual_digit_demo_orders").update({ status: "expired", pending_reason: gate.allowed !== true ? String(gate.code) : edge.allowed !== true ? "shadow mode — not yet validated" : "Fresh quote changed unfavorably; request a new quote.", reconciliation_status: "terminal_no_purchase", updated_at: new Date().toISOString() }).eq("id", order.id).eq("status", "quoted");
        return fail(gate.allowed !== true ? String(gate.code) : edge.allowed !== true ? "SHADOW_MODE_NOT_VALIDATED" : "DEMO_REQUOTE_CHANGED", 409, gate.allowed !== true ? "The adaptive market gate closed before purchase. No purchase was sent." : edge.allowed !== true ? "shadow mode — not yet validated. No purchase was sent." : "The Demo quote changed unfavorably. No purchase was sent.");
      }
      const updated = await context.admin.from("manual_digit_demo_orders").update({ proposal_id: quote.id, ask_price: Number(quote.ask_price), payout: Number(quote.payout), longcode: String(quote.longcode).slice(0, 500), quote_spot: Number(quote.spot), quote_spot_time: Number(quote.spot_time), gate_details: gate, edge_details: { ...edge, sampleSize: settled.sampleSize, winRate: settled.winRate, wilsonLower: settled.wilsonLower, wilsonUpper: settled.wilsonUpper }, updated_at: new Date().toISOString() }).eq("id", order.id).eq("status", "quoted").select("id").maybeSingle();
      if (updated.error || !updated.data) return fail("DEMO_QUOTE_CONCURRENT_CHANGE", 409, "Quote changed during confirmation. No purchase was sent.");
      const reserve = await context.admin.rpc("senfx_manual_digit_reserve", { p_user_id: context.user.id, p_order_id: order.id });
      if (reserve.error || reserve.data?.allowed !== true) {
        await context.admin.from("manual_digit_demo_orders").update({ status: "rejected", pending_reason: String(reserve.data?.code || "risk reservation refused"), reconciliation_status: "terminal_no_purchase", updated_at: new Date().toISOString() }).eq("id", order.id).eq("status", "quoted");
        return fail("DEMO_RESERVATION_REJECTED", 409, "Demo risk reservation was rejected. No purchase was sent.");
      }
      const marker = await context.admin.rpc("senfx_manual_digit_mark_attempt", { p_user_id: context.user.id, p_order_id: order.id });
      // If the RPC response is lost after commit, treat the buy as uncertain
      // and reconcile instead of releasing the reservation or retrying.
      buyAttemptMarked = true;
      if (marker.error || marker.data?.allowed !== true) {
        if (!marker.error) {
          await context.admin.rpc("senfx_manual_digit_release", { p_user_id: context.user.id, p_order_id: order.id, p_reason: "Buy marker refused before submission; no purchase sent." });
          buyAttemptMarked = false;
          return fail("DEMO_BUY_MARK_FAILED", 503, "The buy attempt could not be safely recorded. No purchase was sent.");
        }
        throw new Error("DEMO_BUY_MARK_RESULT_UNKNOWN");
      }
      const reply: any = await session.request("buy", { buy: quote.id, price: Number(quote.ask_price) }, 12_000);
      const buy = reply?.buy;
      const buyRecord = { contractId: String(buy?.contract_id || ""), transactionId: String(buy?.transaction_id || ""), buyPrice: Number(buy?.buy_price) };
      if (!/^\d{1,30}$/.test(buyRecord.contractId) || !/^\d{1,30}$/.test(buyRecord.transactionId) || !Number.isFinite(buyRecord.buyPrice) || buyRecord.buyPrice <= 0 || buyRecord.buyPrice > input.stake) {
        return NextResponse.json({ success: false, code: "DEMO_BUY_RECONCILIATION_REQUIRED", orderId: order.id, status: "buy_unknown", message: "Deriv returned an uncertain result. Do not retry; reconcile this Demo ticket." }, { status: 202, headers });
      }
      const open: any = await session.request("proposal_open_contract", { proposal_open_contract: 1, contract_id: Number(buyRecord.contractId) }, 10_000);
      const contract = open?.proposal_open_contract;
      if (String(contract?.contract_id) !== buyRecord.contractId || contract?.underlying_symbol !== input.marketSymbol || contract?.contract_type !== proposalRequest.contract_type || contract?.currency !== "USD" || String(contract?.barrier ?? "") !== String(input.barrier) || String(contract?.transaction_ids?.buy) !== buyRecord.transactionId || Math.abs(Number(contract?.buy_price) - buyRecord.buyPrice) > 0.02) {
        return NextResponse.json({ success: false, code: "DEMO_BUY_RECONCILIATION_REQUIRED", orderId: order.id, status: "buy_unknown", message: "Deriv purchase was sent, but contract identity is still being reconciled. Do not retry." }, { status: 202, headers });
      }
      const openWrite = await context.admin.from("manual_digit_demo_orders").update({ status: "open", contract_id: buyRecord.contractId, buy_transaction_id: buyRecord.transactionId, buy_price: buyRecord.buyPrice, opened_at: new Date().toISOString(), pending_reason: "Waiting for Deriv settlement.", reconciliation_status: "contract_open_confirmed", updated_at: new Date().toISOString() }).eq("id", order.id).eq("status", "buy_unknown").select("id").maybeSingle();
      if (openWrite.error || !openWrite.data) return NextResponse.json({ success: false, code: "DEMO_LEDGER_RECONCILIATION_REQUIRED", orderId: order.id, status: "buy_unknown", message: "Deriv confirmed the purchase; the order ledger needs reconciliation. Do not retry." }, { status: 202, headers });
      const refreshed = { ...order, ...buyRecord, contract_id: buyRecord.contractId, buy_transaction_id: buyRecord.transactionId, status: "open" };
      const final = finalContract(contract, refreshed);
      if (final) await settle(context, refreshed, final);
      return NextResponse.json({ success: true, orderId: order.id, status: final ? "settled" : "open", contractId: buyRecord.contractId, buyPrice: buyRecord.buyPrice, profit: final?.profit ?? null, brokerOrderPlaced: true, realMoneySupported: false }, { headers });
    }

    if (body?.action === "status") {
      if (typeof body.orderId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.orderId)) return fail("INVALID_ORDER_ID");
      const found = await context.admin.from("manual_digit_demo_orders").select("*").eq("id", body.orderId).eq("user_id", context.user.id).maybeSingle();
      if (found.error || !found.data) return fail("DEMO_ORDER_NOT_FOUND", 404);
      const order = found.data;
      if (order.account_id !== context.account.account_id) return fail("DEMO_ACCOUNT_MISMATCH", 409, "Select the Demo account used for this ticket.");
      if (order.status === "buy_unknown") {
        if (!order.buy_requested_at || !process.env.DERIV_CLIENT_ID) return NextResponse.json({ success: true, status: "buy_unknown", reason: order.pending_reason || "Waiting for Deriv reconciliation." }, { status: 202, headers });
        const statement: any = await getDemoStatement(context, Math.floor(new Date(order.buy_requested_at).getTime() / 1000));
        const prefix = `${order.contract_type}_${order.market_symbol}_${order.barrier}_`;
        const rows = (statement?.statement?.transactions || []).filter((row: any) => row.action_type === "buy" && String(row.app_id) === String(process.env.DERIV_CLIENT_ID) && Math.abs(Math.abs(Number(row.amount)) - Number(order.stake)) <= 0.01 && Number(row.transaction_time) >= Math.floor(new Date(order.buy_requested_at).getTime() / 1000) - 8 && String(row.shortcode || "").startsWith(prefix) && /^\d{1,30}$/.test(String(row.contract_id || "")) && /^\d{1,30}$/.test(String(row.transaction_id || "")));
        if (rows.length !== 1) return NextResponse.json({ success: true, status: "buy_unknown", reason: rows.length ? "Multiple matching Demo buys found; manual reconciliation required." : "No matching Deriv statement row yet. Do not retry the purchase." }, { status: 202, headers });
        session = await openDerivDemoSession(context);
        const row = rows[0];
        const statusReply: any = await session.request("proposal_open_contract", { proposal_open_contract: 1, contract_id: Number(row.contract_id) }, 10_000);
        const contract = statusReply?.proposal_open_contract;
        const buyPrice = Number(contract?.buy_price);
        if (String(contract?.contract_id) !== String(row.contract_id) || contract?.underlying_symbol !== order.market_symbol || contract?.contract_type !== order.contract_type || contract?.currency !== "USD" || String(contract?.barrier ?? "") !== String(order.barrier) || String(contract?.transaction_ids?.buy) !== String(row.transaction_id) || !Number.isFinite(buyPrice) || buyPrice <= 0 || buyPrice > Number(order.stake)) return NextResponse.json({ success: true, status: "buy_unknown", reason: "Deriv transaction found, but contract terms could not be verified." }, { status: 202, headers });
        await saveOpen(context, order, { contractId: String(row.contract_id), transactionId: String(row.transaction_id), buyPrice });
        order.status = "open"; order.contract_id = String(row.contract_id); order.buy_transaction_id = String(row.transaction_id); order.buy_price = buyPrice;
        const final = finalContract(contract, order);
        if (final) await settle(context, order, final);
        return NextResponse.json({ success: true, status: final ? "settled" : "open", contractId: order.contract_id, profit: final?.profit ?? null }, { headers });
      }
      if (order.status === "reserved" && !order.buy_requested_at) {
        const released = await context.admin.rpc("senfx_manual_digit_release", {
          p_user_id: context.user.id, p_order_id: order.id,
          p_reason: "No Buy request was marked or sent; reservation released during reconciliation.",
        });
        if (released.error || released.data?.released !== true) return NextResponse.json({ success: false, status: "reserved", reason: "No purchase was sent, but the unused risk reservation could not yet be released." }, { status: 202, headers });
        return NextResponse.json({ success: true, status: "rejected", reason: "No purchase was sent; unused risk reservation released." }, { headers });
      }
      if (order.status === "open") {
        session = await openDerivDemoSession(context);
        const statusReply: any = await session.request("proposal_open_contract", { proposal_open_contract: 1, contract_id: Number(order.contract_id) }, 10_000);
        const contract = statusReply?.proposal_open_contract;
        if (String(contract?.contract_id) !== String(order.contract_id) || contract?.underlying_symbol !== order.market_symbol || contract?.contract_type !== order.contract_type || contract?.currency !== "USD" || String(contract?.barrier ?? "") !== String(order.barrier) || String(contract?.transaction_ids?.buy) !== String(order.buy_transaction_id)) return fail("CONTRACT_DETAILS_MISMATCH", 409);
        const final = finalContract(contract, order);
        if (final) await settle(context, order, final);
        return NextResponse.json({ success: true, status: final ? "settled" : "open", currentProfit: Number(contract?.profit || 0), profit: final?.profit ?? null }, { headers });
      }
      return NextResponse.json({ success: true, status: order.status, reason: order.pending_reason, reconciliationStatus: order.reconciliation_status }, { headers });
    }
    return fail("UNSUPPORTED_ACTION");
  } catch (error) {
    if (buyAttemptMarked && orderId) {
      // The Buy may have reached Deriv even if its response was lost. Keep the
      // reservation and reconcile by statement; never blindly resend.
      try {
        const context = await getDerivDemoContext();
        const state = await context.admin.from("manual_digit_demo_orders").select("status,buy_requested_at").eq("id", orderId).eq("user_id", context.user.id).maybeSingle();
        if (state.data?.status === "reserved" && !state.data.buy_requested_at) {
          await context.admin.rpc("senfx_manual_digit_release", { p_user_id: context.user.id, p_order_id: orderId, p_reason: "Buy marker was not committed; no Deriv purchase was sent." });
        } else {
          await context.admin.from("manual_digit_demo_orders").update({ pending_reason: "Buy result unknown; waiting for Deriv statement and contract reconciliation.", reconciliation_status: "awaiting_deriv_contract_or_statement", updated_at: new Date().toISOString() }).eq("id", orderId).eq("status", "buy_unknown");
        }
      } catch { /* Keep the persisted unknown state unchanged. */ }
      return NextResponse.json({ success: false, code: "DEMO_BUY_RECONCILIATION_REQUIRED", orderId, status: "buy_unknown", message: "The Buy result is uncertain. Do not retry; reconcile this Demo ticket." }, { status: 202, headers });
    }
    const safe = safeDemoError(error);
    return NextResponse.json({ success: false, error: safe.error, code: safe.code }, { status: safe.status, headers });
  } finally {
    session?.close();
  }
}
