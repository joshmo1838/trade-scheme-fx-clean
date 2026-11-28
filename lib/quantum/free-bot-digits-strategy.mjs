const digitOf = tick => {
  const quote = Number(tick?.quote ?? tick?.price);
  const pipSize = Number(tick?.pip_size);
  if (!Number.isFinite(quote) || quote <= 0 || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 12) return null;
  return Math.floor(Math.abs(quote * (10 ** pipSize)) + 1e-7) % 10;
};

export function freeBotDigitsSignal(history, plan, recovering = false) {
  const windowSize = recovering ? Number(plan?.recoveryDigits) : 2;
  if (!Array.isArray(history) || !Number.isInteger(windowSize) || windowSize < 1 || history.length < windowSize || !plan) return { kind: 'SKIP' };
  const digits = history.slice(-windowSize).map(digitOf);
  if (digits.some(digit => digit === null)) return { kind: 'SKIP' };
  if (!recovering) {
    if (digits.every(digit => digit % 2 === 1)) return { kind: 'EVEN', prediction: 'EVEN' };
    if (digits.every(digit => digit % 2 === 0)) return { kind: 'ODD', prediction: 'ODD' };
    if (digits.every(digit => digit <= 3)) return { kind: 'OVER', prediction: 4, barrier: 4 };
    if (digits.every(digit => digit >= 6)) return { kind: 'UNDER', prediction: 5, barrier: 5 };
    return { kind: 'SKIP' };
  }
  const mode = Number(plan.recoveryMode);
  if (mode === 1) {
    if (digits.every(digit => digit <= 4)) return { kind: 'UNDER', prediction: 5, barrier: 5 };
    if (digits.every(digit => digit >= 5)) return { kind: 'OVER', prediction: 4, barrier: 4 };
  } else if (mode === 2) {
    if (digits.every(digit => digit % 2 === 0)) return { kind: 'EVEN', prediction: 'EVEN' };
    if (digits.every(digit => digit % 2 === 1)) return { kind: 'ODD', prediction: 'ODD' };
  } else if (mode === 3) {
    if (digits.every(digit => digit <= 4)) return { kind: 'OVER', prediction: 4, barrier: 4 };
    if (digits.every(digit => digit >= 5)) return { kind: 'UNDER', prediction: 5, barrier: 5 };
  }
  return { kind: 'SKIP' };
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
