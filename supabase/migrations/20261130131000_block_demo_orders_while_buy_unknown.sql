-- Keep one-unresolved-order protection strict when a Deriv purchase is uncertain.
-- A buy_unknown order blocks new Demo capacity until a matching Deriv record is verified.
create or replace function public.quantum_demo_pending_capacity(
 p_user_id uuid,
 p_account_id text,
 p_new_stake numeric,
 p_stop_loss numeric
) returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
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

 if v_other_account_count>0 or v_reserved_count>0 or v_buy_unknown_count>0 or
    exists(select 1 from public.deriv_demo_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) or
    exists(select 1 from public.senfx_demo_bot_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) then
   return jsonb_build_object('allowed',false,'code','UNRESOLVED_DEMO_ORDER');
 end if;

 -- Any uncertain purchase blocks new orders until Deriv confirms its contract and outcome.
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
end $function$;
