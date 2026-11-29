alter table public.quantum_demo_bot_orders
  add column if not exists reconnect_sell_requested_at timestamptz;

comment on column public.quantum_demo_bot_orders.reconnect_sell_requested_at is
  'Set before an automatic market sell on confirmed worker disconnect; prevents duplicate sell requests when the response is ambiguous.';
