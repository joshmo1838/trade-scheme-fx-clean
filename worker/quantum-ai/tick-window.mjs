export const QUANTUM_DEMO_HISTORY_SIZE = 300;
export const QUANTUM_DEMO_ENTRY_WINDOW_MS = 3_000;

export function mergeTickWindow(current, incoming, symbol, now = Date.now(), limit = QUANTUM_DEMO_HISTORY_SIZE) {
  if (!Array.isArray(current) || !Array.isArray(incoming) || typeof symbol !== 'string' ||
      !Number.isFinite(now) || !Number.isInteger(limit) || limit < 1) return [];

  const ticks = new Map();
  for (const tick of [...current, ...incoming]) {
    if (tick?.symbol !== symbol || !Number.isSafeInteger(tick.epoch) || tick.epoch <= 0 ||
        tick.epoch * 1000 > now || !Number.isFinite(tick.quote) || tick.quote <= 0 ||
        !Number.isInteger(tick.pip_size) || tick.pip_size < 0 || tick.pip_size > 12) continue;
    ticks.set(tick.epoch, { symbol, epoch: tick.epoch, quote: tick.quote, pip_size: tick.pip_size });
  }
  return [...ticks.values()].sort((a, b) => a.epoch - b.epoch).slice(-limit);
}

export function ticksFromHistoryMessage(message, symbol, now = Date.now()) {
  const prices = message?.history?.prices;
  const times = message?.history?.times;
  const pipSize = Number(message?.pip_size);
  if (!Array.isArray(prices) || !Array.isArray(times) || prices.length !== times.length ||
      !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 12) return [];
  const ticks = prices.map((quote, index) => ({
    symbol,
    epoch: Number(times[index]),
    quote: Number(quote),
    pip_size: pipSize,
  }));
  return mergeTickWindow([], ticks, symbol, now);
}

export function isWithinEntryWindow(tickEpoch, now = Date.now()) {
  const age = now - Number(tickEpoch) * 1000;
  return Number.isSafeInteger(Number(tickEpoch)) && Number.isFinite(now) &&
    age >= 0 && age <= QUANTUM_DEMO_ENTRY_WINDOW_MS;
}
