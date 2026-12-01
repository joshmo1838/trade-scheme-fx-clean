-- Open the current 4.0 execution path to every signed-in customer with a
-- verified Deriv Demo account. Keep the pilot table for historical audit only.
-- The server API still enforces Demo account type, per-session limits, order
-- reservation, and the hard-disabled real-money boundary.
begin;

drop trigger if exists quantum_demo_pilot_control_window
  on public.quantum_demo_bot_control;
drop trigger if exists quantum_demo_pilot_order_window
  on public.quantum_demo_bot_orders;

create or replace function public.quantum_demo_worker_heartbeat(
  p_user_id uuid, p_worker_id text, p_version bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.quantum_demo_bot_control%rowtype;
begin
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{12,90}$' then
    return jsonb_build_object('owned', false);
  end if;

  select * into r
    from public.quantum_demo_bot_control
   where user_id = p_user_id
   for update;

  if not found or r.mode <> 'running' or r.control_version <> p_version or
     (r.worker_id is not null and r.worker_id <> p_worker_id
       and r.lease_expires_at > now()) then
    return jsonb_build_object('owned', false, 'code', 'STALE_OR_OWNED_LEASE');
  end if;

  update public.quantum_demo_bot_control
     set worker_id = p_worker_id,
         observed_state = 'running',
         heartbeat_at = now(),
         lease_expires_at = now() + interval '20 seconds',
         updated_at = now()
   where user_id = p_user_id
   returning * into r;

  return jsonb_build_object(
    'owned', true,
    'version', r.control_version,
    'leaseExpiresAt', r.lease_expires_at
  );
end $$;

revoke all on function public.quantum_demo_worker_heartbeat(uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function public.quantum_demo_worker_heartbeat(uuid, text, bigint)
  to service_role;

comment on table public.quantum_demo_pilot_window is
  'Legacy 48-hour pilot record. Current 4.0 customer Demo access is gated by signed-in identity, verified Deriv Demo account, and server-side risk controls.';

commit;