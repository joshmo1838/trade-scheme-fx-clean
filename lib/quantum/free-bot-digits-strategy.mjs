const digitOf = tick => {
  const quote = Number(tick?.quote ?? tick?.price);
  const pipSize = Number(tick?.pip_size);
  if (!Number.isFinite(quote) || quote <= 0 || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 12) return null;
  return Math.floor(Math.abs(quote * (10 ** pipSize)) + 1e-7) % 10;
};

export function freeBotDigitsSignal(history, plan) {
  const sampleSize = 300;
  if (!Array.isArray(history) || !plan || history.length < sampleSize) {
    return { kind: 'SKIP', sampleSize, evenPercent: null, oddPercent: null };
  }
  const digits = history.slice(-sampleSize).map(digitOf);
  if (digits.some(digit => digit === null)) {
    return { kind: 'SKIP', sampleSize, evenPercent: null, oddPercent: null };
  }
  const evenCount = digits.filter(digit => digit % 2 === 0).length;
  const oddCount = sampleSize - evenCount;
  const evenPercent = evenCount / sampleSize * 100;
  const oddPercent = oddCount / sampleSize * 100;
  if (evenCount === oddCount) {
    return { kind: 'SKIP', sampleSize, evenPercent, oddPercent, reason: 'TIED_HISTORICAL_RATES' };
  }
  const predictedKind = evenCount > oddCount ? 'EVEN' : 'ODD';
  const requestedType = String(plan.contractType ?? plan.contract_type ?? '').toUpperCase();
  const requestedKind = requestedType === 'DIGITEVEN' ? 'EVEN'
    : requestedType === 'DIGITODD' ? 'ODD'
      : null;
  if (requestedType && !requestedKind) {
    return { kind: 'SKIP', sampleSize, evenPercent, oddPercent, reason: 'UNSUPPORTED_CONTRACT_TYPE_FILTER' };
  }
  if (requestedKind && predictedKind !== requestedKind) {
    return {
      kind: 'SKIP',
      prediction: predictedKind,
      requestedContractType: requestedType,
      sampleSize,
      evenPercent,
      oddPercent,
      historicalPercent: Math.max(evenPercent, oddPercent),
      reason: 'NON_SELECTED_CONTRACT_SIDE',
    };
  }
  const historicalPercent = Math.max(evenPercent, oddPercent);
  return {
    kind: predictedKind,
    prediction: predictedKind,
    ...(requestedType ? { contractType: requestedType } : {}),
    sampleSize,
    evenPercent,
    oddPercent,
    historicalPercent,
  };
}
export function freeBotRiseFallSignal(history) {
  const sampleSize = 300;
  if (!Array.isArray(history) || history.length < sampleSize) {
    return { kind: 'SKIP', sampleSize, risePercent: null, fallPercent: null };
  }
  const quotes = history.slice(-sampleSize).map(tick => Number(tick?.quote ?? tick?.price));
  if (quotes.some(quote => !Number.isFinite(quote) || quote <= 0)) {
    return { kind: 'SKIP', sampleSize, risePercent: null, fallPercent: null };
  }
  let rises = 0;
  let falls = 0;
  for (let index = 1; index < quotes.length; index += 1) {
    if (quotes[index] > quotes[index - 1]) rises += 1;
    else if (quotes[index] < quotes[index - 1]) falls += 1;
  }
  const moves = sampleSize - 1;
  const risePercent = rises / moves * 100;
  const fallPercent = falls / moves * 100;
  if (rises === falls) {
    return { kind: 'SKIP', sampleSize, moves, risePercent, fallPercent, reason: 'TIED_HISTORICAL_RATES' };
  }
  const kind = rises > falls ? 'RISE' : 'FALL';
  return { kind, prediction: kind, sampleSize, moves, risePercent, fallPercent, historicalPercent: Math.max(risePercent, fallPercent) };
}

export function freeBotMartingaleStake({ baseStake, multiplier, consecutiveLosses, sessionProfit, sessionStopLoss }) {
  const base = Number(baseStake), factor = Number(multiplier), losses = Number(consecutiveLosses);
  const pnl = Number(sessionProfit), stopLoss = Number(sessionStopLoss);
  if (![base, factor, losses, pnl, stopLoss].every(Number.isFinite) || base <= 0 || factor < 1 || losses < 0 || stopLoss <= 0) return { allowed: false, code: 'INVALID_BLOCKLY_RISK_SETTINGS' };
  if (pnl <= -stopLoss) return { allowed: false, code: 'SESSION_RISK_LIMIT_REACHED' };
  const stake = Math.round(base * (factor ** Math.min(losses, 24)) * 100) / 100;
  if (!Number.isFinite(stake) || stake <= 0) return { allowed: false, code: 'MARTINGALE_STAKE_INVALID' };
  if (pnl - stake < -stopLoss) return { allowed: false, code: 'NEXT_STAKE_EXCEEDS_SESSION_STOP_LOSS', stake };
  return { allowed: true, stake };
}
