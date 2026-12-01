import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDemoMartingaleStake, MAX_DEMO_MARTINGALE_STEPS } from '../lib/quantum/demo-martingale-stake.mjs';

const loss = (stake, settledAt = '2026-12-01T00:00:00Z') => ({ status: 'lost', profit: -stake, stake, settled_at: settledAt });

test('a settled loss doubles the next Demo stake and a settled win resets it', () => {
  const first = calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 2, settledOrders: [loss(30)], sessionProfit: -30, sessionStopLoss: 1000,
  });
  assert.equal(first.allowed, true);
  assert.equal(first.stake, 60);
  assert.equal(first.martingaleStep, 1);

  const reset = calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 2,
    settledOrders: [{ status: 'won', profit: 25.35, stake: 30, settled_at: '2026-12-01T00:00:01Z' }, loss(30)],
    sessionProfit: -4.65, sessionStopLoss: 1000,
  });
  assert.equal(reset.allowed, true);
  assert.equal(reset.stake, 30);
  assert.equal(reset.martingaleStep, 0);
});

test('quotes, open contracts, and rejected purchases do not change the loss progression', () => {
  const result = calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 2,
    settledOrders: [
      { status: 'open', profit: null, stake: 240, settled_at: null },
      { status: 'rejected', profit: null, stake: 120, settled_at: null },
      loss(30),
    ],
    sessionProfit: -30, sessionStopLoss: 1000,
  });
  assert.equal(result.allowed, true);
  assert.equal(result.stake, 60);
});

test('four doublings remain within the configured one-thousand Demo stop-loss, then progression stops', () => {
  const history = [loss(240), loss(120), loss(60), loss(30)];
  const result = calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 2, settledOrders: history,
    sessionProfit: -450, sessionStopLoss: 1000,
  });
  assert.equal(result.allowed, true);
  assert.equal(result.stake, 480);
  assert.equal(result.martingaleStep, MAX_DEMO_MARTINGALE_STEPS);

  const exhausted = calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 2, settledOrders: [loss(480), ...history],
    sessionProfit: -930, sessionStopLoss: 1000,
  });
  assert.equal(exhausted.allowed, false);
  assert.equal(exhausted.code, 'MARTINGALE_STEPS_EXHAUSTED');
});

test('the next stake is refused if it would reach or cross the session stop-loss', () => {
  const result = calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 2, settledOrders: [loss(30)],
    sessionProfit: -940, sessionStopLoss: 1000,
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'NEXT_STAKE_EXCEEDS_SESSION_STOP_LOSS');
});

test('invalid or greater-than-two multipliers fail closed', () => {
  assert.equal(calculateDemoMartingaleStake({
    baseStake: 30, multiplier: 3, settledOrders: [], sessionProfit: 0, sessionStopLoss: 1000,
  }).allowed, false);
});
