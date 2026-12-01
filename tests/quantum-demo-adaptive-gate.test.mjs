import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSettledQuoteEdge } from '../lib/quantum/demo-settled-edge.mjs';

test('the adaptive gate follows live quote break-even using the conservative settled-Demo bound', () => {
  const selection = { selected: true, stats: { wilsonLower: 0.60 } };
  const favorableQuote = evaluateSettledQuoteEdge(selection, { ask_price: 1, payout: 1.8 });
  assert.equal(favorableQuote.allowed, true);
  assert.equal(favorableQuote.breakEvenProbability, 1 / 1.8);
  assert.ok(favorableQuote.probabilityLowerBound > favorableQuote.breakEvenProbability);
  assert.ok(favorableQuote.expectedValuePerTrade > 0);

  const worsePayoutQuote = evaluateSettledQuoteEdge(selection, { ask_price: 1, payout: 1.5 });
  assert.equal(worsePayoutQuote.allowed, false);
  assert.equal(worsePayoutQuote.code, 'NO_CREDIBLE_POSITIVE_EDGE_AFTER_COSTS');
  assert.equal(worsePayoutQuote.breakEvenProbability, 1 / 1.5);
});

test('unvalidated or shadow-only selection never passes the adaptive gate', () => {
  const result = evaluateSettledQuoteEdge({ selected: false, reason: 'INSUFFICIENT_SETTLED_SAMPLE' }, { ask_price: 1, payout: 2 });
  assert.equal(result.allowed, false);
  assert.equal(result.status, 'shadow mode — not yet validated');
});
