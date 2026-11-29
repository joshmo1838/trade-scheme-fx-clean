alter table public.quantum_demo_bot_orders
  add column if not exists entry_spot numeric,
  add column if not exists exit_spot numeric;

comment on column public.quantum_demo_bot_orders.entry_spot is
  'Entry spot reported by the verified Deriv Demo open contract.';
comment on column public.quantum_demo_bot_orders.exit_spot is
  'Exit spot reported by the verified Deriv Demo open contract.';
