import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeBotDigitsSignal } from '../lib/quantum/free-bot-digits-strategy.mjs';

const ticks = digits => digits.map(digit => ({
  quote: digit === 0 ? 10 : digit,
  pip_size: 0,
}));

test('chooses the parity with the largest share of the latest 300 ticks', () => {
  const history = ticks([...Array(180).fill(2), ...Array(120).fill(3)]);
  const signal = freeBotDigitsSignal(history, { tradeType: 'evenodd' });
  assert.equal(signal.kind, 'EVEN');
  assert.equal(signal.sampleSize, 300);
  assert.equal(signal.evenPercent, 60);
  assert.equal(signal.oddPercent, 40);
  assert.equal(signal.historicalPercent, 60);
});

test('skips an exact tie rather than choosing arbitrarily', () => {
  const signal = freeBotDigitsSignal(ticks([...Array(150).fill(2), ...Array(150).fill(3)]), { tradeType: 'evenodd' });
  assert.equal(signal.kind, 'SKIP');
  assert.equal(signal.reason, 'TIED_HISTORICAL_RATES');
});

test('requires 300 valid historical ticks', () => {
  assert.equal(freeBotDigitsSignal(ticks([...Array(299).fill(2)]), { tradeType: 'evenodd' }).kind, 'SKIP');
  const invalid = ticks([...Array(299).fill(2), 3]);
  invalid.at(-1).quote = 0;
  assert.equal(freeBotDigitsSignal(invalid, { tradeType: 'evenodd' }).kind, 'SKIP');
});
