create or replace function public.quantum_demo_start_strategy_recovery(
 p_user_id uuid,
 p_account_id text,
 p_expected_version bigint,
 p_bot_id text,
 p_market_category text,
 p_market_symbol text,
 p_currency text,
 p_stake numeric,
 p_stop_loss numeric,
 p_take_profit numeric,
 p_martingale_multiplier numeric
) returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
 c public.deriv_connections%rowtype;
 r public.quantum_demo_bot_control%rowtype;
begin
 if p_user_id is null or p_account_id is null or p_expected_version is null
    or p_bot_id is null or p_bot_id not in ('nexus-flow','volt-sprint','apex-signal','prism-range','straddle-shift','pulse-rhythm','vertex-digits','quantum-edge-ai','sterling-edge','meridian-pivot','regent-parity','atlas-range','windsor-continuity','marlow-flow','cadence-sequence','monarch-echo')
    or p_market_category is null or p_market_category not in ('synthetic_index','cryptocurrency')
    or p_market_symbol is null or p_market_symbol !~ '^[A-Za-z0-9_]{2,30}$'
    or p_currency is distinct from 'USD'
    or p_stake is null or p_stake<=0 or p_stake>1000 or scale(p_stake)>2
    or p_stop_loss is null or p_stop_loss<p_stake or p_stop_loss>100000 or scale(p_stop_loss)>2
    or p_take_profit is null or p_take_profit<=0 or p_take_profit>1000 or scale(p_take_profit)>2
    or p_martingale_multiplier is null or p_martingale_multiplier<1 or p_martingale_multiplier>10 or scale(p_martingale_multiplier)>2 then
   return jsonb_build_object('ok',false,'code','INVALID_STRATEGY_DEMO_SETTINGS');
 end if;
 select * into c from public.deriv_connections where user_id=p_user_id for update;
 if not found or c.status<>'connected' or c.active_account_type<>'demo'
    or c.active_account_id is distinct from p_account_id or c.expires_at<=now() then
   return jsonb_build_object('ok',false,'code','VERIFIED_DEMO_ACCOUNT_REQUIRED');
 end if;
 if exists(select 1 from public.deriv_demo_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open'))
    or exists(select 1 from public.senfx_demo_bot_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open'))
    or exists(select 1 from public.quantum_demo_bot_orders where user_id=p_user_id and status in ('reserved','buy_unknown','open')) then
   return jsonb_build_object('ok',false,'code','UNRESOLVED_DEMO_ORDER');
 end if;
 insert into public.quantum_demo_bot_control(
   user_id,account_id,bot_id,stake,session_stop_loss,session_take_profit,
   currency,market_category,market_symbol,contract_family,multiplier,
   per_trade_stop_loss,per_trade_take_profit,trade_plan
 ) values(
   p_user_id,p_account_id,p_bot_id,p_stake,p_stop_loss,p_take_profit,
   'USD',p_market_category,p_market_symbol,'OPTIONS',1,
   p_stop_loss,p_take_profit,'{}'::jsonb
 ) on conflict(user_id) do nothing;
 select * into r from public.quantum_demo_bot_control where user_id=p_user_id for update;
 if r.mode='running' then return jsonb_build_object('ok',false,'code','ALREADY_RUNNING'); end if;
 if r.control_version<>p_expected_version then
   return jsonb_build_object('ok',false,'code','VERSION_OR_ACCOUNT_MISMATCH');
 end if;
 update public.quantum_demo_bot_control set
   account_id=p_account_id,bot_id=p_bot_id,stake=p_stake,currency='USD',
   session_stop_loss=p_stop_loss,session_take_profit=p_take_profit,
   market_category=p_market_category,market_symbol=p_market_symbol,
   contract_family='OPTIONS',multiplier=1,
   per_trade_stop_loss=p_stop_loss,per_trade_take_profit=p_take_profit,
   trade_plan=jsonb_build_object(
     'contractFamily','OPTIONS',
     'martingaleMultiplier',p_martingale_multiplier,
     'recoveryMode',1,
     'recoveryDigits',2,
     'demoAuthorized',true,
     'strategyId',p_bot_id,
     'marketSymbol',p_market_symbol,
     'currency','USD'
   ),
   mode='running',observed_state='starting',
   worker_id=null,heartbeat_at=null,lease_expires_at=null,
   last_error=null,stopped_at=null,control_version=control_version+1,updated_at=now()
 where user_id=p_user_id returning * into r;
 return jsonb_build_object(
   'ok',true,'version',r.control_version,'botId',r.bot_id,
   'martingaleMultiplier',p_martingale_multiplier,
   'brokerOrderPlaced',false,'realMoneyEnabled',false
 );
exception when others then
 return jsonb_build_object('ok',false,'code','INVALID_STRATEGY_DEMO_SETTINGS');
end $$;

revoke all on function public.quantum_demo_start_strategy_recovery(uuid,text,bigint,text,text,text,text,numeric,numeric,numeric,numeric) from public,anon,authenticated;
grant execute on function public.quantum_demo_start_strategy_recovery(uuid,text,bigint,text,text,text,text,numeric,numeric,numeric,numeric) to service_role;
