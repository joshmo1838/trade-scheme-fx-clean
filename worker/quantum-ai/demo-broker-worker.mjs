import { randomUUID, createDecipheriv } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { STRATEGIES } from '../../lib/quantum/strategy-catalog.mjs';
import { signals } from '../../lib/quantum/research.ts';
import { mapQuantumDemoSignal } from '../../lib/quantum/demo-contracts.mjs';
import { freeBotDigitsSignal, freeBotRiseFallSignal } from '../../lib/quantum/free-bot-digits-strategy.mjs';
import { resolveContractAvailability } from '../../lib/quantum/contract-availability.mjs';
import { summarizeSettledDemoOrders, evaluateSettledQuoteEdge } from '../../lib/quantum/demo-settled-edge.mjs';
import { evaluateAdaptiveDemoFlow } from '../../lib/quantum/demo-market-flow-gate.mjs';
import { newRecoveryState, settleRecovery, tenXChecks } from '../../lib/quantum/demo-ten-x-checks.mjs';
import { calculateDemoMartingaleStake, MAX_DEMO_MARTINGALE_STEPS } from '../../lib/quantum/demo-martingale-stake.mjs';
import { isVerifiedDemoAccount, isFreshPublicTick, validBrokerProposal, verifiedBuyResponse, verifiedFinalContract, finalContractFailureReason, safeToPurchase } from '../../lib/quantum/demo-worker-safety.mjs';
import { isWithinEntryWindow, mergeTickWindow, QUANTUM_DEMO_HISTORY_SIZE, ticksFromHistoryMessage } from './tick-window.mjs';

const FLAGS = ['DERIV_DEMO_TRADING_ENABLED','DERIV_DEMO_BROKER_BUY_ENABLED','SENFX_QUANTUM_DEMO_BROKER_EXECUTION_ENABLED'];
if (!FLAGS.every(name => process.env[name] === 'true')) {
  console.log('[quantum-demo] Disabled; all broker execution flags default off.');
  process.exit(0);
}
const USER = process.env.DERIV_DEMO_PILOT_USER_ID || '';
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ENCRYPTION_KEY = (process.env.DERIV_TOKEN_ENCRYPTION_KEY || '').trim();
if (!/^[0-9a-f-]{36}$/i.test(USER) || !SUPABASE_URL || !KEY || !/^[0-9a-f]{64}$/i.test(ENCRYPTION_KEY)) throw Error('Quantum Demo worker private configuration unavailable.');
if (typeof WebSocket !== 'function') throw Error('Node 22+ WebSocket is required.');

const db = createClient(SUPABASE_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const API = 'https://api.derivws.com';
const PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';
const WORKER_ID = 'quantum_' + randomUUID().replaceAll('-', '');
const HISTORY_SIZE = QUANTUM_DEMO_HISTORY_SIZE;
const BLOCKLY_INITIAL_TICKS = 2;
const POLL_MS = 3000;
const RECONCILE_INTERVAL_MS = 5_000;
const BUY_COOLDOWN_MS = 3_000;
const QUOTE_LIFETIME_MS = 7_000;
const history = [];
let publicSocket = null;
let trading = null;
let control = null;
let busy = false;
let polling = false;
let stopped = false;
let nextReconcileAt = 0;
let accountCheckRetryAt = 0;
let lastTickEpoch = 0;
let lastBuyAt = 0;
let lastError = '';
let feedRetryAttempt = 0;
let feedRetryAt = 0;
let feedConnectedAt = 0;
let publicPingTimer = null;
let lastNoEntryCode = '';
let lastNoEntryAt = 0;
let recovery = newRecoveryState();
let blocklyRiskVersion = null;
let blocklyLossStreak = 0;
let lastSkipLogAt = 0;
let shadowResolverBusy = false;

function log(message, detail = '') { console.log('[quantum-demo] ' + message + (detail ? ' · ' + String(detail).slice(0, 120) : '')); }
async function rpc(name, args) { const { data, error } = await db.rpc(name, args); if (error) throw Error('Ledger RPC unavailable: ' + name); return data; }
async function readControl() {
  const { data, error } = await db.from('quantum_demo_bot_control').select('*').eq('user_id', USER).maybeSingle();
  if (error) throw Error('Control ledger unavailable.');
  return data;
}
async function researchPilotOpen() {
  const { data, error } = await db.from('quantum_demo_pilot_window')
    .select('pilot_user_id,started_at,expires_at,closed_at')
    .eq('singleton', true).maybeSingle();
  if (error) throw Error('Admin Demo calibration window could not be verified.');
  return !!data && data.pilot_user_id === USER && !!data.started_at &&
    !data.closed_at && Number.isFinite(Date.parse(data.expires_at)) &&
    Date.parse(data.expires_at) > Date.now();
}
async function acquireLease(row) {
  const result = await rpc('quantum_demo_worker_heartbeat', { p_user_id: USER, p_worker_id: WORKER_ID, p_version: row.control_version });
  return result?.owned === true;
}
function closeTrading() { if (trading) { trading.close(); trading = null; } }
function closeFeed() { if (publicPingTimer) { clearInterval(publicPingTimer); publicPingTimer = null; } if (publicSocket) { const socket = publicSocket; publicSocket = null; socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null; try { socket.close(); } catch {} } history.length = 0; lastTickEpoch = 0; }
async function stopRun(reason) {
  lastError = reason;
  await db.from('quantum_demo_bot_control').update({ last_error: reason.slice(0, 180), updated_at: new Date().toISOString() }).eq('user_id', USER);
  try { await rpc('quantum_demo_control', { p_user_id: USER, p_account_id: control?.account_id || '', p_action: 'stop', p_expected_version: null, p_bot_id: null, p_stake: null, p_stop_loss: null, p_take_profit: null }); } catch { /* DB lease expires fail-closed if stop acknowledgement is unavailable. */ }
  closeFeed(); closeTrading(); log('Run paused fail-closed', reason);
}
async function readDemoAccount(stake, currency = 'USD') {
  const { data: row, error } = await db.from('deriv_connections').select('encrypted_token,token_iv,token_tag,expires_at,status,active_account_id,active_account_type').eq('user_id', USER).maybeSingle();
  if (error || !row || row.status !== 'connected' || row.active_account_type !== 'demo' || !row.active_account_id || new Date(row.expires_at).getTime() <= Date.now()) throw Error('Selected Deriv Demo account is not active.');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(ENCRYPTION_KEY, 'hex'), Buffer.from(row.token_iv, 'base64'));
  decipher.setAuthTag(Buffer.from(row.token_tag, 'base64'));
  const token = Buffer.concat([decipher.update(Buffer.from(row.encrypted_token, 'base64')), decipher.final()]).toString('utf8');
  const response = await fetch(API + '/trading/v1/options/accounts', { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Error('DERIV_ACCOUNT_HTTP_' + response.status);
  const payload = await response.json();
  const account = Array.isArray(payload?.data) ? payload.data.find(x => x?.account_id === row.active_account_id) : null;
  if (!isVerifiedDemoAccount(account, row.active_account_id, stake, currency)) throw Error('Deriv did not verify the selected virtual Demo account, currency, or balance.');
  return { token, account };
}
async function openDemoSession(token, accountId) {
  const response = await fetch(API + '/trading/v1/options/accounts/' + encodeURIComponent(accountId) + '/otp', { method: 'POST', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Error('DERIV_SESSION_HTTP_' + response.status);
  const payload = await response.json(); const otpUrl = new URL(payload?.data?.url || 'https://invalid.local');
  if (otpUrl.protocol !== 'wss:' || otpUrl.hostname !== 'api.derivws.com' || otpUrl.pathname !== '/trading/v1/options/ws/demo' || !otpUrl.searchParams.has('otp')) throw Error('Deriv issued a non-Demo trading session.');
  const ws = new WebSocket(otpUrl); await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Demo WebSocket connection timed out.')), 10_000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(Error('Demo WebSocket connection failed.')); }, { once: true });
  });
  let requestId = 500; let closed = false; const pending = new Map();
  const failPending = () => { for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(Error('Demo session disconnected.')); pending.delete(id); } };
  ws.addEventListener('message', event => { let msg; try { msg = JSON.parse(String(event.data)); } catch { return; } const p = pending.get(Number(msg.req_id)); if (!p) return; if (msg.error) { clearTimeout(p.timer); pending.delete(Number(msg.req_id)); p.reject(Error('Deriv rejected ' + p.type + ': ' + String(msg.error.code || 'UNKNOWN'))); return; } if (msg.msg_type === p.type) { clearTimeout(p.timer); pending.delete(Number(msg.req_id)); p.resolve(msg); } });
  ws.addEventListener('close', () => { closed = true; failPending(); }); ws.addEventListener('error', () => { closed = true; failPending(); });
  const request = (type, body, timeout = 8000) => { if (closed || ws.readyState !== WebSocket.OPEN) return Promise.reject(Error('Demo session is closed.')); const id = ++requestId; return new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(id); reject(Error(type + ' timed out.')); }, timeout); pending.set(id, { type, resolve, reject, timer }); try { ws.send(JSON.stringify({ ...body, req_id: id })); } catch { clearTimeout(timer); pending.delete(id); reject(Error('Could not send Deriv request.')); } }); };
  return { accountId, request, isOpen: () => !closed && ws.readyState === WebSocket.OPEN, close: () => { closed = true; failPending(); try { ws.close(); } catch {} } };
}
async function activeOrderState() {
  const activeStatuses = ['quoted','reserved','buy_unknown','open'];
  const [quantum, demo, legacy] = await Promise.all([
    db.from('quantum_demo_bot_orders').select('status', { count: 'exact' }).eq('user_id', USER).in('status', activeStatuses),
    db.from('deriv_demo_orders').select('id', { count: 'exact', head: true }).eq('user_id', USER).in('status', activeStatuses),
    db.from('senfx_demo_bot_orders').select('id', { count: 'exact', head: true }).eq('user_id', USER).in('status', activeStatuses),
  ]);
  if ([quantum,demo,legacy].some(x => x.error || !Number.isInteger(x.count)) || (quantum.data || []).length !== quantum.count) throw Error('Shared Demo order ledger cannot be verified.');
  const rows = quantum.data || [];
  const open = rows.filter(x => x.status === 'open').length;
  const reserved = rows.filter(x => ['quoted','reserved'].includes(x.status)).length;
  const buyUnknown = rows.filter(x => x.status === 'buy_unknown').length;
  return { open, reserved, buyUnknown, foreignActive: demo.count + legacy.count, total: quantum.count + demo.count + legacy.count };
}
async function closeUnattemptedOrder(orderId, status = 'cancelled') {
  if (!['cancelled', 'expired', 'rejected'].includes(status)) throw Error('Invalid unattempted Demo order terminal status.');
  const { data, error } = await db.from('quantum_demo_bot_orders')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', orderId).in('status', ['quoted', 'reserved']).is('buy_requested_at', null).select('id').maybeSingle();
  if (error || !data?.id) throw Error('Unattempted Demo quote could not be safely closed.');
}
async function cancelUnattemptedReservations() {
  const nowIso = new Date().toISOString();
  const { data: expiredQuotes, error: expiryError } = await db.from('quantum_demo_bot_orders')
    .update({ status: 'expired', updated_at: nowIso })
    .eq('user_id', USER).eq('status', 'quoted').is('buy_requested_at', null)
    .lte('quote_expires_at', nowIso).select('id');
  if (expiryError) throw Error('Expired Demo quotes could not be closed safely.');
  const { data: rows, error } = await db.from('quantum_demo_bot_orders')
    .select('id')
    .eq('user_id', USER)
    .eq('status', 'reserved')
    .is('buy_requested_at', null)
    .limit(100);
  if (error) throw Error('Unattempted Demo reservations could not be checked safely.');
  for (const row of rows || []) await closeUnattemptedOrder(row.id, 'cancelled');
  const closedCount = (expiredQuotes?.length || 0) + (rows?.length || 0);
  if (closedCount) log('Closed expired quotes and released unattempted reservations', String(closedCount));
  return closedCount;
}
async function recordProblem(reason) { lastError = reason; await db.from('quantum_demo_bot_control').update({ last_error: reason.slice(0,180), updated_at: new Date().toISOString() }).eq('user_id', USER); }
async function recordNoEntry(code) {
  const now = Date.now();
  if (code === lastNoEntryCode && now - lastNoEntryAt < 60_000 && lastError === 'No entry: ' + code) return;
  lastNoEntryCode = code; lastNoEntryAt = now;
  await recordProblem('No entry: ' + code);
  log('No entry', code);
}
async function updateCandidateEvent(id, values) {
  if (!id) return;
  const { error } = await db.from('quantum_demo_candidate_events')
    .update({ ...values, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', USER);
  if (error) throw Error('Candidate decision could not be written to the Demo journal.');
}
async function settleCandidateEvent(orderId, final) {
  const { error } = await db.from('quantum_demo_candidate_events').update({
    decision: 'TRADED', trade_reason: 'Broker contract purchase was confirmed and reconciled.', skip_reason: null,
    settlement: final.finalStatus, net_profit: final.profit, settled_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }).eq('order_id', orderId).eq('user_id', USER);
  if (error) log('Settled candidate details could not be refreshed', String(error.message || 'journal update failed'));
}
async function blocklyRiskStake(row) {
  if (!row.trade_plan || row.trade_plan.contractFamily !== 'OPTIONS') return { allowed: true, stake: Number(row.stake), consecutiveLosses: 0, martingaleStep: 0 };
  const { data, error } = await db.from('quantum_demo_bot_orders')
    .select('status,profit,stake,settled_at')
    .eq('user_id', USER).eq('control_version', row.control_version)
    .in('status', ['won','lost','sold']).not('settled_at', 'is', null)
    .order('settled_at', { ascending: false }).limit(1000);
  if (error || !Array.isArray(data)) throw Error('Blockly session P/L could not be confirmed; run stopped before any new purchase.');
  const sessionProfit = data.reduce((sum, order) => sum + Number(order.profit || 0), 0);
  if (sessionProfit >= Number(row.session_take_profit)) {
    await stopRun('Blockly session take profit reached.');
    return { allowed: false, code: 'SESSION_RISK_LIMIT_REACHED' };
  }
  if (sessionProfit <= -Number(row.session_stop_loss)) {
    await stopRun('Blockly session stop loss reached.');
    return { allowed: false, code: 'SESSION_RISK_LIMIT_REACHED' };
  }
  const risk = calculateDemoMartingaleStake({
    baseStake: Number(row.stake),
    multiplier: 1,
    settledOrders: data,
    sessionProfit,
    sessionStopLoss: Number(row.session_stop_loss),
    maxSteps: MAX_DEMO_MARTINGALE_STEPS,
  });
  if (!risk.allowed) {
    await stopRun(risk.code === 'MARTINGALE_STEPS_EXHAUSTED'
      ? 'Demo martingale step cap reached; session stopped before the next purchase.'
      : 'Next Demo stake would breach the session stop-loss; session stopped before purchase.');
    return risk;
  }
  if (risk.martingaleStep > 0) {
    log('Demo martingale stake selected', `step ${risk.martingaleStep}/${MAX_DEMO_MARTINGALE_STEPS} · USD ${risk.stake.toFixed(2)}`);
  }
  return risk;
}
const DIGIT_STRATEGY_MODELS = new Set(['DIGIT_ANALYSIS','ODD_EVEN','SEQUENTIAL_ANALYSIS']);
function signalForRun(row, history, index) {
  if (row.trade_plan?.contractFamily === 'OPTIONS') return freeBotDigitsSignal(history, row.trade_plan);
  const strategy = STRATEGIES[index];
  // Strategy-start stores validated market/contract settings separately and leaves trade_plan empty.
  // Regent Parity still needs the observed rate from its 300-tick sample for the Demo pilot gate.
  if (strategy?.model === 'ODD_EVEN') return freeBotDigitsSignal(history, { strategyId: strategy.id });
  if (row.contract_family !== 'MULTIPLIER' && !DIGIT_STRATEGY_MODELS.has(strategy?.model)) return freeBotRiseFallSignal(history);
  return signals(history)[index];
}
const numericContractSpot = value => {
  if (value === null || value === undefined || value === '') return null;
  const spot = Number(value); return Number.isFinite(spot) && spot >= 0 ? spot : null;
};
async function recordVerifiedEntrySpot(orderId, snapshot, purchase, expected) {
  if (!snapshot || String(snapshot.contract_id) !== String(purchase.contractId) ||
    (/^[0-9]+$/.test(String(expected.accountId)) && String(snapshot.account_id) !== String(expected.accountId)) ||
    snapshot.underlying_symbol !== expected.market || snapshot.contract_type !== expected.contractType ||
    snapshot.currency !== expected.currency ||
    String(snapshot.transaction_ids?.buy) !== String(purchase.buyTransactionId) ||
    !Number.isFinite(Number(snapshot.buy_price)) ||
    Math.abs(Number(snapshot.buy_price) - Number(purchase.buyPrice)) > 0.011) return;
  const entrySpot = numericContractSpot(snapshot.entry_spot);
  if (entrySpot === null) return;
  const { error } = await db.from('quantum_demo_bot_orders').update({ entry_spot: entrySpot, updated_at: new Date().toISOString() })
    .eq('id', orderId).eq('status', 'open').is('entry_spot', null);
  if (error) log('Entry spot was not added to the activity ledger', String(error.message || 'database update failed'));
}
async function recordVerifiedFinalSpots(orderId, final) {
  const values = {};
  if (final.entrySpot !== null) values.entry_spot = final.entrySpot;
  if (final.exitSpot !== null) values.exit_spot = final.exitSpot;
  if (!Object.keys(values).length) return;
  values.updated_at = new Date().toISOString();
  const { error } = await db.from('quantum_demo_bot_orders').update(values).eq('id', orderId);
  if (error) log('Final contract spots were not added to the activity ledger', String(error.message || 'database update failed'));
}
async function settleContract(session, orderId, purchase, contract, stake) {
  try {
    const reply = await session.request('proposal_open_contract', { proposal_open_contract: 1, contract_id: Number(purchase.contractId) }, 10_000);
    const expected = { market: control?.market_symbol || 'R_100', contractType: contract.contract_type, currency: control?.currency || 'USD', accountId: control?.account_id };
    await recordVerifiedEntrySpot(orderId, reply?.proposal_open_contract, purchase, expected);
    const final = verifiedFinalContract(reply?.proposal_open_contract, { contractId: purchase.contractId, ...expected, stake, buyTransactionId: purchase.buyTransactionId, ...(contract.barrier !== undefined ? { barrier: contract.barrier } : {}), ...(contract.multiplier !== undefined ? { multiplier: contract.multiplier } : {}) });
    if (final) {
      const result = await rpc('quantum_demo_settle', { p_user_id: USER, p_order_id: orderId, p_contract_id: final.contractId, p_tx_id: purchase.buyTransactionId, p_status: final.finalStatus, p_buy: final.buyPrice, p_sell: final.sellPrice });
      if (result?.settled !== true) throw Error('Deriv settlement could not be recorded; purchases remain blocked.');
      await recordVerifiedFinalSpots(orderId, final);
      await db.from('quantum_demo_bot_orders').update({ pending_reason: null, reconciliation_status: 'settled_confirmed' }).eq('id', orderId).eq('status', final.finalStatus);
      await settleCandidateEvent(orderId, final);
      recovery = settleRecovery(recovery, { finalStatus: final.finalStatus, profit: final.profit, settledAt: Date.now() });
      log('Deriv Demo contract settled', final.finalStatus + ' · ' + final.contractId);
      return result;
    }
    if (reply?.proposal_open_contract?.is_sold) throw Error('Final Deriv contract did not match the reserved order.');
    await db.from('quantum_demo_bot_orders').update({ pending_reason: 'Waiting for Deriv to confirm contract settlement.', reconciliation_status: 'contract_open_confirmed' }).eq('id', orderId).eq('status', 'open');
    log('Deriv Demo contract remains open; keeping it pending while scanning continues', purchase.contractId);
    return { settled: false, contractId: purchase.contractId };
  } catch (error) {
    log('Deriv settlement check failed; confirmed contract remains pending', purchase.contractId);
    return { settled: false, contractId: purchase.contractId, checkError: error instanceof Error ? error.message : 'status unavailable' };
  }
}
async function reconcilePendingOrders() {
  const now = Date.now();
  if (busy || now < nextReconcileAt) return;
  nextReconcileAt = now + RECONCILE_INTERVAL_MS;
  busy = true;
  let session = null;
  try {
    await cancelUnattemptedReservations();
    const { data: rows, error } = await db.from('quantum_demo_bot_orders')
    .select('id,account_id,control_version,bot_id,market_symbol,contract_type,contract_family,multiplier,barrier,stake,currency,buy_price,buy_transaction_id,contract_id,buy_requested_at,status')
    .eq('user_id', USER).in('status', ['buy_unknown','open'])
    .order('created_at', { ascending: true }).limit(1);
    if (error) throw Error('Uncertain Demo orders cannot be reconciled from the ledger.');
    if (!rows?.length) { nextReconcileAt = 0; accountCheckRetryAt = 0; return; }
    const accountId = rows[0].account_id;
    const currency = rows[0].currency || 'USD';
    if (accountId !== control?.account_id || rows.some(order => order.account_id !== accountId || (order.currency || 'USD') !== currency))
      throw Error('Pending Demo orders do not match one verified account and currency.');
    const { token, account } = await readDemoAccount(0.01, currency);
    if (account.account_id !== accountId) throw Error('Selected Demo account changed; uncertain order remains blocked.');
    session = await openDemoSession(token, account.account_id);
    accountCheckRetryAt = 0;
    for (const order of rows) {
      let transaction = null;
      if (order.status === 'buy_unknown') {
        const requestedAt = Math.floor(new Date(order.buy_requested_at).getTime() / 1000);
        if (!Number.isSafeInteger(requestedAt) || requestedAt <= 0) throw Error('Uncertain Demo order has no valid purchase request time.');
        const from = Math.max(0, requestedAt - 5);
        const through = requestedAt + 60;
        const statement = await session.request('statement', { statement: 1, action_type: 'buy', date_from: from, date_to: Math.min(Math.floor(Date.now() / 1000), through), description: 1, limit: 999 });
        const candidates = (statement?.statement?.transactions || []).filter(item =>
          item.action_type === 'buy' && Number.isSafeInteger(item.contract_id) && Number.isSafeInteger(item.transaction_id) &&
          Math.abs(Math.abs(Number(item.amount)) - Number(order.stake)) < 0.011 &&
          Number(item.transaction_time) >= from && Number(item.transaction_time) <= through &&
          typeof item.shortcode === 'string' && item.shortcode.startsWith(order.contract_type + '_' + order.market_symbol + '_'));
        const verified = [];
        for (const candidate of candidates) {
          const [usedContract, usedTransaction] = await Promise.all([
            db.from('quantum_demo_bot_orders').select('id').eq('user_id', USER).eq('contract_id', String(candidate.contract_id)).neq('id', order.id).limit(1),
            db.from('quantum_demo_bot_orders').select('id').eq('user_id', USER).eq('buy_transaction_id', String(candidate.transaction_id)).neq('id', order.id).limit(1)
          ]);
          if (usedContract.error || usedTransaction.error) throw Error('Existing Demo order assignments could not be verified.');
          if (usedContract.data?.length || usedTransaction.data?.length) continue;
          const reply = await session.request('proposal_open_contract', { proposal_open_contract: 1, contract_id: candidate.contract_id }, 10_000);
          const contract = reply?.proposal_open_contract;
          const buyPrice = Number(contract?.buy_price);
          if (String(contract?.contract_id) !== String(candidate.contract_id) || (/^[0-9]+$/.test(String(order.account_id)) && String(contract?.account_id) !== String(order.account_id)) ||
            contract?.underlying_symbol !== order.market_symbol || contract?.contract_type !== order.contract_type || contract?.currency !== (order.currency || 'USD') ||
            String(contract?.transaction_ids?.buy) !== String(candidate.transaction_id) ||
            Math.abs(Math.abs(Number(candidate.amount)) - buyPrice) > 0.011 || buyPrice > Number(order.stake) ||
            (order.barrier !== null && String(contract?.barrier ?? '') !== String(order.barrier)) ||
            (order.multiplier !== null && Number(contract?.multiplier) !== Number(order.multiplier))) continue;
          const purchase = { contractId: String(candidate.contract_id), buyTransactionId: String(candidate.transaction_id), buyPrice };
          verified.push({ reply, purchase });
        }
        if (verified.length !== 1) {
          await recordProblem(verified.length ? 'Multiple Deriv purchases match an uncertain order; manual reconciliation is required.' : 'No matching Deriv transaction yet; this order stays pending and all new purchases remain blocked.');
          continue;
        }
        transaction = verified[0].purchase;
        const opened = await db.from('quantum_demo_bot_orders').update({
          status: 'open', reconciliation_status: 'contract_open_confirmed', pending_reason: 'Deriv statement and open contract confirmed; waiting for settlement.', contract_id: transaction.contractId, buy_transaction_id: transaction.buyTransactionId,
          buy_price: transaction.buyPrice, opened_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }).eq('id', order.id).eq('status', 'buy_unknown').select('id').maybeSingle();
        if (opened.error || !opened.data) throw Error('Matched Deriv purchase could not be reconciled into the order ledger.');
        await db.from('quantum_demo_candidate_events').update({decision:'TRADED',trade_reason:'Broker contract purchase was confirmed and reconciled.',skip_reason:null,updated_at:new Date().toISOString()}).eq('order_id',order.id).eq('user_id',USER);
        const contract = verified[0].reply?.proposal_open_contract;
        const final = verifiedFinalContract(contract, {
          contractId: transaction.contractId, market: order.market_symbol, contractType: order.contract_type,
          stake: Number(order.stake), currency: order.currency || 'USD', accountId: order.account_id,
          buyTransactionId: transaction.buyTransactionId,
          ...(order.barrier !== null ? { barrier: order.barrier } : {}),
          ...(order.multiplier !== null ? { multiplier: Number(order.multiplier) } : {})
        });
        if (final) {
          const result = await rpc('quantum_demo_settle', {
            p_user_id: USER, p_order_id: order.id, p_contract_id: final.contractId,
            p_tx_id: transaction.buyTransactionId, p_status: final.finalStatus,
            p_buy: final.buyPrice, p_sell: final.sellPrice
          });
          if (result?.settled !== true) throw Error('Recovered contract settlement was rejected by the Demo ledger: ' + String(result?.code || 'unknown'));
          await recordVerifiedFinalSpots(order.id, final);
          await settleCandidateEvent(order.id, final);
          log('Uncertain purchase reconciled and settled', final.finalStatus + ' · ' + final.contractId);
        } else {
          await recordVerifiedEntrySpot(order.id, contract, transaction, {
            market: order.market_symbol, contractType: order.contract_type,
            currency: order.currency || 'USD', accountId: order.account_id
          });
          log('Uncertain purchase remains pending after verified contract lookup', String(transaction.contractId) + ' · sold=' + Boolean(contract?.is_sold));
        }
        continue;
      }
      transaction = { contractId: String(order.contract_id), buyTransactionId: String(order.buy_transaction_id), buyPrice: Number(order.buy_price) };
      const reply = await session.request('proposal_open_contract', { proposal_open_contract: 1, contract_id: Number(transaction.contractId) }, 10_000);
      const contract = reply?.proposal_open_contract;
      await recordVerifiedEntrySpot(order.id, contract, transaction, {
        market: order.market_symbol, contractType: order.contract_type,
        currency: order.currency || 'USD', accountId: order.account_id
      });
      const final = verifiedFinalContract(contract, {
        contractId: transaction.contractId, market: order.market_symbol,
        contractType: order.contract_type, stake: Number(order.stake),
        currency: order.currency || 'USD', accountId: order.account_id,
        buyTransactionId: transaction.buyTransactionId,
        ...(order.barrier !== null ? { barrier: order.barrier } : {}),
        ...(order.multiplier !== null ? { multiplier: Number(order.multiplier) } : {})
      });
      if (final) {
        const result = await rpc('quantum_demo_settle', {
          p_user_id: USER, p_order_id: order.id, p_contract_id: final.contractId,
          p_tx_id: transaction.buyTransactionId, p_status: final.finalStatus,
          p_buy: final.buyPrice, p_sell: final.sellPrice
        });
        if (result?.settled !== true) throw Error('Recovered contract settlement was rejected by the Demo ledger: ' + String(result?.code || 'unknown'));
        await recordVerifiedFinalSpots(order.id, final);
        await settleCandidateEvent(order.id, final);
        log('Open Demo contract reconciled and settled', final.finalStatus + ' · ' + final.contractId);
      } else {
        log(contract?.is_sold
          ? 'Deriv marked the contract sold but settlement verification failed (' + finalContractFailureReason(contract, {
            contractId: transaction.contractId, market: order.market_symbol,
            contractType: order.contract_type, stake: Number(order.stake),
            currency: order.currency || 'USD', accountId: order.account_id,
            buyTransactionId: transaction.buyTransactionId,
            ...(order.barrier !== null ? { barrier: order.barrier } : {}),
            ...(order.multiplier !== null ? { multiplier: Number(order.multiplier) } : {})
          }) + '); keeping it pending'
          : 'Deriv contract is still open; keeping it pending',
          String(transaction.contractId) + ' · sold=' + Boolean(contract?.is_sold) +
          ' · status=' + String(contract?.status || 'unknown'));
      }
    }
  } finally {
    if (session) session.close();
    busy = false;
  }
}
async function resolveShadowCandidateOutcomes(ticks, market) {
  if (shadowResolverBusy || !Array.isArray(ticks) || ticks.length < 2) return;
  const firstEpoch = Number(ticks[0]?.epoch);
  const lastEpoch = Number(ticks[ticks.length - 1]?.epoch);
  if (!Number.isSafeInteger(firstEpoch) || !Number.isSafeInteger(lastEpoch) || firstEpoch >= lastEpoch) return;
  shadowResolverBusy = true;
  try {
    const { data: candidates, error } = await db.from('quantum_demo_candidate_events')
      .select('id,tick_epoch,requested_contract,ask_price,payout,skip_reason')
      .eq('user_id', USER).eq('bot_id', 'nexus-flow').eq('market_symbol', market)
      .eq('decision', 'SKIPPED').is('order_id', null).is('settlement', null)
      .ilike('skip_reason', '%shadow mode%')
      .gte('tick_epoch', firstEpoch - 1).lte('tick_epoch', lastEpoch - 1)
      .not('ask_price', 'is', null).not('payout', 'is', null)
      .order('tick_epoch', { ascending: true }).limit(HISTORY_SIZE);
    if (error || !Array.isArray(candidates) || !candidates.length) return;
    for (const candidate of candidates) {
      const contract = candidate.requested_contract || {};
      const kind = String(contract.contract_type || '').toUpperCase();
      if (!['DIGITEVEN', 'DIGITODD'].includes(kind) ||
          Number(contract.duration) !== 1 || String(contract.duration_unit || '') !== 't') continue;
      const entryEpoch = Number(candidate.tick_epoch);
      const outcomeTick = ticks.find(tick => Number(tick?.epoch) === entryEpoch + 1);
      if (!Number.isSafeInteger(entryEpoch) || !outcomeTick || outcomeTick.symbol !== market) continue;
      const quote = Number(outcomeTick.quote ?? outcomeTick.price);
      const pip = Number(outcomeTick.pip_size);
      if (!Number.isFinite(quote) || !Number.isInteger(pip) || pip < 0 || pip > 12) continue;
      const digit = Math.floor(Math.abs(quote * (10 ** pip)) + 1e-7) % 10;
      const won = kind === 'DIGITEVEN' ? digit % 2 === 0 : digit % 2 === 1;
      const ask = Number(candidate.ask_price), payout = Number(candidate.payout);
      if (!Number.isFinite(ask) || ask <= 0 || !Number.isFinite(payout) || payout <= 0) continue;
      const { error: updateError } = await db.from('quantum_demo_candidate_events').update({
        settlement: won ? 'SHADOW_WON' : 'SHADOW_LOST',
        net_profit: won ? payout - ask : -ask,
        settled_at: new Date(Number(outcomeTick.epoch) * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', candidate.id).eq('user_id', USER).eq('decision', 'SKIPPED').is('settlement', null);
      if (updateError) log('Shadow outcome could not be journaled', String(updateError.message || 'update failed'));
      else log('Shadow outcome recorded', kind + ' · ' + (won ? 'hypothetical win' : 'hypothetical loss'));
    }
  } catch (error) {
    log('Shadow outcome scan deferred', String(error?.message || error));
  } finally {
    shadowResolverBusy = false;
  }
}

async function executeCandidate(row, candidate, signal) {
  if (busy || stopped) return; busy = true;
  let orderId = null; let marked = false; let sentBuy = false; let candidateEventId = null;
  try {
    const eventSeed = { user_id: USER, account_id: row.account_id, control_version: row.control_version,
      bot_id: candidate.botId, market_symbol: row.market_symbol || 'R_100', signal_kind: signal.kind,
      signal_score: Number.isFinite(Number(signal.historicalPercent)) ? Number(signal.historicalPercent) : null,
      signal_sample_size: Number.isInteger(Number(signal.sampleSize)) ? Number(signal.sampleSize) : null,
      tick_epoch: candidate.tickEpoch, requested_contract: candidate.contract,
      currency: row.currency || 'USD', stake: Number(row.stake), quote_aware_status: 'NOT_YET_VALIDATED', decision: 'PENDING' };
    const { data: event, error: eventError } = await db.from('quantum_demo_candidate_events')
      .insert(eventSeed).select('id').single();
    if (eventError?.code === '23505') { log('Duplicate candidate tick already journaled', String(candidate.tickEpoch)); return; }
    if (eventError || !event?.id) throw Error('Candidate journal is unavailable; no Demo purchase will be attempted.');
    candidateEventId = event.id;
    const skipCandidate = async (reason, extra = {}) => {
      await updateCandidateEvent(candidateEventId, { decision: 'SKIPPED', skip_reason: String(reason).slice(0, 180), ...extra });
      await recordNoEntry(reason);
    };
    const latest = await readControl();
    if (!latest || latest.mode !== 'running' || latest.control_version !== row.control_version || latest.bot_id !== candidate.botId || latest.account_id !== row.account_id || !await acquireLease(row)) throw Error('Run stopped or worker lease changed before quote.');
      if (!isWithinEntryWindow(candidate.tickEpoch, Date.now())) { await skipCandidate('ENTRY_WINDOW_EXPIRED'); return; }
    const currency = row.currency || 'USD';
    const market = row.market_symbol || 'R_100';
    const risk = await blocklyRiskStake(row);
    if (!risk.allowed) { await skipCandidate(risk.code || 'STAKE_RISK_GUARD'); return; }
    const stake = risk.stake;
    const strategy = STRATEGIES.find(item => item.id === candidate.botId);
    const contractFamily = row.contract_family || 'OPTIONS';
    const configuration = {
      marketSymbol: market, currency, contractFamily,
      contractType: candidate.contract.contract_type,
      duration: contractFamily === 'MULTIPLIER' ? null : Number(candidate.contract.duration ?? 1),
      durationUnit: contractFamily === 'MULTIPLIER' ? null : String(candidate.contract.duration_unit || 't'),
      barrier: candidate.contract.barrier ?? null,
      multiplier: contractFamily === 'MULTIPLIER' ? Number(candidate.contract.multiplier ?? row.multiplier) : null,
    };
    const plan = row.trade_plan;
    const isExplicitBlocklyPlan = plan?.contractFamily === 'OPTIONS' &&
      plan?.demoAuthorized === true && plan?.strategyId === candidate.botId &&
      plan?.marketSymbol === market && plan?.currency === currency &&
      plan?.marketCategory === row.market_category && plan?.duration === 1 &&
      plan?.durationUnit === 't' && plan?.tradeTypeCategory === 'digits' &&
      plan?.tradeType === 'evenodd';
    const pilotResearchMode = !isExplicitBlocklyPlan && await researchPilotOpen();
    const flowGate = pilotResearchMode ? evaluateAdaptiveDemoFlow(history, signal) : null;
    const priorOrders = await activeOrderState();
    if (priorOrders.total > 0) { await skipCandidate('PRIOR_PURCHASE_UNRESOLVED'); return; }
    if (pilotResearchMode && !flowGate?.allowed) {
      const detail = flowGate ? `score=${(flowGate.flowScore * 100).toFixed(1)}% threshold=${(flowGate.threshold * 100).toFixed(1)}% short=${(flowGate.shortRate * 100).toFixed(1)}% medium=${(flowGate.mediumRate * 100).toFixed(1)}% long=${(flowGate.longRate * 100).toFixed(1)}%` : 'insufficient market data';
      await skipCandidate('ADAPTIVE_FLOW_GATE_BLOCKED ' + detail);
      return;
    }
    const readiness = { allowed: false, code: 'SETTLED_DEMO_CALIBRATION_REQUIRED', evidence: null };
    const { token, account } = await readDemoAccount(stake, currency);
    if (account.account_id !== row.account_id) throw Error('Selected Demo account changed while the run was active.');
    if (!trading?.isOpen?.() || trading.accountId !== account.account_id) {
      closeTrading();
      trading = await openDemoSession(token, account.account_id);
    }
    const availability = await trading.request('contracts_for', { contracts_for: market });
    const originalDuration = Number(candidate.contract.duration ?? 1);
    const contractResolution = resolveContractAvailability(availability?.contracts_for?.available, candidate.contract, row.market_category, { allowMinimumTickDuration: false });
    if (contractResolution.reason) { await updateCandidateEvent(candidateEventId, { decision: 'SKIPPED', skip_reason: contractResolution.reason }); await recordProblem(contractResolution.reason); log('Skipped unsupported contract', contractResolution.reason); return; }
    candidate = { ...candidate, contract: contractResolution.contract };
    if (Number(candidate.contract.duration) !== originalDuration) { await skipCandidate('CONTRACT_DURATION_MISMATCH'); return; }
    const proposalRequest = { proposal: 1, amount: stake, basis: 'stake', currency, underlying_symbol: market,
      ...(row.contract_family === 'MULTIPLIER' ? { contract_type: candidate.contract.contract_type, multiplier: candidate.contract.multiplier,
        limit_order: { stop_loss: Number(row.per_trade_stop_loss), take_profit: Number(row.per_trade_take_profit) } } : candidate.contract) };
    const quoteReply = await trading.request('proposal', proposalRequest, QUOTE_LIFETIME_MS);
    const quoteAt = Date.now(); const quote = quoteReply?.proposal;
    if (!isWithinEntryWindow(candidate.tickEpoch, quoteAt)) { await skipCandidate('ENTRY_WINDOW_EXPIRED'); return; }
    const quoteIdentity = { market, currency, contractType: candidate.contract.contract_type,
      request: proposalRequest, echoReq: quoteReply?.echo_req, accountId: account.account_id, sessionAccountId: trading.accountId, now: quoteAt,
      ...(candidate.contract.multiplier !== undefined ? { multiplier: candidate.contract.multiplier, stopLoss: Number(row.per_trade_stop_loss), takeProfit: Number(row.per_trade_take_profit) } : {}) };
    if (!validBrokerProposal(quote, stake, quoteIdentity)) { await skipCandidate('QUOTE_IDENTITY_OR_PRICE_MISMATCH', { quote_received_at: new Date(quoteAt).toISOString(), ask_price: Number(quote?.ask_price) || null, payout: Number(quote?.payout) || null, proposal_id: quote?.id || null, quote_spot: Number(quote?.spot) || null, quote_date_start: Number(quote?.date_start) || null, quote_spot_time: Number(quote?.spot_time) || null, quote_longcode: typeof quote?.longcode === 'string' ? quote.longcode.slice(0, 500) : null }); return; }
    const askPrice = Number(quote.ask_price), payoutAmount = Number(quote.payout);
    const breakEvenProbability = askPrice / payoutAmount;
    const quoteAwareStatus = 'NOT_YET_VALIDATED';
    await updateCandidateEvent(candidateEventId, { requested_contract: proposalRequest, stake,
      ask_price: askPrice, payout: payoutAmount, proposal_id: quote.id,
      quote_spot: Number(quote.spot), quote_date_start: Number(quote.date_start), quote_longcode: quote.longcode,
      quote_received_at: new Date(quoteAt).toISOString(), quote_spot_time: Number(quote.spot_time) || null,
      break_even_probability: breakEvenProbability, quote_aware_status: quoteAwareStatus });
    const settledReply = await db.from('quantum_demo_bot_orders')
      .select('bot_id,strategy_version,market_symbol,contract_type,duration,duration_unit,contract_family,currency,status,profit,settled_at')
      .eq('user_id', USER).eq('account_id', account.account_id).eq('market_symbol', market)
      .eq('contract_type', candidate.contract.contract_type).eq('duration', Number(candidate.contract.duration ?? 1))
      .eq('duration_unit', String(candidate.contract.duration_unit || 't')).eq('contract_family', contractFamily)
      .eq('currency', currency).in('bot_id', STRATEGIES.map(item => item.id))
      .in('status', ['won','lost','sold']).not('settled_at', 'is', null).not('profit', 'is', null)
      .order('settled_at', { ascending: false }).limit(20000);
    if (settledReply.error || !Array.isArray(settledReply.data)) throw Error('Settled Demo calibration ledger unavailable; no purchase allowed.');
    const shadowReply = await db.from('quantum_demo_candidate_events')
      .select('bot_id,strategy_version,market_symbol,signal_kind,requested_contract,currency,settlement,net_profit,settled_at')
      .eq('user_id', USER).eq('account_id', account.account_id).eq('bot_id', candidate.botId)
      .eq('market_symbol', market).eq('currency', currency)
      .in('settlement', ['SHADOW_WON','SHADOW_LOST']).not('settled_at', 'is', null)
      .not('net_profit', 'is', null).order('settled_at', { ascending: false }).limit(20000);
    if (shadowReply.error || !Array.isArray(shadowReply.data)) throw Error('Shadow calibration ledger unavailable; no purchase allowed.');
    const cohort = {};
    for (const item of STRATEGIES) {
      const rows = settledReply.data.filter(x => x.bot_id === item.id && x.strategy_version === item.version &&
        x.market_symbol === market && x.contract_type === candidate.contract.contract_type &&
        Number(x.duration) === Number(candidate.contract.duration ?? 1) &&
        x.duration_unit === String(candidate.contract.duration_unit || 't') &&
        x.contract_family === contractFamily && x.currency === currency);
      if (item.id === candidate.botId) {
        const shadows = shadowReply.data.filter(x => x.bot_id === item.id && x.strategy_version === item.version &&
          x.market_symbol === market && x.currency === currency &&
          x.requested_contract?.contract_type === candidate.contract.contract_type &&
          Number(x.requested_contract?.duration) === Number(candidate.contract.duration ?? 1) &&
          String(x.requested_contract?.duration_unit || '') === String(candidate.contract.duration_unit || 't'))
          .map(x => ({ status: x.settlement === 'SHADOW_WON' ? 'won' : 'lost',
            profit: x.net_profit, settled_at: x.settled_at }));
        rows.push(...shadows);
      }
      cohort[item.id] = summarizeSettledDemoOrders(rows);
    }
    const strategyStats = cohort[candidate.botId];
    const selection = strategyStats?.sampleSize >= 1000
      ? { selected: true, status: 'validated', stats: strategyStats, reason: null }
      : { selected: false, status: 'shadow mode — not yet validated',
          reason: 'INSUFFICIENT_SETTLED_SAMPLE', stats: null, observedStats: strategyStats };
    const economics = evaluateSettledQuoteEdge(selection, quote, 0);
    const validatedEdge = selection.selected && economics.allowed;
    const calibrationAllowed = candidate.botId !== 'nexus-flow' && pilotResearchMode && flowGate?.allowed === true;
    await updateCandidateEvent(candidateEventId, { strategy_version: strategy?.version || null,
      quote_aware_status: selection.selected ? 'CALIBRATED' : 'NOT_YET_VALIDATED',
      selector_sample_size: selection.stats?.sampleSize ?? cohort[candidate.botId]?.sampleSize ?? 0,
      selector_win_rate: selection.stats?.winRate ?? cohort[candidate.botId]?.winRate ?? null,
      selector_wilson_lower: selection.stats?.wilsonLower ?? cohort[candidate.botId]?.wilsonLower ?? null,
      selector_wilson_upper: selection.stats?.wilsonUpper ?? cohort[candidate.botId]?.wilsonUpper ?? null,
      selector_net_profit: selection.stats?.netProfit ?? cohort[candidate.botId]?.netProfit ?? null,
      selector_max_drawdown: selection.stats?.maxDrawdown ?? cohort[candidate.botId]?.maxDrawdown ?? null });
    if (!validatedEdge && !calibrationAllowed) {
      const reason = !selection.selected ? 'shadow mode — not yet validated' : economics.code;
      await skipCandidate(reason, { quote_aware_status: selection.selected ? 'CALIBRATED' : 'NOT_YET_VALIDATED',
        ask_price: askPrice, payout: payoutAmount, proposal_id: quote.id,
        quote_received_at: new Date(quoteAt).toISOString(), quote_spot_time: Number(quote.spot_time) || null,
        break_even_probability: economics.breakEvenProbability ?? breakEvenProbability });
      return;
    }
    const stillCurrent = signalForRun(row, history, STRATEGIES.findIndex(x => x.id === row.bot_id));
    if (stillCurrent.kind !== signal.kind || (stillCurrent.barrier ?? null) !== (signal.barrier ?? null)) { await skipCandidate('SIGNAL_CHANGED_DURING_QUOTE'); return; }
    const currentControl = await readControl();
    if (!currentControl || currentControl.mode !== 'running' || currentControl.control_version !== row.control_version || !await acquireLease(row)) throw Error('Stop or lease change before reservation.');
    const orderState = await activeOrderState();
    // Only this candidate's reservation may remain when the purchase gate runs.
    const checks = tenXChecks({ account, flags: { authorized: USER === process.env.DERIV_DEMO_PILOT_USER_ID, realMoneyDisabled: account.account_type === 'demo' }, control: { mode: 'running', control_version: row.control_version, currency }, leaseOwned: true, stake, bot: { id: candidate.botId, market, minTicks: isExplicitBlocklyPlan ? (Number(risk.consecutiveLosses || 0) > 0 ? Math.max(BLOCKLY_INITIAL_TICKS, Number(plan.recoveryDigits)) : BLOCKLY_INITIAL_TICKS) : HISTORY_SIZE }, signal: { ...signal, prediction: signal.prediction ?? signal.kind }, marketHistory: history, now: Date.now(), quote, proposal: proposalRequest, recovery, openOrderCount: orderState.open + orderState.buyUnknown, ambiguousOrderCount: orderState.reserved + orderState.foreignActive, previousBuyAt: lastBuyAt, minCooldownMs: BUY_COOLDOWN_MS, requireRecoveryGate: !isExplicitBlocklyPlan });
    if (!checks.passed) { const reason = 'GOLDEN_RULE_10X: ' + checks.failed.join(', '); await updateCandidateEvent(candidateEventId, { decision: 'SKIPPED', skip_reason: reason.slice(0, 180), ask_price: askPrice, payout: payoutAmount, proposal_id: quote.id, quote_received_at: new Date(quoteAt).toISOString(), quote_spot_time: Number(quote.spot_time) || null, break_even_probability: breakEvenProbability }); await recordProblem(reason); return; }
    if (!isWithinEntryWindow(candidate.tickEpoch, Date.now())) { await skipCandidate('ENTRY_WINDOW_EXPIRED'); return; }
    const { data: created, error } = await db.from('quantum_demo_bot_orders').insert({ request_id: randomUUID(), user_id: USER, account_id: account.account_id, control_version: row.control_version, bot_id: candidate.botId, strategy_version: strategy?.version || null, market_symbol: market, signal_kind: signal.kind, contract_type: candidate.contract.contract_type, contract_family: row.contract_family || 'OPTIONS', multiplier: row.contract_family === 'MULTIPLIER' ? candidate.contract.multiplier : null, barrier: candidate.contract.barrier ?? null, duration: row.contract_family === 'MULTIPLIER' ? null : Number(candidate.contract.duration ?? 1), duration_unit: row.contract_family === 'MULTIPLIER' ? null : String(candidate.contract.duration_unit || 't'), tick_epoch: candidate.tickEpoch, currency, stake, ask_price: Number(quote.ask_price), payout: Number(quote.payout), proposal_id: quote.id, quote_expires_at: new Date(quoteAt + QUOTE_LIFETIME_MS).toISOString(), status: 'quoted' }).select('id').single();
    if (error || !created?.id) throw Error('Could not persist Demo proposal reservation.'); orderId = created.id;
    await updateCandidateEvent(candidateEventId, { order_id: orderId });
    const reserve = await rpc('quantum_demo_reserve', { p_user_id: USER, p_order_id: orderId, p_version: row.control_version });
    if (reserve?.allowed !== true) { await closeUnattemptedOrder(orderId, 'rejected'); orderId = null; await skipCandidate('ORDER_RESERVATION_REFUSED: ' + String(reserve?.code || 'UNKNOWN')); return; }
    if (!isWithinEntryWindow(candidate.tickEpoch, Date.now())) {
      await closeUnattemptedOrder(orderId, 'expired'); orderId = null;
      await skipCandidate('ENTRY_WINDOW_EXPIRED'); return;
    }
    const owned = await acquireLease(row); const orderStateAtPurchase = await activeOrderState();
    if (!owned) {
      await closeUnattemptedOrder(orderId, 'cancelled'); orderId = null;
      closeFeed(); closeTrading(); control = null;
      log('Run lease changed before purchase; unattempted reservation released.');
      return;
    }
    const proposalVerified = validBrokerProposal(quote, stake, { ...quoteIdentity, now: Date.now() });
    const accountVerified = isVerifiedDemoAccount(account, account.account_id, stake, currency);
    const quoteFresh = quoteAt + QUOTE_LIFETIME_MS > Date.now();
    const allowed = safeToPurchase({ operatorAllowed: true, globalBuyFlag: process.env.DERIV_DEMO_BROKER_BUY_ENABLED === 'true', workerAuthorized: process.env.SENFX_QUANTUM_DEMO_BROKER_EXECUTION_ENABLED === 'true', runVersion: row.control_version, controlVersion: currentControl.control_version, leaseValid: true, accountVerified, proposalVerified: proposalVerified && quoteFresh, openOrders: orderStateAtPurchase.open, reservedOrders: orderStateAtPurchase.reserved, buyUnknownOrders: orderStateAtPurchase.buyUnknown, foreignActiveOrders: orderStateAtPurchase.foreignActive });
    if (!allowed || !quoteFresh) {
      const failed = [];
      if (row.control_version !== currentControl.control_version) failed.push('control version changed');
      if (!accountVerified) failed.push('Demo account verification');
      if (!proposalVerified) failed.push('quote identity or price');
      if (!quoteFresh) failed.push('quote expired');
      if (orderStateAtPurchase.open + orderStateAtPurchase.buyUnknown !== 0) failed.push('prior purchase unresolved');
      if (orderStateAtPurchase.reserved !== 1) failed.push('reservation count');
      if (orderStateAtPurchase.foreignActive !== 0) failed.push('other Demo order');
      log('Final Demo purchase gate rejected', failed.join(', ') || 'authorization check');
      throw Error('Final Demo purchase gate failed or quote expired.');
    }
    if (!isWithinEntryWindow(candidate.tickEpoch, Date.now())) {
      await closeUnattemptedOrder(orderId, 'expired'); orderId = null;
      await skipCandidate('ENTRY_WINDOW_EXPIRED'); return;
    }
    const marker = await rpc('quantum_demo_mark_attempt', { p_user_id: USER, p_order_id: orderId, p_version: row.control_version });
    if (marker?.allowed !== true) throw Error('Attempt marker refused; no purchase sent.'); marked = true;
    const afterMarker = await readControl();
    if (!afterMarker || afterMarker.mode !== 'running' || afterMarker.control_version !== row.control_version || !await acquireLease(row)) throw Error('Stop reached before broker purchase; unresolved attempt remains blocked.');
    sentBuy = true;
    const buyReply = await trading.request('buy', { buy: quote.id, price: Number(quote.ask_price) }, 7_000);
    const purchase = verifiedBuyResponse(buyReply, Number(quote.ask_price));
    if (!purchase) throw Error('Purchase response uncertain. No retry; reconcile the Demo statement.');
    const { data: opened, error: openError } = await db.from('quantum_demo_bot_orders').update({ status: 'open', pending_reason: null, reconciliation_status: 'contract_open_confirmed', contract_id: purchase.contractId, buy_transaction_id: purchase.buyTransactionId, buy_price: purchase.buyPrice, opened_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', orderId).eq('status', 'buy_unknown').select('id').maybeSingle();
    if (openError || !opened) throw Error('Broker purchase confirmed but ledger update failed; no retry.');
    const tradeReason = isExplicitBlocklyPlan ? 'Passed the existing Blockly execution checks.'
      : validatedEdge ? 'Passed the adaptive live-quote break-even and validated settled-Demo edge checks.'
      : `EXPLORATORY DEMO CALIBRATION · not validated · flow ${(flowGate.flowScore * 100).toFixed(1)}% / gate ${(flowGate.threshold * 100).toFixed(1)}%`;
    await updateCandidateEvent(candidateEventId, { decision: 'TRADED', trade_reason: tradeReason, skip_reason: null });
    const settlement = await settleContract(trading, orderId, purchase, candidate.contract, stake);
    if (settlement.settled && row.trade_plan?.contractFamily === 'OPTIONS') blocklyLossStreak = Number(settlement.profit) < 0 ? blocklyLossStreak + 1 : 0;
    lastBuyAt = Date.now(); lastError = '';
    if (settlement.settled && (Number(settlement.sessionProfit) >= Number(row.session_take_profit) || Number(settlement.sessionProfit) <= -Number(row.session_stop_loss))) log('Session risk limit reached; run stopped.');
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Demo execution error.';
    if (candidateEventId && !sentBuy) {
      try { await updateCandidateEvent(candidateEventId, { decision: 'SKIPPED', skip_reason: reason.slice(0, 180) }); } catch {}
    } else if (candidateEventId && sentBuy) {
      try { await updateCandidateEvent(candidateEventId, { decision: 'PENDING', skip_reason: 'PURCHASE_RESULT_UNCERTAIN: reconcile broker contract before classifying.' }); } catch {}
      if (orderId) { try { await db.from('quantum_demo_bot_orders').update({ pending_reason: 'Buy result unknown; waiting for Deriv reconciliation.', reconciliation_status: 'awaiting_deriv_contract_or_statement' }).eq('id', orderId).eq('status', 'buy_unknown'); } catch {} }
    }
    if (!marked && !sentBuy && /worker lease|lease change/i.test(reason)) {
      closeFeed(); closeTrading(); control = null;
      log('Run lease changed before purchase; this instance stood down.');
      return;
    }
    if (orderId && !marked) {
      const terminalStatus = /quote expired/i.test(reason) ? 'expired' : 'cancelled';
      try { await closeUnattemptedOrder(orderId, terminalStatus); }
      catch { log('Unattempted quote remains for safe reconciliation', orderId); }
    }
    await stopRun(marked || sentBuy ? 'Purchase outcome uncertain; reconcile Deriv contract before restarting.' : reason);
  } finally { busy = false; }
}
function scheduleFeedRetry(ws, reason) {
  if (stopped || (ws && publicSocket !== ws)) return;
  if (publicPingTimer) { clearInterval(publicPingTimer); publicPingTimer = null; }
  publicSocket = null;
  feedConnectedAt = 0;
  history.length = 0;
  lastTickEpoch = 0;
  const delay = Math.min(30_000, 1_000 * (2 ** Math.min(feedRetryAttempt, 5)));
  feedRetryAttempt = Math.min(feedRetryAttempt + 1, 5);
  feedRetryAt = Date.now() + delay;
  const closeInfo = ws?.readyState === WebSocket.CLOSED ? `close=${ws.closeCode || 'unknown'} reason=${String(ws.closeReason || '').slice(0, 60)}` : '';
  log('Market data paused; retry scheduled', `${delay}ms${closeInfo ? ' · ' + closeInfo : ''}`);
  void recordProblem(reason);
  try { if (ws && ws.readyState !== WebSocket.CLOSED) ws.close(); } catch {}
}
function startFeed() {
  if (publicSocket || stopped || Date.now() < feedRetryAt) return;
  const subscribedMarket = control?.market_symbol || 'R_100';
  let ws;
  try { ws = new WebSocket(PUBLIC_WS); publicSocket = ws; }
  catch { scheduleFeedRetry(null, 'Selected market feed could not open; retry scheduled.'); return; }
  ws.onopen = () => {
    if (publicSocket !== ws || stopped) return;
    feedConnectedAt = Date.now();
    try {
      ws.send(JSON.stringify({ ticks_history: subscribedMarket, end: 'latest', count: HISTORY_SIZE, style: 'ticks', subscribe: 1 }));
      if (publicPingTimer) clearInterval(publicPingTimer);
      publicPingTimer = setInterval(() => {
        if (publicSocket !== ws || ws.readyState !== WebSocket.OPEN) return;
        try { ws.send(JSON.stringify({ ping: 1 })); }
        catch { scheduleFeedRetry(ws, 'Selected market feed keepalive failed; retry scheduled.'); }
      }, 25_000);
      log('Market data subscription opened', subscribedMarket);
      if (lastError === 'Market data paused; retry scheduled.') {
        lastError = '';
        void db.from('quantum_demo_bot_control').update({ last_error: null, updated_at: new Date().toISOString() }).eq('user_id', USER);
      }
    }
    catch { scheduleFeedRetry(ws, 'Selected market feed subscription could not be sent; retry scheduled.'); }
  };
  ws.onmessage = event => {
    if (publicSocket !== ws || stopped) return;
    let msg; try { msg = JSON.parse(String(event.data)); } catch { scheduleFeedRetry(ws, 'Malformed public tick response; retry scheduled.'); return; }
    if (msg.error) { scheduleFeedRetry(ws, 'Deriv public feed rejected the selected market subscription; retry scheduled.'); return; }
    if (msg.msg_type === 'history') {
      const cached = ticksFromHistoryMessage(msg, subscribedMarket, Date.now());
      const previousSize = history.length;
      const merged = mergeTickWindow(history, cached, subscribedMarket, Date.now(), HISTORY_SIZE);
      history.splice(0, history.length, ...merged);
      lastTickEpoch = Math.max(lastTickEpoch, history.at(-1)?.epoch || 0);
      log('Preloaded tick history', `${history.length}/${HISTORY_SIZE} ticks · ${previousSize ? 'live ticks preserved' : 'waiting for fresh tick'}`);
      return;
    }
    if (msg.msg_type !== 'tick') return;
    const tick = msg.tick; const epoch = Number(tick?.epoch); const quote = Number(tick?.quote); const pip = Number(tick?.pip_size);
    const parsed = { symbol: tick?.symbol, epoch, quote, pip_size: pip, price: quote, digit: 0 };
    if (tick?.symbol !== subscribedMarket || !Number.isSafeInteger(epoch) || epoch <= lastTickEpoch || !Number.isFinite(quote) || quote <= 0 || !Number.isInteger(pip) || !isFreshPublicTick({ ...parsed, digit: Math.floor(Math.abs(quote * (10 ** pip)) + 1e-7) % 10 }, Date.now())) return;
    if (Date.now() - feedConnectedAt >= 15_000) feedRetryAttempt = 0;
    feedRetryAt = 0;
    lastTickEpoch = epoch; history.push({ symbol: subscribedMarket, epoch, quote, pip_size: pip }); if (history.length > HISTORY_SIZE) history.shift();
    void resolveShadowCandidateOutcomes(history, subscribedMarket);
    if (lastError.startsWith('Selected market feed') || lastError.startsWith('Malformed public tick') || lastError.startsWith('Deriv public feed') || lastError === 'Market data paused; retry scheduled.') {
      lastError = '';
      void db.from('quantum_demo_bot_control').update({ last_error: null, updated_at: new Date().toISOString() }).eq('user_id', USER);
    }
    const minimumTicks = control?.trade_plan?.contractFamily === 'OPTIONS'
      ? (blocklyLossStreak > 0 ? Math.max(BLOCKLY_INITIAL_TICKS, Number(control.trade_plan.recoveryDigits) || BLOCKLY_INITIAL_TICKS) : BLOCKLY_INITIAL_TICKS)
      : HISTORY_SIZE;
    if (history.length < minimumTicks || busy) return;
    void (async () => {
      const row = control;
      if (!row || row.mode !== 'running') return;
      const index = STRATEGIES.findIndex(x => x.id === row.bot_id); if (index < 0) { await stopRun('Current 4.0 bot ID is not in the strategy catalog.'); return; }
      const signal = signalForRun(row, history, index);
      if (signal.kind === 'SKIP') {
        const now = Date.now();
        if (now - lastSkipLogAt >= 10_000) {
          lastSkipLogAt = now;
          log('Blockly entry skipped; checking the next fresh tick', `${row.market_symbol} · ${history.length} ticks buffered`);
        }
        return;
      }
      if (Number.isFinite(signal.historicalPercent)) log('Highest 300-tick entry rate selected', `${signal.kind} · ${signal.historicalPercent.toFixed(1)}% from last ${signal.sampleSize} ticks`);
      if (Date.now() - lastBuyAt < BUY_COOLDOWN_MS) return;
      const contract = row.trade_plan?.contractFamily === 'OPTIONS'
        ? ({ EVEN: { contract_type: 'DIGITEVEN', duration: 1, duration_unit: 't' }, ODD: { contract_type: 'DIGITODD', duration: 1, duration_unit: 't' }, OVER: { contract_type: 'DIGITOVER', barrier: String(signal.barrier), duration: 1, duration_unit: 't' }, UNDER: { contract_type: 'DIGITUNDER', barrier: String(signal.barrier), duration: 1, duration_unit: 't' } }[signal.kind] || null)
        : row.contract_family === 'MULTIPLIER'
        ? (signal.kind === 'RISE' ? { contract_family: 'MULTIPLIER', contract_type: 'MULTUP', multiplier: Number(row.multiplier) }
          : signal.kind === 'FALL' ? { contract_family: 'MULTIPLIER', contract_type: 'MULTDOWN', multiplier: Number(row.multiplier) } : null)
        : mapQuantumDemoSignal(row.bot_id, signal);
      if (!contract) { await recordProblem('Current signal has no safe contract mapping for the selected Blockly trade type.'); return; }
      await executeCandidate(row, { botId: row.bot_id, tickEpoch: epoch, contract }, signal);
    })().catch(() => { void stopRun('Current 4.0 signal could not be evaluated safely.'); });
  };
  ws.onerror = () => scheduleFeedRetry(ws, 'Selected market feed disconnected; retry scheduled.');
  ws.onclose = event => {
    if (ws === publicSocket) { ws.closeCode = event.code; ws.closeReason = event.reason; }
    scheduleFeedRetry(ws, 'Market data paused; retry scheduled.');
  };
}
async function poll() {
  if (stopped || busy || polling) return;
  polling = true;
  try {
    let row = await readControl();
    // Restore the persisted status so a feed error from the previous process can clear after fresh ticks return.
    lastError = String(row?.last_error || '');
    if (row && row.user_id === USER && ['USD','AUD'].includes(row.currency) && row.mode === 'running' && !await acquireLease(row)) throw Error('Another worker owns the current run lease.');
    control = row;
    if (accountCheckRetryAt > Date.now()) { closeFeed(); closeTrading(); return; }
    await reconcilePendingOrders();
    row = await readControl();
    if (!row || row.user_id !== USER || !row.account_id || !['USD','AUD'].includes(row.currency) || !/^[A-Za-z0-9_]{2,30}$/.test(row.market_symbol || '')) {
      control = null; closeFeed(); closeTrading(); return;
    }
    if (row.mode !== 'running') {
      if (control && control.market_symbol !== row.market_symbol) closeFeed();
      closeTrading();
      control = row;
      if (!publicSocket && Date.now() >= feedRetryAt) startFeed();
      return;
    }
    if (!await acquireLease(row)) throw Error('Another worker owns the current run lease.');
    if (control && control.market_symbol !== row.market_symbol) closeFeed();
    if (row.trade_plan?.contractFamily === 'OPTIONS' && blocklyRiskVersion !== row.control_version) {
      const { data: recent, error: recentError } = await db.from('quantum_demo_bot_orders').select('profit').eq('user_id', USER).eq('control_version', row.control_version).in('status', ['won','lost','sold']).order('created_at', { ascending: false }).limit(1000);
      if (recentError || !Array.isArray(recent)) throw Error('Blockly recovery state could not be restored from the order ledger.');
      blocklyLossStreak = 0;
      for (const order of recent) { if (Number(order.profit) < 0) blocklyLossStreak += 1; else break; }
      blocklyRiskVersion = row.control_version;
    }
    control = row;
    const orderState = await activeOrderState();
    if (orderState.reserved > 0 || orderState.open + orderState.buyUnknown > 1 || orderState.foreignActive > 0) {
      await recordProblem(orderState.open + orderState.buyUnknown > 1 && !orderState.reserved && !orderState.foreignActive
        ? 'Two Demo orders are pending; scanning will resume when one settles.'
        : 'A Demo order reservation or another-account order is being verified; no duplicate purchase will be sent.');
      closeFeed(); return;
    }
    if (!publicSocket && Date.now() >= feedRetryAt) startFeed();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Demo worker safety check failed.';
    if (message === 'Another worker owns the current run lease.') {
      closeFeed(); closeTrading(); control = null;
      log('Run lease owned by another worker; this instance stood down.');
      return;
    }
    if (/^DERIV_(?:ACCOUNT|SESSION)_HTTP_\d+$/.test(message) || message === 'Deriv did not verify the selected virtual Demo account, currency, or balance.') {
      accountCheckRetryAt = Date.now() + RECONCILE_INTERVAL_MS;
      await recordProblem('Deriv Demo verification failed; pending orders are retained and verification will retry.');
      closeFeed(); closeTrading();
      log('Pending-order reconciliation paused for account verification retry', message);
      return;
    }
    if (control?.mode === 'running') await stopRun(message);
    else await recordProblem(message);
  } finally {
    polling = false;
  }
}
process.once('SIGTERM', () => { stopped = true; closeFeed(); closeTrading(); });
process.once('SIGINT', () => { stopped = true; closeFeed(); closeTrading(); });
log('4.0 Demo worker started; no buys until a signed-in user selects a Demo run.');
setInterval(() => void poll(), POLL_MS); void poll();
