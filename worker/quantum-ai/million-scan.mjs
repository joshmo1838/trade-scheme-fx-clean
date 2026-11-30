import { outcome, signals } from '../../lib/quantum/research.ts';
import { STRATEGIES } from '../../lib/quantum/strategy-catalog.mjs';

export const ONE_MILLION_TICK_WINDOW = 1_000_000;
const MINIMUM_EVALUATIONS = 1_000;
const EVALUATION_STRIDE = 20;
const SIGNAL_WINDOW = 300;

function wilsonLower(wins, total) {
  if (!Number.isInteger(total) || total <= 0) return null;
  const z = 1.959963984540054;
  const p = wins / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (center - margin) / denominator);
}

function cleanTicks(raw, symbol, now) {
  if (!Array.isArray(raw) || typeof symbol !== 'string' || !Number.isFinite(now)) return { ticks: [], duplicateCount: 0, outOfOrderCount: 0 };
  const ticks = [];
  let lastEpoch = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  for (const tick of raw) {
    const epoch = Number(tick?.epoch);
    const quote = Number(tick?.quote);
    const pipSize = Number(tick?.pip_size);
    if (!Number.isSafeInteger(epoch) || epoch <= 0 || epoch * 1000 > now ||
        !Number.isFinite(quote) || quote <= 0 || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 12) continue;
    if (epoch === lastEpoch) { duplicateCount++; continue; }
    if (epoch < lastEpoch) { outOfOrderCount++; continue; }
    ticks.push({ symbol, epoch, quote, pip_size: pipSize });
    lastEpoch = epoch;
  }
  return { ticks: ticks.slice(-ONE_MILLION_TICK_WINDOW), duplicateCount, outOfOrderCount };
}

/**
 * Rank fixed current strategies on the final 30% of the last 1M distinct,
 * ordered ticks. This is historical research only: it is not calibrated
 * broker probability, quote-adjusted expected value, or permission to buy.
 */
export function scanMillionTicks(raw, symbol, now = Date.now()) {
  const { ticks, duplicateCount, outOfOrderCount } = cleanTicks(raw, symbol, now);
  const last = ticks.at(-1);
  const sampleSize = ticks.length;
  const complete = sampleSize === ONE_MILLION_TICK_WINDOW && outOfOrderCount === 0;
  const gapCount = ticks.reduce((count, tick, index) => index > 0 && tick.epoch - ticks[index - 1].epoch > 15 ? count + 1 : count, 0);
  const base = {
    requestedTicks: ONE_MILLION_TICK_WINDOW,
    sampleSize,
    complete,
    symbol,
    firstEpoch: ticks[0]?.epoch ?? null,
    lastEpoch: last?.epoch ?? null,
    freshnessMs: last ? Math.max(0, now - last.epoch * 1000) : null,
    gapsOver15Seconds: gapCount,
    duplicateTicksSkipped: duplicateCount,
    outOfOrderTicksSkipped: outOfOrderCount,
    evaluationStride: EVALUATION_STRIDE,
    evaluationStartEpoch: null,
    evaluations: 0,
    ranking: [],
    validatedStrategyCount: STRATEGIES.filter(strategy => strategy.mode === 'DEMO_VALIDATED' && strategy.validated === true && strategy.executionEnabled === true && strategy.validation?.status === 'passed').length,
    bestValidatedEVCandidate: null,
    executionEligible: false,
    executionReason: 'Historical tick ranking is uncalibrated and has no live contract quote; the existing Demo gate remains required.',
  };
  if (!complete || sampleSize <= SIGNAL_WINDOW + MINIMUM_EVALUATIONS) return base;

  const firstTestIndex = Math.max(SIGNAL_WINDOW, Math.floor(sampleSize * 0.7));
  const rows = STRATEGIES.map(strategy => ({
    strategyId: strategy.id,
    strategy: strategy.name,
    wins: 0,
    losses: 0,
    skips: 0,
  }));
  let evaluations = 0;
  for (let i = firstTestIndex; i < sampleSize - 1; i += EVALUATION_STRIDE) {
    const window = ticks.slice(i - SIGNAL_WINDOW, i);
    const predicted = signals(window);
    for (let j = 0; j < rows.length; j++) {
      const won = outcome(predicted[j], ticks[i - 1], ticks[i]);
      if (won === null) rows[j].skips++;
      else if (won) rows[j].wins++;
      else rows[j].losses++;
    }
    evaluations++;
  }

  const ranking = rows.map(row => {
    const scored = row.wins + row.losses;
    return {
      ...row,
      scored,
      historicalHitRate: scored ? row.wins / scored : null,
      hitRateLower95: wilsonLower(row.wins, scored),
      validated: false,
      executionEligible: false,
    };
  }).filter(row => row.scored >= MINIMUM_EVALUATIONS && row.hitRateLower95 !== null)
    .sort((a, b) => b.hitRateLower95 - a.hitRateLower95 || b.scored - a.scored || a.strategyId.localeCompare(b.strategyId));

  return {
    ...base,
    evaluationStartEpoch: ticks[firstTestIndex]?.epoch ?? null,
    evaluations,
    ranking,
    bestHistoricalCandidate: ranking[0] ?? null,
    bestValidatedEVCandidate: null,
    executionReason: 'The ranking is a walk-forward historical hit-rate comparison, not a calibrated win probability or quote-adjusted EV. A live Demo proposal and the unchanged server-side gate must still approve any purchase.',
  };
}
