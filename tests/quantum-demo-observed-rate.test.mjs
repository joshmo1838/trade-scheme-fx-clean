import test from 'node:test';
import assert from 'node:assert/strict';
import { demoQuoteObservedRate } from '../lib/quantum/demo-execution-eligibility.mjs';

test('high raw tick frequency remains shadow data and cannot authorize a purchase', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 55 }, { ask_price: 1, payout: 1.9 });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'UNVALIDATED_SIGNAL_CANNOT_AUTHORIZE');
  assert.equal(result.sampleSize, 300);
  assert.equal(result.breakEvenProbability, 1 / 1.9);
  assert.equal(result.validationStatus, 'NOT_YET_VALIDATED');
  assert.equal(result.quoteAwareMode, 'SHADOW');
});

test('raw tick frequency below 52 percent is not a fixed purchase cutoff', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 50 }, { ask_price: 1, payout: 1.9 });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'UNVALIDATED_SIGNAL_CANNOT_AUTHORIZE');
  assert.equal(result.observedRate, 0.5);
  assert.equal(result.validationStatus, 'NOT_YET_VALIDATED');
});

test('even a high unvalidated score cannot authorize when quote break-even is high', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 60 }, { ask_price: 1, payout: 1 });
  assert.equal(result.allowed, false);
  assert.equal(result.breakEvenProbability, 1);
});

test('the shadow signal report fails closed on insufficient ticks or malformed economics', () => {
  assert.equal(demoQuoteObservedRate({ sampleSize: 299, historicalPercent: 60 }, { ask_price: 1, payout: 1.9 }).allowed, false);
  assert.equal(demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 60 }, { ask_price: 1, payout: 0 }).allowed, false);
});
