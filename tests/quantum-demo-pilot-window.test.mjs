import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/migrations/20261129110000_admin_demo_pilot_48h.sql', import.meta.url), 'utf8');

test('admin Demo pilot has a non-resettable 48-hour first-run window', () => {
  assert.match(migration, /started_at = now\(\)/);
  assert.match(migration, /expires_at = now\(\) \+ interval '48 hours'/);
  assert.match(migration, /w\.started_at is null/);
  assert.match(migration, /on conflict \(singleton\) do nothing/i);
  assert.match(migration, /pilot_user_id is distinct from new\.user_id/);
  assert.match(migration, /w\.expires_at <= now\(\)/);
});

test('expiry blocks new runs, order reservations and purchase attempts', () => {
  assert.match(migration, /before insert or update of mode, heartbeat_at on public\.quantum_demo_bot_control/i);
  assert.match(migration, /before insert or update of status on public\.quantum_demo_bot_orders/i);
  assert.match(migration, /new\.status in \('reserved', 'buy_unknown'\)/);
  assert.match(migration, /48-hour admin Demo pilot expired; new orders are disabled/);
});

test('expired pilot still permits settlement of an already-open Demo contract', () => {
  assert.match(migration, /Final settlement remains available after expiry/);
  assert.doesNotMatch(migration, /new\.status in \([^)]*'won'[^)]*'lost'[^)]*'sold'/);
});
