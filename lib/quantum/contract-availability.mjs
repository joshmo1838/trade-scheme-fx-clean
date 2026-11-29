function durationNumber(value) {
  const match = String(value ?? '').match(/^\\s*(\\d+)\\s*(?:t|ticks?)?\\s*$/i);
  return match ? Number(match[1]) : NaN;
}

function digitRangeHas(range, digit) {
  if (!Array.isArray(range)) return false;
  return range.some(item => Number(item) === digit || (typeof item === 'string' && (() => {
    const match = item.match(/^\\s*(\\d)\\s*[-:]\\s*(\\d)\\s*$/);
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

export function contractAvailabilityReason(available, contract, marketCategory) {
  if (!Array.isArray(available)) return 'Deriv returned no contract availability list.';
  const { entries, error } = matchingMarketEntries(available, contract.contract_type, marketCategory);
  if (contract.contract_family === 'MULTIPLIER') {
    if (!entries.length) return error || `Deriv does not currently offer ${contract.contract_type} on the selected symbol.`;
    const usable = entries.find(entry => {
      const range = entry.multiplier_range;
      return Array.isArray(range) && range.length > 0 &&
        range.every(value => Number.isFinite(Number(value))) &&
        Number.isInteger(contract.multiplier) &&
        range.some(value => Number(value) === contract.multiplier);
    });
    if (!usable) return 'The selected multiplier is outside Deriv’s current range.';
    return '';
  }
  if (!entries.length) return error || `Deriv does not offer ${contract.contract_type} on the selected symbol.`;
  if (contract.duration_unit !== 't' || contract.duration !== 1) return 'Current 4.0 execution requires a one-tick contract.';

  // contracts_for can return multiple rows for the same contract type. Match the
  // requested market and expiry together instead of rejecting against the first row.
  const tickEntries = entries.filter(entry => entry?.expiry_type === 'tick');
  if (!tickEntries.length) return `${contract.contract_type} is not offered with tick expiry.`;
  const durationMatches = tickEntries.filter(entry => {
    const min = durationNumber(entry.min_contract_duration);
    const max = durationNumber(entry.max_contract_duration);
    return Number.isFinite(min) && Number.isFinite(max) && contract.duration >= min && contract.duration <= max;
  });
  if (!durationMatches.length) return 'A one-tick duration is outside Deriv’s current limits for ' + contract.contract_type + '.';
  if (contract.barrier !== undefined &&
    !durationMatches.some(entry => digitRangeHas(entry.last_digit_range, Number(contract.barrier)))) {
    return `Digit barrier ${contract.barrier} is not confirmed in Deriv’s current last-digit range.`;
  }
  return '';
}
