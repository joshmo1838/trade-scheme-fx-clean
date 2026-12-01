import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdaptiveDemoFlow } from '../lib/quantum/demo-market-flow-gate.mjs';

function ticks(evenIndices) {
  return Array.from({ length: 300 }, (_, index) => ({
    quote: 100 + ((evenIndices(index) ? 2 : 3) / 10),
    pip_size: 1,
  }));
}

test('aligned fast and medium flow lowers the calibration gate and allows an exploratory Demo candidate', () => {
  const history = ticks(index => index < 150 ? index % 2 === 0 : index % 5 !== 0);
  const signal = { kind: 'EVEN', sampleSize: 300, historicalPercent: history.filter(t => Math.floor(t.quote * 10 + 1e-7) % 10 % 2 === 0).length / 300 * 100 };
  const result = evaluateAdaptiveDemoFlow(history, signal);
  assert.equal(result.mode, 'EXPLORATORY_DEMO_CALIBRATION');
  assert.equal(result.threshold, 0.505);
  assert.equal(result.allowed, true);
  assert.ok(result.shortRate >= 0.54);
  assert.ok(result.mediumRate >= 0.52);
});

test('weak or opposing short-window flow raises the threshold and blocks the candidate', () => {
  const history = ticks(index => index < 240 ? index % 2 === 0 : index % 5 === 0);
  const evenRate = history.filter(t => Math.floor(t.quote * 10 + 1e-7) % 10 % 2 === 0).length / 300 * 100;
  const result = evaluateAdaptiveDemoFlow(history, { kind: 'EVEN', sampleSize: 300, historicalPercent: evenRate });
  assert.equal(result.allowed, false);
  assert.equal(result.threshold, 0.54);
  assert.equal(result.code, 'ADAPTIVE_FLOW_GATE_BLOCKED');
});

test('the flow screen fails closed for stale-sized or unsupported inputs', () => {
  assert.equal(evaluateAdaptiveDemoFlow(ticks(() => true).slice(1), { kind: 'EVEN', sampleSize: 299, historicalPercent: 60 }).allowed, false);
  assert.equal(evaluateAdaptiveDemoFlow(ticks(() => true), { kind: 'UNKNOWN', sampleSize: 300, historicalPercent: 60 }).allowed, false);
});
