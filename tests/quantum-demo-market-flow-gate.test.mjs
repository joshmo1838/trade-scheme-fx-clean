import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdaptiveDemoFlow } from '../lib/quantum/demo-market-flow-gate.mjs';

function ticks(evenIndices) {
  return Array.from({ length: 300 }, (_, index) => ({
    quote: 100 + ((evenIndices(index) ? 2 : 3) / 10),
    pip_size: 1,
  }));
}
function evenPercent(history) {
  return history.filter(t => Math.floor(t.quote * 10 + 1e-7) % 10 % 2 === 0).length / history.length * 100;
}
function digitTicks(digitFor) {
  return Array.from({ length: 300 }, (_, index) => ({
    quote: 100 + digitFor(index) / 10,
    pip_size: 1,
  }));
}
function barrierPercent(history, kind, barrier) {
  const wins = history.filter(t => {
    const digit = Math.floor(t.quote * 10 + 1e-7) % 10;
    return kind === 'OVER' ? digit > barrier : digit < barrier;
  }).length;
  return wins / history.length * 100;
}

test('aligned fast and medium flow lowers the calibration gate and allows an exploratory Demo candidate', () => {
  const history = ticks(index => index < 150 ? index % 2 === 0 : index % 5 !== 0);
  const result = evaluateAdaptiveDemoFlow(history, { kind: 'EVEN', sampleSize: 300, historicalPercent: evenPercent(history) });
  assert.equal(result.mode, 'EXPLORATORY_DEMO_CALIBRATION');
  assert.ok(result.threshold < 0.65);
  assert.equal(result.allowed, true);
  assert.ok(result.shortRate >= result.longRate);
  assert.ok(result.mediumRate >= result.longRate);
});

test('normal short-window noise can pass when the 300-tick signal is a slight majority', () => {
  const history = ticks(index => index < 150
    ? index % 2 === 0
    : index < 240
      ? index - 150 < 51
      : index - 240 < 25);
  const result = evaluateAdaptiveDemoFlow(history, { kind: 'EVEN', sampleSize: 300, historicalPercent: evenPercent(history) });
  assert.ok(result.longRate > 0.50 && result.longRate < 0.52);
  assert.ok(result.shortRate < 0.45);
  assert.equal(result.allowed, true);
  assert.ok(result.threshold <= 0.45);
});

test('a strong move against the signal is rejected even when the long window has a majority', () => {
  const history = ticks(index => index < 150
    ? index % 2 === 0
    : index < 240
      ? index - 150 < 80
      : index - 240 < 5);
  const result = evaluateAdaptiveDemoFlow(history, { kind: 'EVEN', sampleSize: 300, historicalPercent: evenPercent(history) });
  assert.ok(result.longRate > 0.50);
  assert.ok(result.shortRate < result.shortFloor);
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'ADAPTIVE_FLOW_GATE_BLOCKED');
});

test('the flow screen fails closed for stale-sized or unsupported inputs', () => {
  assert.equal(evaluateAdaptiveDemoFlow(ticks(() => true).slice(1), { kind: 'EVEN', sampleSize: 299, historicalPercent: 60 }).allowed, false);
  assert.equal(evaluateAdaptiveDemoFlow(ticks(() => true), { kind: 'UNKNOWN', sampleSize: 300, historicalPercent: 60 }).allowed, false);
});

test('adaptive flow accepts an Over barrier against its outcome baseline when recent flow supports it', () => {
  const history = digitTicks(index => index % 5 === 0 ? 8 : 9);
  const result = evaluateAdaptiveDemoFlow(history, {
    kind: 'OVER', barrier: 8, sampleSize: 300,
    historicalPercent: barrierPercent(history, 'OVER', 8),
  });
  assert.equal(result.mode, 'EXPLORATORY_DEMO_CALIBRATION');
  assert.equal(result.baselineRate, 0.1);
  assert.equal(result.allowed, true);
  assert.ok(result.flowScore >= result.threshold);
});

test('adaptive flow accepts an Under barrier against its outcome baseline when recent flow supports it', () => {
  const history = digitTicks(index => index % 5 === 0 ? 2 : 1);
  const result = evaluateAdaptiveDemoFlow(history, {
    kind: 'UNDER', barrier: 2, sampleSize: 300,
    historicalPercent: barrierPercent(history, 'UNDER', 2),
  });
  assert.equal(result.baselineRate, 0.2);
  assert.equal(result.allowed, true);
});

test('digit barrier flow rejects invalid barriers and recent deterioration', () => {
  const invalid = evaluateAdaptiveDemoFlow(digitTicks(() => 9), {
    kind: 'OVER', barrier: 10, sampleSize: 300, historicalPercent: 100,
  });
  assert.equal(invalid.code, 'ADAPTIVE_FLOW_BARRIER_INVALID');

  const deteriorating = digitTicks(index => index < 150 ? 9 : index < 240 ? 9 : 8);
  const blocked = evaluateAdaptiveDemoFlow(deteriorating, {
    kind: 'OVER', barrier: 8, sampleSize: 300,
    historicalPercent: barrierPercent(deteriorating, 'OVER', 8),
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.code, 'ADAPTIVE_FLOW_GATE_BLOCKED');
});
