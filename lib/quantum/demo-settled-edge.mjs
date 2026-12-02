const finite = value => Number.isFinite(Number(value));
const MIN_SETTLED_OBSERVATIONS = 1000;
const Z_95 = 1.959963984540054;

export function wilsonInterval(wins, total) {
  if (!Number.isInteger(wins) || !Number.isInteger(total) || total <= 0 || wins < 0 || wins > total) return null;
  const p = wins / total, z2 = Z_95 * Z_95, denominator = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denominator;
  const radius = Z_95 * Math.sqrt((p * (1 - p) / total) + z2 / (4 * total * total)) / denominator;
  return { lower: Math.max(0, center - radius), upper: Math.min(1, center + radius) };
}

/** Accept only confirmed settled Demo order rows with final P/L. */
export function summarizeSettledDemoOrders(rows) {
  const settled = (Array.isArray(rows) ? rows : []).filter(row =>
    ['won', 'lost', 'sold'].includes(String(row.status).toLowerCase()) &&
    row.settled_at && Number.isFinite(Date.parse(row.settled_at)) &&
    row.profit !== null && row.profit !== undefined && finite(row.profit)
  ).sort((a, b) => Date.parse(a.settled_at) - Date.parse(b.settled_at));
  const wins = settled.filter(row => Number(row.profit) > 0).length;
  const interval = wilsonInterval(wins, settled.length);
  let equity = 0, peak = 0, maxDrawdown = 0;
  for (const row of settled) {
    equity += Number(row.profit);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  return { sampleSize: settled.length, wins, losses: settled.length - wins,
    winRate: settled.length ? wins / settled.length : null,
    wilsonLower: interval?.lower ?? null, wilsonUpper: interval?.upper ?? null,
    netProfit: settled.reduce((sum, row) => sum + Number(row.profit), 0),
    maxDrawdown, settled };
}

/** Select only a same-configuration/version strategy with enough data and a 95% CI that clears every adequately sampled alternative. */
export function selectCredibleStrategy(cohort, requestedBotId, minimumSample = MIN_SETTLED_OBSERVATIONS, expectedStrategyIds = Object.keys(cohort || {})) {
  const entries = expectedStrategyIds.map(id => [id, cohort?.[id]]);
  const eligible = entries.filter(([, stats]) =>
    stats && stats.sampleSize >= minimumSample && stats.wilsonLower !== null && stats.wilsonUpper !== null
  );
  const chosen = cohort?.[requestedBotId];
  if (!chosen || chosen.sampleSize < minimumSample || chosen.wilsonLower === null) {
    return { selected: false, status: 'shadow mode — not yet validated', reason: 'INSUFFICIENT_SETTLED_SAMPLE', eligibleCount: eligible.length };
  }
  const alternatives = eligible.filter(([id]) => id !== requestedBotId);
  const unvalidatedAlternatives = entries.some(([id, stats]) =>
    id !== requestedBotId && (!stats || stats.sampleSize < minimumSample || stats.wilsonLower === null || stats.wilsonUpper === null)
  );
  if (unvalidatedAlternatives) {
    return { selected: false, status: 'shadow mode — not yet validated', reason: 'INSUFFICIENT_ALTERNATIVE_SAMPLE', eligibleCount: eligible.length };
  }
  if (!alternatives.length || alternatives.some(([, stats]) => chosen.wilsonLower <= stats.wilsonUpper)) {
    return { selected: false, status: 'shadow mode — not yet validated', reason: 'NO_CREDIBLE_ADVANTAGE_OVER_ALTERNATIVES', eligibleCount: eligible.length };
  }
  return { selected: true, status: 'validated', reason: null, eligibleCount: eligible.length, stats: chosen };
}

export function evaluateSettledQuoteEdge(selection, quote, costsPerTrade = 0, minimumProbabilityEdge = 0.02) {
  if (!selection?.selected || !selection.stats) return { allowed: false, code: selection?.reason || 'STRATEGY_NOT_VALIDATED', status: 'shadow mode — not yet validated' };
  const ask = Number(quote?.ask_price), payout = Number(quote?.payout), costs = Number(costsPerTrade);
  const margin = Number(minimumProbabilityEdge);
  if (!finite(ask) || ask <= 0 || !finite(payout) || payout <= ask || !finite(costs) || costs < 0 ||
      !finite(margin) || margin < 0 || margin >= 1) {
    return { allowed: false, code: 'INVALID_QUOTE_ECONOMICS', status: 'shadow mode — not yet validated' };
  }
  const breakEvenProbability = (ask + costs) / payout;
  const probabilityLowerBound = selection.stats.wilsonLower;
  const requiredProbability = breakEvenProbability + margin;
  const expectedValuePerTrade = probabilityLowerBound * payout - ask - costs;
  if (probabilityLowerBound <= requiredProbability || expectedValuePerTrade <= Math.max(1e-9, ask * 1e-9)) {
    return { allowed: false, code: 'NO_CREDIBLE_EDGE_ABOVE_SAFETY_MARGIN', status: 'validated',
      breakEvenProbability, requiredProbability, probabilityLowerBound, expectedValuePerTrade };
  }
  return { allowed: true, code: null, status: 'validated', breakEvenProbability, requiredProbability, probabilityLowerBound, expectedValuePerTrade };
}
