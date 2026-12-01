const MIN_TICKS = 300;
const SHORT_WINDOW = 60;
const MEDIUM_WINDOW = 150;

const finite = value => Number.isFinite(value);

function digitOf(tick) {
  const quote = Number(tick?.quote ?? tick?.price);
  const pipSize = Number(tick?.pip_size);
  if (!finite(quote) || quote <= 0 || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 12) return null;
  return Math.floor(Math.abs(quote * (10 ** pipSize)) + 1e-7) % 10;
}

function rateFor(ticks, kind, barrier) {
  if (kind === 'EVEN' || kind === 'ODD') {
    const digits = ticks.map(digitOf);
    if (digits.some(digit => digit === null)) return null;
    const wantedParity = kind === 'EVEN' ? 0 : 1;
    return digits.filter(digit => digit % 2 === wantedParity).length / digits.length;
  }
  if (kind === 'RISE' || kind === 'FALL') {
    const quotes = ticks.map(tick => Number(tick?.quote ?? tick?.price));
    if (quotes.some(quote => !finite(quote) || quote <= 0)) return null;
    let wins = 0, moves = 0;
    for (let index = 1; index < quotes.length; index += 1) {
      const delta = quotes[index] - quotes[index - 1];
      if (delta === 0) continue;
      moves += 1;
      if ((kind === 'RISE' && delta > 0) || (kind === 'FALL' && delta < 0)) wins += 1;
    }
    return moves ? wins / moves : null;
  }
  if (kind === 'OVER' || kind === 'UNDER') {
    if (!Number.isInteger(barrier) || barrier < 0 || barrier > 9) return null;
    const digits = ticks.map(digitOf);
    if (digits.some(digit => digit === null)) return null;
    return digits.filter(digit => kind === 'OVER' ? digit > barrier : digit < barrier).length / digits.length;
  }
  return null;
}

/**
 * Fast, Demo-only calibration gate. It follows short and medium flow relative
 * to the 300-tick baseline, tolerating ordinary window noise so sampling does
 * not stall. It rejects a strong move against the selected signal. This is not
 * a validated probability or a claim of positive expected value.
 */
export function evaluateAdaptiveDemoFlow(history, signal) {
  if (!Array.isArray(history) || history.length < MIN_TICKS || !signal ||
      Number(signal.sampleSize) < MIN_TICKS || !finite(Number(signal.historicalPercent))) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_DATA_INSUFFICIENT' };
  }
  const kind = String(signal.kind || '').toUpperCase();
  const ticks = history.slice(-MIN_TICKS);
  const barrier = kind === 'OVER' || kind === 'UNDER' ? Number(signal.barrier) : undefined;
  if ((kind === 'OVER' || kind === 'UNDER') && (!Number.isInteger(barrier) || barrier < 0 || barrier > 9)) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_BARRIER_INVALID' };
  }
  const shortRate = rateFor(ticks.slice(-SHORT_WINDOW), kind, barrier);
  const mediumRate = rateFor(ticks.slice(-MEDIUM_WINDOW), kind, barrier);
  const longRate = rateFor(ticks, kind, barrier);
  if (![shortRate, mediumRate, longRate].every(value => typeof value === 'number' && finite(value))) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_SIGNAL_UNSUPPORTED' };
  }
  const observed = Number(signal.historicalPercent) / 100;
  if (Math.abs(observed - longRate) > 0.02) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_SIGNAL_MISMATCH' };
  }

  // The short windows are noisy. Keep their adverse-move floors adaptive to
  // the long baseline, then use a permissive neutral band to maintain a useful
  // Demo sample rate without representing it as a validated edge.
  const isDigitBarrier = kind === 'OVER' || kind === 'UNDER';
  const baselineRate = isDigitBarrier
    ? (kind === 'OVER' ? (9 - barrier) : barrier) / 10
    : 0.50;
  const shortFloor = Math.max(isDigitBarrier ? 0 : 0.40, longRate - 0.12);
  const mediumFloor = Math.max(isDigitBarrier ? 0 : 0.45, longRate - 0.09);
  const aligned = shortRate >= longRate && mediumRate >= longRate;
  const supportive = shortRate >= longRate - 0.02 && mediumRate >= longRate - 0.02;
  const threshold = aligned
    ? Math.max(isDigitBarrier ? baselineRate : 0.47, longRate - 0.04)
    : supportive
      ? Math.max(isDigitBarrier ? baselineRate : 0.45, longRate - 0.06)
      : Math.max(isDigitBarrier ? baselineRate : 0.44, longRate - 0.08);
  const flowScore = 0.45 * shortRate + 0.35 * mediumRate + 0.20 * longRate;
  const allowed = longRate > baselineRate && shortRate >= shortFloor &&
    mediumRate >= mediumFloor && flowScore >= threshold;
  return {
    allowed,
    code: allowed ? null : 'ADAPTIVE_FLOW_GATE_BLOCKED',
    mode: 'EXPLORATORY_DEMO_CALIBRATION',
    kind,
    ...(isDigitBarrier ? { barrier, baselineRate } : {}),
    threshold,
    shortFloor,
    mediumFloor,
    flowScore,
    shortRate,
    mediumRate,
    longRate,
  };
}
