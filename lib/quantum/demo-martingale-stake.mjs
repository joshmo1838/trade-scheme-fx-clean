export const MAX_DEMO_MARTINGALE_STEPS = 4;
const SETTLED = new Set(['won', 'lost', 'sold']);

export function calculateDemoMartingaleStake({
  baseStake,
  multiplier,
  settledOrders = [],
  sessionProfit,
  sessionStopLoss,
  maxSteps = MAX_DEMO_MARTINGALE_STEPS,
}) {
  const base = Number(baseStake);
  const factor = Number(multiplier);
  const profit = Number(sessionProfit);
  const stopLoss = Number(sessionStopLoss);
  const cap = Number(maxSteps);
  if (![base, factor, profit, stopLoss, cap].every(Number.isFinite) ||
      base <= 0 || factor < 1 || factor > 2 || stopLoss <= 0 ||
      !Number.isInteger(cap) || cap < 0 || cap > MAX_DEMO_MARTINGALE_STEPS ||
      !Array.isArray(settledOrders)) {
    return { allowed: false, code: 'INVALID_MARTINGALE_RISK_SETTINGS' };
  }

  let consecutiveLosses = 0;
  let previousStake = base;
  if (factor > 1) for (const order of settledOrders) {
    if (!SETTLED.has(order?.status) || !order?.settled_at) continue;
    const orderProfit = Number(order.profit);
    const stake = Number(order.stake);
    if (!Number.isFinite(orderProfit) || !Number.isFinite(stake) || stake <= 0) {
      return { allowed: false, code: 'SETTLED_DEMO_HISTORY_INVALID' };
    }
    if (orderProfit >= 0) break;
    consecutiveLosses += 1;
    previousStake = stake;
    if (consecutiveLosses > cap) {
      return { allowed: false, code: 'MARTINGALE_STEPS_EXHAUSTED', consecutiveLosses, maxSteps: cap };
    }
  }

  const stake = consecutiveLosses === 0
    ? base
    : Math.round(previousStake * factor * 100) / 100;
  const potentialSessionLoss = profit - stake;
  if (profit <= -stopLoss || potentialSessionLoss <= -stopLoss) {
    return {
      allowed: false,
      code: 'NEXT_STAKE_EXCEEDS_SESSION_STOP_LOSS',
      consecutiveLosses,
      martingaleStep: consecutiveLosses,
      stake,
    };
  }
  return {
    allowed: true,
    stake,
    consecutiveLosses,
    martingaleStep: consecutiveLosses,
    potentialSessionLoss,
  };
}
