import test from 'node:test';
import assert from 'node:assert/strict';
import { demoQuoteObservedRate } from '../lib/quantum/demo-execution-eligibility.mjs';

test('48-hour research pilot accepts only 300-tick observed rate above quote break-even', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 55 }, { ask_price: 1, payout: 1.9 });
  assert.equal(result.allowed, true);
  assert.equal(result.validated, false);
  assert.equal(result.sampleSize, 300);
});

test('research pilot skips entries whose observed rate does not clear break-even', () => {
  const result = demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 50 }, { ask_price: 1, payout: 1.9 });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'OBSERVED_RATE_BELOW_QUOTE_BREAK_EVEN');
});

test('research pilot fails closed with fewer than 300 observations or malformed quotes', () => {
  assert.equal(demoQuoteObservedRate({ sampleSize: 299, historicalPercent: 60 }, { ask_price: 1, payout: 1.9 }).allowed, false);
  assert.equal(demoQuoteObservedRate({ sampleSize: 300, historicalPercent: 60 }, { ask_price: 1, payout: 1 }).allowed, false);
});
