-- Manual Digit Over/Under uses virtual Demo funds only. One unresolved ticket,
-- USD only, and conservative server-enforced session limits.
create table if not exists public.manual_digit_demo_orders (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null,
  currency text not null check (currency = 'USD'),
  market_symbol text not null check (market_symbol in ('1HZ25V','1HZ50V','1HZ75V','1HZ100V','R_25','R_100')),
  contract_type text not null check (contract_type in ('DIGITOVER','DIGITUNDER')),
  barrier text not null check (barrier ~ '^[0-9]$'),
  duration integer not null check (duration = 1),
  duration_unit text not null check (duration_unit = 't'),
  strategy_version text not null check (strategy_version = 'manual-digit-flow-v1'),
  stake numeric not null check (stake > 0 and stake <= 10 and scale(stake) <= 2),
  ask_price numeric,
  payout numeric,
  proposal_id text,
  longcode text,
  quote_spot numeric,
  quote_spot_time bigint,
  quote_expires_at timestamptz,
  gate_details jsonb not null default '{}'::jsonb,
  edge_details jsonb not null default '{}'::jsonb,
  status text not null default 'quoted'
    check (status in ('quoted','reserved','buy_unknown','open','won','lost','sold','skipped','rejected','expired','cancelled')),
  pending_reason text,
  reconciliation_status text,
  buy_requested_at timestamptz,
  contract_id text,
  buy_transaction_id text,
  buy_price numeric,
  sell_price numeric,
  profit numeric,
  opened_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists manual_digit_one_unresolved_per_user
  on public.manual_digit_demo_orders(user_id)
  where status in ('quoted','reserved','buy_unknown','open');
create unique index if not exists manual_digit_contract_unique
  on public.manual_digit_demo_orders(account_id,contract_id)
  where contract_id is not null;
create index if not exists manual_digit_settled_calibration
  on public.manual_digit_demo_orders(user_id,account_id,market_symbol,contract_type,barrier,duration,duration_unit,strategy_version,settled_at)
  where status in ('won','lost','sold') and settled_at is not null and profit is not null;

-- Serialize cross-workspace Demo reservations. Existing Deriv/Quantum reserve
-- RPCs update their order rows to reserved; this trigger shares a per-user
-- advisory lock with the manual reservation RPC and blocks if a manual Digit
-- contract already holds risk or is unresolved.
create or replace function public.senfx_guard_manual_digit_parallel_demo_orders()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.status='reserved' and (tg_op='INSERT' or old.status is distinct from 'reserved') then
    perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,51635));
    if exists(select 1 from public.manual_digit_demo_orders where user_id=new.user_id and status in ('reserved','buy_unknown','open')) or
       exists(select 1 from public.deriv_demo_orders where user_id=new.user_id and status in ('reserved','buy_unknown','open')) or
       exists(select 1 from public.senfx_demo_bot_orders where user_id=new.user_id and status in ('reserved','buy_unknown','open')) or
       exists(select 1 from public.quantum_demo_bot_orders where user_id=new.user_id and status in ('reserved','buy_unknown','open')) then
      raise exception using errcode='23505',message='Another unresolved Demo order already holds this user reservation.';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.senfx_guard_manual_digit_parallel_demo_orders() from public,anon,authenticated;
drop trigger if exists senfx_guard_manual_digit_demo_orders on public.deriv_demo_orders;
create trigger senfx_guard_manual_digit_demo_orders before insert or update of status on public.deriv_demo_orders
for each row execute function public.senfx_guard_manual_digit_parallel_demo_orders();
drop trigger if exists senfx_guard_manual_digit_bot_orders on public.senfx_demo_bot_orders;
create trigger senfx_guard_manual_digit_bot_orders before insert or update of status on public.senfx_demo_bot_orders
for each row execute function public.senfx_guard_manual_digit_parallel_demo_orders();
drop trigger if exists senfx_guard_manual_digit_quantum_orders on public.quantum_demo_bot_orders;
create trigger senfx_guard_manual_digit_quantum_orders before insert or update of status on public.quantum_demo_bot_orders
for each row execute function public.senfx_guard_manual_digit_parallel_demo_orders();

create table if not exists public.manual_digit_demo_daily_risk (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null,
  risk_date date not null,
  currency text not null check (currency = 'USD'),
  daily_loss_limit numeric not null default 20 check (daily_loss_limit = 20),
  realized_loss numeric not null default 0 check (realized_loss >= 0),
  reserved_loss numeric not null default 0 check (reserved_loss >= 0),
  confirmed_trades integer not null default 0 check (confirmed_trades >= 0 and confirmed_trades <= 20),
  updated_at timestamptz not null default now(),
  primary key(user_id,account_id,risk_date)
);

alter table public.manual_digit_demo_orders enable row level security;
alter table public.manual_digit_demo_daily_risk enable row level security;
revoke all on public.manual_digit_demo_orders, public.manual_digit_demo_daily_risk from public,anon,authenticated;
grant select,insert,update,delete on public.manual_digit_demo_orders, public.manual_digit_demo_daily_risk to service_role;

create or replace function public.senfx_manual_digit_reserve(p_user_id uuid,p_order_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.deriv_connections%rowtype; o public.manual_digit_demo_orders%rowtype;
        r public.manual_digit_demo_daily_risk%rowtype; v_day date := (now() at time zone 'UTC')::date;
begin
  select * into c from public.deriv_connections where user_id=p_user_id for update;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,51635));
  select * into o from public.manual_digit_demo_orders where id=p_order_id and user_id=p_user_id for update;
  if c.user_id is null or c.status<>'connected' or c.active_account_type<>'demo' or
     c.active_account_id is distinct from o.account_id or c.expires_at<=now() then
    return jsonb_build_object('allowed',false,'code','VERIFIED_DEMO_ACCOUNT_REQUIRED');
  end if;
  if o.id is null or o.status<>'quoted' or o.quote_expires_at is null or o.quote_expires_at<=now() or o.currency<>'USD' or
     o.duration<>1 or o.duration_unit<>'t' or o.strategy_version<>'manual-digit-flow-v1' or
     o.ask_price is null or o.ask_price<=0 or o.ask_price>o.stake or o.payout is null or o.payout<=o.ask_price or
     o.proposal_id is null or o.proposal_id !~ '^[A-Za-z0-9_-]{32,128}$' or
     o.gate_details->>'allowed' is distinct from 'true' or
     o.edge_details->>'allowed' is distinct from 'true' or
     o.edge_details->>'status' is distinct from 'validated' or
     coalesce((o.edge_details->>'expectedValuePerTrade')::numeric,0)<=0 or
     coalesce((o.edge_details->>'probabilityLowerBound')::numeric,0)<=coalesce((o.edge_details->>'breakEvenProbability')::numeric,1) then
    return jsonb_build_object('allowed',false,'code','QUOTE_INVALID_OR_EXPIRED');
  end if;
  if exists(select 1 from public.deriv_demo_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) or
     exists(select 1 from public.senfx_demo_bot_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) or
     exists(select 1 from public.quantum_demo_bot_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) or
     exists(select 1 from public.manual_digit_demo_orders where user_id=p_user_id and id<>p_order_id and status in ('quoted','reserved','buy_unknown','open')) then
    return jsonb_build_object('allowed',false,'code','PRIOR_DEMO_ORDER_UNRESOLVED');
  end if;
  insert into public.manual_digit_demo_daily_risk(user_id,account_id,risk_date,currency)
  values(p_user_id,o.account_id,v_day,o.currency) on conflict(user_id,account_id,risk_date) do nothing;
  select * into r from public.manual_digit_demo_daily_risk where user_id=p_user_id and account_id=o.account_id and risk_date=v_day for update;
  if r.daily_loss_limit<>20 or r.currency<>'USD' or r.realized_loss+r.reserved_loss+o.stake>r.daily_loss_limit or r.confirmed_trades>=20 then
    return jsonb_build_object('allowed',false,'code','DEMO_SESSION_LIMIT_REACHED');
  end if;
  update public.manual_digit_demo_daily_risk set reserved_loss=reserved_loss+o.stake,confirmed_trades=confirmed_trades+1,updated_at=now()
   where user_id=p_user_id and account_id=o.account_id and risk_date=v_day returning * into r;
  update public.manual_digit_demo_orders set status='reserved',updated_at=now() where id=o.id;
  return jsonb_build_object('allowed',true,'reservedLoss',r.reserved_loss,'dailyLossLimit',r.daily_loss_limit,'confirmedTrades',r.confirmed_trades);
end;
$$;

create or replace function public.senfx_manual_digit_mark_attempt(p_user_id uuid,p_order_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.manual_digit_demo_orders%rowtype;
begin
  select * into o from public.manual_digit_demo_orders where id=p_order_id and user_id=p_user_id for update;
  if o.id is null or o.status<>'reserved' or o.buy_requested_at is not null then
    return jsonb_build_object('allowed',false,'code','DUPLICATE_OR_UNRESERVED_BUY');
  end if;
  update public.manual_digit_demo_orders set status='buy_unknown',buy_requested_at=now(),pending_reason='Buy sent; waiting for Deriv confirmation.',reconciliation_status='awaiting_deriv_contract_or_statement',updated_at=now() where id=o.id;
  return jsonb_build_object('allowed',true,'neverRetryUnknown',true);
end;
$$;

-- Release only a reservation for which the Buy marker was never committed.
-- This is safe to retry; a buy_unknown/open order can never be released here.
create or replace function public.senfx_manual_digit_release(p_user_id uuid,p_order_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.manual_digit_demo_orders%rowtype; r public.manual_digit_demo_daily_risk%rowtype; v_day date;
begin
  select * into o from public.manual_digit_demo_orders where id=p_order_id and user_id=p_user_id for update;
  if o.id is null or o.status<>'reserved' or o.buy_requested_at is not null then
    return jsonb_build_object('released',false,'code','RESERVATION_NOT_RELEASABLE');
  end if;
  v_day := (o.created_at at time zone 'UTC')::date;
  select * into r from public.manual_digit_demo_daily_risk where user_id=p_user_id and account_id=o.account_id and risk_date=v_day for update;
  if r.user_id is null or r.reserved_loss<o.stake or r.confirmed_trades<1 then
    return jsonb_build_object('released',false,'code','RISK_RESERVATION_MISSING');
  end if;
  update public.manual_digit_demo_daily_risk set reserved_loss=greatest(0,reserved_loss-o.stake),confirmed_trades=confirmed_trades-1,updated_at=now()
   where user_id=p_user_id and account_id=o.account_id and risk_date=v_day;
  update public.manual_digit_demo_orders set status='rejected',pending_reason=left(coalesce(p_reason,'Buy marker was not recorded; no purchase sent.'),240),reconciliation_status='terminal_no_purchase',updated_at=now() where id=o.id;
  return jsonb_build_object('released',true);
end;
$$;

create or replace function public.senfx_manual_digit_settle(p_user_id uuid,p_order_id uuid,p_contract_id text,p_tx_id text,p_status text,p_buy numeric,p_sell numeric,p_profit numeric)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.manual_digit_demo_orders%rowtype; r public.manual_digit_demo_daily_risk%rowtype; v_day date;
begin
  if p_status not in ('won','lost','sold') or p_contract_id is null or p_tx_id is null or p_buy is null or p_buy<=0 or p_sell is null or p_sell<0 or p_profit is null then
    return jsonb_build_object('settled',false,'code','INVALID_SETTLEMENT');
  end if;
  select * into o from public.manual_digit_demo_orders where id=p_order_id and user_id=p_user_id for update;
  if o.id is null or o.status not in ('buy_unknown','open') or o.buy_requested_at is null or p_buy>o.stake or abs((p_sell-p_buy)-p_profit)>0.02 then
    return jsonb_build_object('settled',false,'code','ORDER_NOT_SETTLEABLE');
  end if;
  v_day := (o.buy_requested_at at time zone 'UTC')::date;
  select * into r from public.manual_digit_demo_daily_risk where user_id=p_user_id and account_id=o.account_id and risk_date=v_day for update;
  if r.user_id is null or r.reserved_loss<o.stake then return jsonb_build_object('settled',false,'code','RISK_RESERVATION_MISSING'); end if;
  update public.manual_digit_demo_daily_risk set reserved_loss=greatest(0,reserved_loss-o.stake),realized_loss=realized_loss+greatest(0,-p_profit),updated_at=now()
   where user_id=p_user_id and account_id=o.account_id and risk_date=v_day;
  update public.manual_digit_demo_orders set status=p_status,contract_id=p_contract_id,buy_transaction_id=p_tx_id,buy_price=p_buy,sell_price=p_sell,profit=p_profit,opened_at=coalesce(opened_at,buy_requested_at),settled_at=now(),pending_reason=null,reconciliation_status='settled_confirmed',updated_at=now() where id=o.id;
  return jsonb_build_object('settled',true,'profit',p_profit,'status',p_status);
end;
$$;

revoke all on function public.senfx_manual_digit_reserve(uuid,uuid) from public,anon,authenticated;
revoke all on function public.senfx_manual_digit_mark_attempt(uuid,uuid) from public,anon,authenticated;
revoke all on function public.senfx_manual_digit_release(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.senfx_manual_digit_settle(uuid,uuid,text,text,text,numeric,numeric,numeric) from public,anon,authenticated;
grant execute on function public.senfx_manual_digit_reserve(uuid,uuid) to service_role;
grant execute on function public.senfx_manual_digit_mark_attempt(uuid,uuid) to service_role;
grant execute on function public.senfx_manual_digit_release(uuid,uuid,text) to service_role;
grant execute on function public.senfx_manual_digit_settle(uuid,uuid,text,text,text,numeric,numeric,numeric) to service_role;
