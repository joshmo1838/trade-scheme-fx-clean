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

function rateFor(ticks, kind) {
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
  return null;
}

/**
 * Fast Demo calibration screen. It reacts to 60-, 150-, and 300-tick flow.
 * It is an exploratory Demo gate only; a passing result is not a validated
 * probability or a claim of positive expected value.
 */
export function evaluateAdaptiveDemoFlow(history, signal) {
  if (!Array.isArray(history) || history.length < MIN_TICKS || !signal ||
      Number(signal.sampleSize) < MIN_TICKS || !finite(Number(signal.historicalPercent))) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_DATA_INSUFFICIENT' };
  }
  const kind = String(signal.kind || '').toUpperCase();
  const ticks = history.slice(-MIN_TICKS);
  const shortRate = rateFor(ticks.slice(-SHORT_WINDOW), kind);
  const mediumRate = rateFor(ticks.slice(-MEDIUM_WINDOW), kind);
  const longRate = rateFor(ticks, kind);
  if (![shortRate, mediumRate, longRate].every(value => typeof value === 'number' && finite(value))) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_SIGNAL_UNSUPPORTED' };
  }
  const observed = Number(signal.historicalPercent) / 100;
  if (Math.abs(observed - longRate) > 0.02) {
    return { allowed: false, code: 'ADAPTIVE_FLOW_SIGNAL_MISMATCH' };
  }

  const aligned = shortRate >= 0.54 && mediumRate >= 0.52 && longRate > 0.50;
  const supportive = shortRate >= 0.52 && mediumRate >= 0.51 && longRate > 0.50;
  const weakAgainst = shortRate < 0.48 || mediumRate < 0.49 || longRate <= 0.50;
  const threshold = aligned ? 0.505 : supportive ? 0.51 : weakAgainst ? 0.54 : 0.52;
  const flowScore = 0.45 * shortRate + 0.35 * mediumRate + 0.20 * longRate;
  return {
    allowed: flowScore >= threshold,
    code: flowScore >= threshold ? null : 'ADAPTIVE_FLOW_GATE_BLOCKED',
    mode: 'EXPLORATORY_DEMO_CALIBRATION',
    kind,
    threshold,
    flowScore,
    shortRate,
    mediumRate,
    longRate,
  };
}
