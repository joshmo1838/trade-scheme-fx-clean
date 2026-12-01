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

test('aligned fast and medium flow lowers the calibration gate and allows an exploratory Demo candidate', () => {
  const history = ticks(index => index < 150 ? index % 2 === 0 : index % 5 !== 0);
  const result = evaluateAdaptiveDemoFlow(history, { kind: 'EVEN', sampleSize: 300, historicalPercent: evenPercent(history) });
  assert.equal(result.mode, 'EXPLORATORY_DEMO_CALIBRATION');
  assert.equal(result.threshold, 0.48);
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
  assert.ok(result.threshold < 0.52);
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
