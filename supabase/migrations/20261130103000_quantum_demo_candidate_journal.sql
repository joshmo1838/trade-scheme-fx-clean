-- Quote-aware Demo candidate journal. Additive and service-role only.
-- This records shadow diagnostics without changing bot contracts or gates.
create table if not exists public.quantum_demo_candidate_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null,
  control_version bigint not null,
  bot_id text not null,
  market_symbol text not null,
  signal_kind text not null,
  signal_score numeric,
  signal_sample_size integer,
  tick_epoch bigint not null,
  requested_contract jsonb not null default '{}'::jsonb,
  currency text not null,
  stake numeric,
  ask_price numeric,
  payout numeric,
  quote_spot numeric,
  quote_date_start bigint,
  quote_longcode text,
  proposal_id text,
  quote_received_at timestamptz,
  quote_spot_time bigint,
  break_even_probability numeric,
  quote_aware_status text not null default 'NOT_YET_VALIDATED'
    check (quote_aware_status in ('NOT_YET_VALIDATED','CALIBRATED')),
  decision text not null default 'PENDING'
    check (decision in ('PENDING','TRADED','SKIPPED')),
  trade_reason text,
  skip_reason text,
  order_id uuid references public.quantum_demo_bot_orders(id) on delete set null,
  settlement text,
  net_profit numeric,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, control_version, bot_id, tick_epoch)
);

create index if not exists quantum_demo_candidate_events_owner_recent
  on public.quantum_demo_candidate_events(user_id, account_id, control_version, created_at desc);
create index if not exists quantum_demo_candidate_events_order
  on public.quantum_demo_candidate_events(order_id) where order_id is not null;

alter table public.quantum_demo_candidate_events enable row level security;
revoke all on public.quantum_demo_candidate_events from public, anon, authenticated;
grant select, insert, update, delete on public.quantum_demo_candidate_events to service_role;
