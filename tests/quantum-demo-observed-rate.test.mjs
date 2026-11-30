import test from 'node:test';
import assert from 'node:assert/strict';
import { demoQuoteObservedRate } from '../lib/quantum/demo-execution-eligibility.mjs';

test('research pilot keeps its existing signal gate and labels quote break-even as unvalidated shadow data', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 55 }, { ask_price: 1, payout: 1.9 });
  assert.equal(result.allowed, true);
  assert.equal(result.validated, false);
  assert.equal(result.sampleSize, 300);
  assert.equal(result.minimumObservedRate, 0.53);
  assert.equal(result.breakEvenProbability, 1 / 1.9);
  assert.equal(result.validationStatus, 'NOT_YET_VALIDATED');
  assert.equal(result.quoteAwareMode, 'SHADOW');
});

test('research pilot skips entries below its existing signal gate, without a break-even comparison', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 50 }, { ask_price: 1, payout: 1.9 });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'OBSERVED_RATE_BELOW_53_PERCENT');
});

test('unvalidated tick score is not compared with break-even to permit or block entry', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 60 }, { ask_price: 1, payout: 1 });
  assert.equal(result.allowed, true);
  assert.equal(result.breakEvenProbability, 1);
  assert.equal(result.validationStatus, 'NOT_YET_VALIDATED');
});

test('research pilot fails closed with fewer than 300 observations or malformed quotes', () => {
  assert.equal(demoQuoteObservedRate({ sampleSize: 299, historicalPercent: 60 }, { ask_price: 1, payout: 1.9 }).allowed, false);
  assert.equal(demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 60 }, { ask_price: 1, payout: 0 }).allowed, false);
});
