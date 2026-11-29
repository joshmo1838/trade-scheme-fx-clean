import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeBotRiseFallSignal } from '../lib/quantum/free-bot-digits-strategy.mjs';

const ticksFromMoves = moves => {
  const ticks = [{ quote: 1000 }];
  for (const move of moves) {
    const previous = ticks.at(-1).quote;
    ticks.push({ quote: previous + (move === 'RISE' ? 1 : move === 'FALL' ? -1 : 0) });
  }
  return ticks;
};

test('selects the higher RISE/FALL rate across the latest 300 ticks', () => {
  const history = ticksFromMoves([...Array(180).fill('RISE'), ...Array(119).fill('FALL')]);
  const signal = freeBotRiseFallSignal(history);
  assert.equal(signal.kind, 'RISE');
  assert.equal(signal.sampleSize, 300);
  assert.equal(signal.moves, 299);
  assert.ok(Math.abs(signal.risePercent - (180 / 299 * 100)) < 1e-10);
  assert.ok(Math.abs(signal.fallPercent - (119 / 299 * 100)) < 1e-10);
});

test('skips a tied RISE/FALL rate', () => {
  const signal = freeBotRiseFallSignal(ticksFromMoves([...Array(149).fill('RISE'), ...Array(149).fill('FALL'), 'FLAT']));
  assert.equal(signal.kind, 'SKIP');
  assert.equal(signal.reason, 'TIED_HISTORICAL_RATES');
});

test('uses the latest 300 ticks and skips incomplete or invalid samples', () => {
  const older = ticksFromMoves([...Array(300).fill('FALL')]);
  const recent = ticksFromMoves([...Array(180).fill('RISE'), ...Array(119).fill('FALL')]);
  const signal = freeBotRiseFallSignal([...older, ...recent.slice(1)]);
  assert.equal(signal.kind, 'RISE');
  assert.equal(signal.sampleSize, 300);
  assert.equal(freeBotRiseFallSignal(recent.slice(1)).kind, 'SKIP');
  const invalid = [...recent];
  invalid.at(-1).quote = NaN;
  assert.equal(freeBotRiseFallSignal(invalid).kind, 'SKIP');
});
