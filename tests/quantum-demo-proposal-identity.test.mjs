import test from 'node:test';
import assert from 'node:assert/strict';
import { validBrokerProposal } from '../lib/quantum/demo-worker-safety.mjs';

const request = { proposal: 1, amount: 1, basis: 'stake', currency: 'USD', underlying_symbol: 'R_100', contract_type: 'DIGITEVEN', duration: 1, duration_unit: 't' };
const quote = now => ({
  id: 'proposal-abcdefghijklmnop0123456789XYZ',
  ask_price: 1,
  payout: 1.9,
  longcode: 'Win payout if the selected contract condition is met.',
  date_start: Math.floor(now / 1000),
  spot: 1234.56,
  spot_time: Math.floor(now / 1000),
  echo_req: request,
});
const expected = now => ({ request, market: 'R_100', currency: 'USD', contractType: 'DIGITEVEN',
  accountId: 'VRTC12345', sessionAccountId: 'VRTC12345', now });

test('proposal must echo the exact requested contract on the selected Demo session', () => {
  const now = Date.now();
  assert.equal(validBrokerProposal(quote(now), 1, expected(now)), true);
  const mismatch = { ...quote(now), echo_req: { ...request, duration: 2 } };
  assert.equal(validBrokerProposal(mismatch, 1, expected(now)), false);
  assert.equal(validBrokerProposal(quote(now), 1, { ...expected(now), sessionAccountId: 'VRTCOTHER' }), false);
});

test('proposal must carry a current market timestamp', () => {
  const now = Date.now();
  assert.equal(validBrokerProposal({ ...quote(now), spot_time: Math.floor((now - 20_000) / 1000) }, 1, expected(now)), false);
});
