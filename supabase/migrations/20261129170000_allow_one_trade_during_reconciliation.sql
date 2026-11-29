-- Keep ambiguous Demo purchases reserved while allowing one additional
-- trade when the session loss limit covers all open and uncertain exposure.
begin;

create or replace function public.quantum_demo_pending_capacity(
 p_user_id uuid,p_account_id text,p_new_stake numeric,p_stop_loss numeric
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_open_count integer;
 v_other_account_count integer;
 v_reserved_count integer;
 v_buy_unknown_count integer;
 v_active_count integer;
 v_open_exposure numeric;
begin
 if p_user_id is null or p_account_id is null or p_new_stake is null or p_new_stake<=0 or p_stop_loss is null or p_stop_loss<=0 then
   return jsonb_build_object('allowed',false,'code','INVALID_RISK_EXPOSURE');
 end if;

 select
   count(*) filter (where status='open' and account_id=p_account_id),
   count(*) filter (where status in ('open','buy_unknown') and account_id is distinct from p_account_id),
   count(*) filter (where status='reserved'),
   count(*) filter (where status='buy_unknown' and account_id=p_account_id),
   count(*) filter (where status in ('open','buy_unknown') and account_id=p_account_id),
   coalesce(sum(stake) filter (where status in ('open','buy_unknown') and account_id=p_account_id),0)
 into v_open_count,v_other_account_count,v_reserved_count,v_buy_unknown_count,v_active_count,v_open_exposure
 from public.quantum_demo_bot_orders
 where user_id=p_user_id and status in ('reserved','buy_unknown','open');

 if v_other_account_count>0 or v_reserved_count>0 or v_buy_unknown_count>1 or
    exists(select 1 from public.deriv_demo_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) or
    exists(select 1 from public.senfx_demo_bot_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) then
   return jsonb_build_object('allowed',false,'code','UNRESOLVED_DEMO_ORDER');
 end if;

 -- Only one prior position may be outstanding. One further order can be reserved
 -- against it, including when the prior purchase is still being matched to Deriv.
 if v_active_count>1 then
   return jsonb_build_object('allowed',false,'code','PENDING_POSITION_LIMIT_REACHED');
 end if;

 -- Treat an uncertain purchase as full stake exposure until Deriv confirms the
 -- contract and its final settlement; never release risk by guessing the outcome.
 if v_open_exposure+p_new_stake>p_stop_loss then
   return jsonb_build_object('allowed',false,'code','OPEN_EXPOSURE_LIMIT');
 end if;

 return jsonb_build_object(
   'allowed',true,
   'openCount',v_open_count,
   'pendingCount',v_active_count,
   'openExposure',v_open_exposure
 );
end $$;

revoke all on function public.quantum_demo_pending_capacity(uuid,text,numeric,numeric) from public,anon,authenticated;
grant execute on function public.quantum_demo_pending_capacity(uuid,text,numeric,numeric) to service_role;

commit;
