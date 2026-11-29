-- One-time, admin-allowlisted Deriv Demo pilot window.
-- The clock starts with the first authorized bot Run and cannot be reset.
begin;

create table if not exists public.quantum_demo_pilot_window (
  singleton boolean primary key default true check (singleton),
  pilot_user_id uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  expires_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((started_at is null and expires_at is null) or
         (started_at is not null and expires_at = started_at + interval '48 hours'))
);

insert into public.quantum_demo_pilot_window(singleton)
values (true)
on conflict (singleton) do nothing;

alter table public.quantum_demo_pilot_window enable row level security;
revoke all on public.quantum_demo_pilot_window from public, anon, authenticated;
grant select, insert, update, delete on public.quantum_demo_pilot_window to service_role;

create or replace function public.enforce_quantum_demo_pilot_window()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  w public.quantum_demo_pilot_window%rowtype;
begin
  if tg_table_name = 'quantum_demo_bot_control' then
    if new.mode <> 'running' then
      return new;
    end if;

    select * into w
      from public.quantum_demo_pilot_window
      where singleton = true
      for update;

    if not found then
      raise exception 'DEMO_PILOT_WINDOW_UNAVAILABLE' using errcode = '55000';
    end if;

    -- Latch the first caller only. The API separately requires the configured
    -- admin pilot user; this database latch prevents another account taking over.
    if w.started_at is null then
      if tg_op = 'INSERT' or old.mode <> 'running' then
        update public.quantum_demo_pilot_window
           set pilot_user_id = new.user_id,
               started_at = now(),
               expires_at = now() + interval '48 hours',
               updated_at = now()
         where singleton = true;
        return new;
      end if;
      new.mode := 'stopped';
      new.observed_state := 'stopped';
      new.worker_id := null;
      new.lease_expires_at := null;
      new.stopped_at := now();
      new.last_error := 'No 48-hour admin Demo pilot window; run stopped';
      new.control_version := old.control_version + 1;
      return new;
    end if;

    if w.pilot_user_id is distinct from new.user_id then
      if tg_op = 'UPDATE' and old.mode = 'running' then
        new.mode := 'stopped';
        new.observed_state := 'stopped';
        new.worker_id := null;
        new.lease_expires_at := null;
        new.stopped_at := now();
        new.last_error := 'Admin Demo pilot account mismatch; run stopped';
        new.control_version := old.control_version + 1;
        return new;
      end if;
      raise exception 'DEMO_PILOT_ADMIN_ONLY' using errcode = '42501';
    end if;

    if w.closed_at is not null or w.expires_at is null or w.expires_at <= now() then
      if tg_op = 'UPDATE' and old.mode = 'running' then
        new.mode := 'stopped';
        new.observed_state := 'stopped';
        new.worker_id := null;
        new.lease_expires_at := null;
        new.stopped_at := now();
        new.last_error := '48-hour admin Demo pilot expired; new orders are disabled';
        new.control_version := old.control_version + 1;
        return new;
      end if;
      raise exception 'DEMO_PILOT_WINDOW_EXPIRED' using errcode = '55000';
    end if;

    return new;
  end if;

  -- Only reservation and buy-attempt transitions require an open window.
  -- Final settlement remains available after expiry so an existing Demo
  -- contract can be reconciled safely.
  if new.status in ('reserved', 'buy_unknown') then
    perform 1
      from public.quantum_demo_pilot_window
     where singleton = true
       and pilot_user_id = new.user_id
       and started_at is not null
       and expires_at > now()
       and closed_at is null;
    if not found then
      raise exception 'DEMO_PILOT_WINDOW_EXPIRED' using errcode = '55000';
    end if;
  end if;
  return new;
end $$;

-- Return a negative lease on expiry and stop the existing run in the same
-- transaction, so the worker cannot treat an expired heartbeat as ownership.
create or replace function public.quantum_demo_worker_heartbeat(
  p_user_id uuid, p_worker_id text, p_version bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.quantum_demo_bot_control%rowtype;
  w public.quantum_demo_pilot_window%rowtype;
begin
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{12,90}$' then
    return jsonb_build_object('owned', false);
  end if;

  select * into w from public.quantum_demo_pilot_window where singleton = true;
  if not found or w.pilot_user_id is distinct from p_user_id or
     w.started_at is null or w.expires_at <= now() or w.closed_at is not null then
    update public.quantum_demo_bot_control
       set mode = 'stopped', observed_state = 'stopped', worker_id = null,
           lease_expires_at = null, stopped_at = now(),
           last_error = '48-hour admin Demo pilot expired; new orders are disabled',
           control_version = control_version + 1, updated_at = now()
     where user_id = p_user_id and mode = 'running';
    return jsonb_build_object('owned', false, 'code', 'DEMO_PILOT_WINDOW_EXPIRED');
  end if;

  select * into r from public.quantum_demo_bot_control where user_id = p_user_id for update;
  if not found or r.mode <> 'running' or r.control_version <> p_version or
     (r.worker_id is not null and r.worker_id <> p_worker_id and r.lease_expires_at > now()) then
    return jsonb_build_object('owned', false, 'code', 'STALE_OR_OWNED_LEASE');
  end if;

  update public.quantum_demo_bot_control
     set worker_id = p_worker_id, observed_state = 'running', heartbeat_at = now(),
         lease_expires_at = now() + interval '20 seconds', updated_at = now()
   where user_id = p_user_id returning * into r;
  if r.mode <> 'running' then
    return jsonb_build_object('owned', false, 'code', 'DEMO_PILOT_WINDOW_EXPIRED');
  end if;
  return jsonb_build_object('owned', true, 'version', r.control_version, 'leaseExpiresAt', r.lease_expires_at);
end $$;

revoke all on function public.quantum_demo_worker_heartbeat(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.quantum_demo_worker_heartbeat(uuid, text, bigint) to service_role;

drop trigger if exists quantum_demo_pilot_control_window on public.quantum_demo_bot_control;
create trigger quantum_demo_pilot_control_window
before insert or update of mode, heartbeat_at on public.quantum_demo_bot_control
for each row execute function public.enforce_quantum_demo_pilot_window();

drop trigger if exists quantum_demo_pilot_order_window on public.quantum_demo_bot_orders;
create trigger quantum_demo_pilot_order_window
before insert or update of status on public.quantum_demo_bot_orders
for each row execute function public.enforce_quantum_demo_pilot_window();

comment on table public.quantum_demo_pilot_window is
  'Single-user, one-time 48-hour Deriv Demo pilot. First authorized Run starts the clock; settlement remains allowed after expiry.';

commit;
