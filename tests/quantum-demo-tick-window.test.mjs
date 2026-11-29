import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isWithinEntryWindow,
  mergeTickWindow,
  QUANTUM_DEMO_ENTRY_WINDOW_MS,
  QUANTUM_DEMO_HISTORY_SIZE,
  ticksFromHistoryMessage,
} from '../worker/quantum-ai/tick-window.mjs';

const now = 1_800_000_000_000;
const tick = (epoch, quote = 100 + epoch / 1_000_000) => ({ symbol: 'R_25', epoch, quote, pip_size: 2 });

test('history response seeds an ordered 300-tick window without waiting for new ticks', () => {
  const times = Array.from({ length: 325 }, (_, index) => 1_800_000_000 + index);
  const prices = times.map((_, index) => 100 + index / 100);
  const loaded = ticksFromHistoryMessage({ history: { times, prices }, pip_size: 2 }, 'R_25', 1_800_000_400_000);
  assert.equal(loaded.length, QUANTUM_DEMO_HISTORY_SIZE);
  assert.equal(loaded[0].epoch, times.at(-300));
  assert.equal(loaded.at(-1).epoch, times.at(-1));
});

test('invalid, duplicate, wrong-market and future history is rejected while live ticks are retained', () => {
  const mergeNow = now + 5_000;
  const current = [tick(1_800_000_000)];
  const incoming = [
    tick(1_800_000_000, 101),
    tick(1_800_000_001),
    { ...tick(1_800_000_002), symbol: 'R_50' },
    { ...tick(1_800_000_003), quote: NaN },
    tick(Math.floor(mergeNow / 1000) + 1),
  ];
  const merged = mergeTickWindow(current, incoming, 'R_25', mergeNow);
  assert.deepEqual(merged.map(item => item.epoch), [1_800_000_000, 1_800_000_001]);
  assert.equal(merged[0].quote, 101);
});

test('entry candidates expire after three seconds and future ticks are rejected', () => {
  const epoch = Math.floor(now / 1000);
  assert.equal(QUANTUM_DEMO_ENTRY_WINDOW_MS, 3_000);
  assert.equal(isWithinEntryWindow(epoch, now + 3_000), true);
  assert.equal(isWithinEntryWindow(epoch, now + 3_001), false);
  assert.equal(isWithinEntryWindow(epoch + 1, now), false);
});
