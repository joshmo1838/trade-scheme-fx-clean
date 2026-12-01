-- Apply a Demo-only, two-times martingale capped at four doublings and bounded by session stop-loss.
CREATE OR REPLACE FUNCTION public.quantum_demo_reserve(p_user_id uuid, p_order_id uuid, p_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c public.deriv_connections%rowtype;
  r public.quantum_demo_bot_control%rowtype;
  o public.quantum_demo_bot_orders%rowtype;
  pnl numeric;
  v_capacity jsonb;
  v_open_exposure numeric;
  v_multiplier numeric;
  v_expected_stake numeric;
  v_loss_streak integer := 0;
  v_last_loss_stake numeric;
  v_recent record;
begin
  select * into c from public.deriv_connections where user_id=p_user_id for update;
  select * into r from public.quantum_demo_bot_control where user_id=p_user_id for update;
  select * into o from public.quantum_demo_bot_orders where id=p_order_id and user_id=p_user_id for update;

  if c.user_id is null or r.user_id is null or o.id is null or
     c.status<>'connected' or c.active_account_type<>'demo' or c.active_account_id<>r.account_id or
     r.mode<>'running' or r.observed_state<>'running' or r.control_version<>p_version or
     r.lease_expires_at<=now() or o.account_id<>r.account_id or o.bot_id<>r.bot_id or
     o.control_version<>r.control_version or o.status<>'quoted' or o.quote_expires_at<=now() or
     o.ask_price>o.stake then
    return jsonb_build_object('allowed',false,'code','RUN_OR_QUOTE_MISMATCH');
  end if;

  v_expected_stake := r.stake;
  if r.trade_plan->>'contractFamily'='OPTIONS' then
    begin
      v_multiplier := nullif(r.trade_plan->>'martingaleMultiplier','')::numeric;
    exception when others then
      return jsonb_build_object('allowed',false,'code','MARTINGALE_MULTIPLIER_INVALID');
    end;

    if v_multiplier is not null and (v_multiplier < 1 or v_multiplier > 2) then
      return jsonb_build_object('allowed',false,'code','MARTINGALE_MULTIPLIER_INVALID');
    end if;

    if coalesce(v_multiplier,1) > 1 then
      for v_recent in
        select profit,stake
        from public.quantum_demo_bot_orders
        where user_id=p_user_id and control_version=p_version
          and status in ('won','lost','sold') and settled_at is not null
        order by settled_at desc,created_at desc
        limit 1000
      loop
        if v_recent.profit<0 then
          v_loss_streak := v_loss_streak+1;
          v_last_loss_stake := v_recent.stake;
        else
          exit;
        end if;
      end loop;

      if v_loss_streak>4 then
        return jsonb_build_object('allowed',false,'code','MARTINGALE_STEPS_EXHAUSTED','lossStreak',v_loss_streak,'maxSteps',4);
      end if;
      if v_loss_streak>0 then
        v_expected_stake := round(v_last_loss_stake*v_multiplier,2);
      end if;
    end if;
  end if;

  if o.stake<>v_expected_stake then
    return jsonb_build_object('allowed',false,'code','STAKE_RISK_MISMATCH','expectedStake',v_expected_stake);
  end if;

  v_capacity:=public.quantum_demo_pending_capacity(p_user_id,r.account_id,o.stake,r.session_stop_loss);
  if v_capacity->>'allowed'<>'true' then
    return jsonb_build_object('allowed',false,'code',v_capacity->>'code');
  end if;
  v_open_exposure:=coalesce((v_capacity->>'openExposure')::numeric,0);

  select coalesce(sum(profit),0) into pnl
  from public.quantum_demo_bot_orders
  where user_id=p_user_id and control_version=p_version and status in ('won','lost','sold');

  if pnl>=r.session_take_profit or pnl-v_open_exposure-o.stake<=-r.session_stop_loss then
    update public.quantum_demo_bot_control
    set mode='stopped',observed_state='stopped',worker_id=null,lease_expires_at=null,
        stopped_at=now(),last_error='Session risk limit reached',
        control_version=control_version+1,updated_at=now()
    where user_id=p_user_id;
    return jsonb_build_object('allowed',false,'code','SESSION_LIMIT_REACHED');
  end if;

  update public.quantum_demo_bot_orders set status='reserved',updated_at=now() where id=o.id;
  return jsonb_build_object('allowed',true,'orderId',o.id,'sessionProfit',pnl,'expectedStake',v_expected_stake,'martingaleStep',v_loss_streak);
end
$function$;
