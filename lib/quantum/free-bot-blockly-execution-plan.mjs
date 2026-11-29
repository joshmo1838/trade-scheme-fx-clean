import { STRATEGIES } from './strategy-catalog.mjs';
const MONEY = value => typeof value === 'number' && Number.isFinite(value) &&
  value > 0 && Number.isSafeInteger(Math.round(value * 100)) &&
  Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;

export function normalizeBlocklyExecutionPlan(value) {
  const fail = code => ({ ok: false, code });
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('INVALID_BLOCKLY_PLAN');
  const strategy = STRATEGIES.find(item => item.id === value.strategyId);
  if (!strategy) return fail('UNKNOWN_BLOCKLY_STRATEGY');
  if (value.marketCategory !== 'synthetic_index') return fail('UNSUPPORTED_BLOCKLY_MARKET');
  if (!['R_25', '1HZ25V'].includes(value.marketSymbol)) return fail('UNSUPPORTED_BLOCKLY_SYMBOL');
  if (value.currency !== 'USD') return fail('UNSUPPORTED_BLOCKLY_CURRENCY');
  if (Number(value.duration) !== 1 || String(value.durationUnit).toLowerCase() !== 't') return fail('UNSUPPORTED_BLOCKLY_DURATION');
  if (String(value.tradeTypeCategory).toLowerCase() !== 'digits' || String(value.tradeType).toLowerCase() !== 'evenodd' || String(value.contractType).toLowerCase() !== 'both') return fail('UNSUPPORTED_BLOCKLY_CONTRACT');
  if (!Number.isFinite(value.martingaleMultiplier) || value.martingaleMultiplier < 1 || value.martingaleMultiplier > 10) return fail('INVALID_BLOCKLY_MULTIPLIER');
  if (!Number.isInteger(value.recoveryMode) || value.recoveryMode < 1 || value.recoveryMode > 3 || !Number.isInteger(value.recoveryDigits) || value.recoveryDigits < 1 || value.recoveryDigits > 3) return fail('INVALID_BLOCKLY_RECOVERY_SETTINGS');
  if (value.demoAuthorized !== true) return fail('BLOCKLY_DEMO_AUTHORIZATION_REQUIRED');
  if (!MONEY(value.stake) || !MONEY(value.sessionStopLoss) || !MONEY(value.sessionTakeProfit)) return fail('INVALID_BLOCKLY_RISK_SETTINGS');
  if (value.stake > value.sessionStopLoss) return fail('SESSION_STOP_LOSS_BELOW_STAKE');
  if (value.stake > 1000 || value.sessionStopLoss > 1000 || value.sessionTakeProfit > 1000) return fail('BLOCKLY_VALUE_OUT_OF_RANGE');
  return {
    ok: true,
    plan: Object.freeze({
      strategyId: strategy.id,
      marketCategory: value.marketCategory,
      marketSymbol: value.marketSymbol,
      currency: value.currency,
      tradeTypeCategory: 'digits',
      tradeType: 'evenodd',
      contractFamily: 'OPTIONS',
      duration: 1,
      durationUnit: 't',
      stake: value.stake,
      martingaleMultiplier: value.martingaleMultiplier,
      recoveryMode: value.recoveryMode,
      recoveryDigits: value.recoveryDigits,
      sessionStopLoss: value.sessionStopLoss,
      sessionTakeProfit: value.sessionTakeProfit,
      demoAuthorized: true,
    }),
  };
}
