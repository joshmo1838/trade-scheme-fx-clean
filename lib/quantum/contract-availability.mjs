function durationNumber(value) {
  const match = String(value ?? '').match(/^\s*(\d+)\s*(?:t|ticks?)?\s*$/i);
  return match ? Number(match[1]) : NaN;
}

function digitRangeHas(range, digit) {
  if (!Array.isArray(range)) return false;
  return range.some(item => Number(item) === digit || (typeof item === 'string' && (() => {
    const match = item.match(/^\s*(\d)\s*[-:]\s*(\d)\s*$/);
    return !!match && digit >= Number(match[1]) && digit <= Number(match[2]);
  })()));
}

function matchingMarketEntries(available, contractType, marketCategory) {
  const typed = available.filter(entry => entry?.contract_type === contractType);
  if (!marketCategory) return { entries: typed, error: '' };
  const entries = typed.filter(entry => entry?.market === marketCategory);
  return {
    entries,
    error: entries.length ? '' : 'Deriv contract market does not match the Blockly market selection.',
  };
}

export function resolveContractAvailability(available, contract, marketCategory, { allowMinimumTickDuration = false } = {}) {
  const unchanged = { ...contract };
  if (!Array.isArray(available)) return { contract: unchanged, reason: 'Deriv returned no contract availability list.' };
  const { entries, error } = matchingMarketEntries(available, contract.contract_type, marketCategory);
  if (contract.contract_family === 'MULTIPLIER') {
    if (!entries.length) return { contract: unchanged, reason: error || `Deriv does not currently offer ${contract.contract_type} on the selected symbol.` };
    const usable = entries.find(entry => {
      const range = entry.multiplier_range;
      return Array.isArray(range) && range.length > 0 &&
        range.every(value => Number.isFinite(Number(value))) &&
        Number.isInteger(contract.multiplier) &&
        range.some(value => Number(value) === contract.multiplier);
    });
    if (!usable) {
      const hasUsableRange = entries.some(entry => Array.isArray(entry.multiplier_range) && entry.multiplier_range.length > 0 && entry.multiplier_range.every(value => Number.isFinite(Number(value))));
      return { contract: unchanged, reason: hasUsableRange ? 'The selected multiplier is outside Deriv’s current range.' : 'Deriv did not provide a usable multiplier range.' };
    }
    return { contract: unchanged, reason: '' };
  }
  if (!entries.length) return { contract: unchanged, reason: error || `Deriv does not offer ${contract.contract_type} on the selected symbol.` };
  if (contract.duration_unit !== 't') {
    return { contract: unchanged, reason: 'Current 4.0 execution requires a one-tick expiry contract.' };
  }

  const tickEntries = entries.filter(entry => entry?.expiry_type === 'tick');
  if (!tickEntries.length) return { contract: unchanged, reason: `${contract.contract_type} is not offered with tick expiry.` };
  const ranges = tickEntries.map(entry => ({
    entry,
    min: durationNumber(entry.min_contract_duration),
    max: durationNumber(entry.max_contract_duration),
  })).filter(item => Number.isFinite(item.min) && Number.isFinite(item.max) && item.min > 0 && item.max >= item.min);
  const supportsBarrier = entry => contract.barrier === undefined ||
    digitRangeHas(entry.last_digit_range, Number(contract.barrier));
  const exact = ranges.find(item =>
    contract.duration >= item.min && contract.duration <= item.max && supportsBarrier(item.entry));
  if (exact) return { contract: unchanged, reason: '' };

  if (allowMinimumTickDuration) {
    const fastest = ranges
      .filter(item => item.min > contract.duration && supportsBarrier(item.entry))
      .sort((a, b) => a.min - b.min)[0];
    if (fastest) {
      return { contract: { ...unchanged, duration: fastest.min }, reason: '' };
    }
  }
  if (contract.barrier !== undefined && ranges.some(item => contract.duration >= item.min && contract.duration <= item.max)) {
    return { contract: unchanged, reason: `Digit barrier ${contract.barrier} is not confirmed in Deriv’s current last-digit range.` };
  }
  const tickBounds = tickEntries.map(entry => String(entry.min_contract_duration ?? '?') + '-' + String(entry.max_contract_duration ?? '?')).join(',').slice(0, 36) || 'none';
  return { contract: unchanged, reason: 'No supported tick duration for ' + contract.contract_type + '; bounds=' + tickBounds + '; min-fallback=' + (allowMinimumTickDuration ? 'on' : 'off') + '.' };
}

export function contractAvailabilityReason(available, contract, marketCategory) {
  return resolveContractAvailability(available, contract, marketCategory).reason;
}
