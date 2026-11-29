import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createClient as createAdminClient, type SupabaseClient} from '@supabase/supabase-js';
import {isAuthorizedDemoPilot} from '@/lib/deriv/demo-account-allowlist.mjs';
import {getDerivDemoContext,safeDemoError} from '@/lib/deriv/demo-server';
import {STRATEGIES} from '@/lib/quantum/strategy-catalog.mjs';
import {normalizeBlocklyExecutionPlan} from '@/lib/quantum/blockly-execution-plan.mjs';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=25;
const noStore={'Cache-Control':'no-store, max-age=0'};
type BlocklyPlan={strategyId:string;marketCategory:'synthetic_index'|'cryptocurrency';marketSymbol:string;currency:'USD'|'AUD';contractFamily:'MULTIPLIER';multiplier:number;stake:number;perTradeStopLoss:number;perTradeTakeProfit:number;sessionStopLoss:number;sessionTakeProfit:number};
const flagsOn=()=>process.env.DERIV_DEMO_TRADING_ENABLED==='true'&&
 process.env.DERIV_DEMO_BROKER_BUY_ENABLED==='true'&&
 process.env.SENFX_QUANTUM_DEMO_CONTROL_ENABLED==='true'&&
 process.env.SENFX_QUANTUM_DEMO_BROKER_EXECUTION_ENABLED==='true';

async function serverContext():Promise<{userId:string|null;db:SupabaseClient|null;failureCode?:string}>{
 const auth=await createClient();
 const {data:{user},error}=await auth.auth.getUser();
 if(error||!user)return {userId:null,db:null,failureCode:'SIGNED_IN_REQUIRED'};
 if(!isAuthorizedDemoPilot(user.id,process.env.DERIV_DEMO_PILOT_USER_ID))return {userId:null,db:null,failureCode:'DEMO_PILOT_ACCOUNT_REQUIRED'};
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!url||!key)return {userId:null,db:null,failureCode:'DEMO_DATABASE_UNAVAILABLE'};
 const db=createAdminClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 return {userId:user.id,db};
}
function expectedBlocklyContract(botId:unknown){
 const strategy=STRATEGIES.find(item=>item.id===botId);
 if(!strategy)return null;
 if(strategy.model==='DIGIT_ANALYSIS')return {category:'digits',type:'matchesdiffers'};
 if(strategy.model==='ODD_EVEN')return {category:'digits',type:'evenodd'};
 if(strategy.model==='SEQUENTIAL_ANALYSIS')return {category:'digits',type:'matchesdiffers'};
 return {category:'callput',type:'callput'};
}
function denied(code:string,status=403){return NextResponse.json({ok:false,code,brokerOrderPlaced:false},{status,headers:noStore});}
function rejectControl(code:string,status=400){console.warn('[quantum-demo-control] command rejected',{code});return denied(code,status);}
function money(value:unknown){
 if(typeof value!=='number'&&typeof value!=='string')return null;
 if(typeof value==='string'&&(value.length>32||!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(value)))return null;
 const amount=Number(value);return Number.isFinite(amount)&&amount>0&&Number.isSafeInteger(Math.round(amount*100))?amount:null;
}

export async function GET(request:NextRequest){
 try{
  const {userId,db,failureCode}=await serverContext();if(!userId||!db){const code=failureCode||'SIGNED_IN_DEMO_PILOT_REQUIRED';return denied(code,code==='SIGNED_IN_REQUIRED'?401:403);}
  const {data,error}=await db.from('quantum_demo_bot_control').select('account_id,mode,observed_state,control_version,heartbeat_at,lease_expires_at,bot_id,stake,session_stop_loss,session_take_profit,market_category,market_symbol,contract_family,multiplier,per_trade_stop_loss,per_trade_take_profit,last_error,stopped_at,updated_at').eq('user_id',userId).maybeSingle();
  if(error)return denied('QUANTUM_DEMO_SCHEMA_NOT_RELEASED',503);
  const now=Date.now(),lease=new Date(data?.lease_expires_at||0).getTime(),heartbeat=new Date(data?.heartbeat_at||0).getTime();
  const workerConnected=!!data&&data.mode==='running'&&data.observed_state==='running'&&lease>now&&heartbeat>now-15000&&heartbeat<=now+5000;
  const version=data?.mode==='stopped'?Number(data.control_version)-1:Number(data?.control_version);
  const orders=data?.bot_id?await db.from('quantum_demo_bot_orders').select('id,signal_kind,market_symbol,contract_type,stake,status,profit,ask_price,payout,buy_price,sell_price,entry_spot,exit_spot,currency,duration,duration_unit,buy_requested_at,contract_id,buy_transaction_id,created_at,opened_at,settled_at').eq('user_id',userId).eq('control_version',version).eq('bot_id',data.bot_id).order('created_at',{ascending:false}).limit(200):null;
  if(orders?.error){console.error('[quantum-demo-control] order status query failed',{code:orders.error.code||'unknown',message:orders.error.message.slice(0,240)});return denied('QUANTUM_DEMO_ORDER_STATUS_UNAVAILABLE',503);}
  let demoCurrency:string|null=null;
  if(request.nextUrl.searchParams.get('includeDemoCurrency')==='1'){
   try{const verified=await getDerivDemoContext();if(verified.user.id===userId&&verified.account.account_type==='demo'&&['USD','AUD'].includes(verified.account.currency))demoCurrency=verified.account.currency;}catch{}
  }
  const rows=orders?.data||[];
  const completed=rows.filter(x=>['won','lost','sold'].includes(x.status));
  const progress={
   tradesAttempted:rows.filter(x=>x.buy_requested_at!==null).length,
   pending:rows.filter(x=>['reserved','buy_unknown','open'].includes(x.status)).length,
   completed:completed.length,wins:completed.filter(x=>x.status==='won').length,
   losses:completed.filter(x=>x.status==='lost').length,
   netVirtualProfit:completed.reduce((sum,x)=>sum+Number(x.profit||0),0),
   latestContractId:completed.find(x=>x.contract_id)?.contract_id||null,
  };
  const activity=rows.slice(0,100).map(x=>({
   id:String(x.id),signalKind:String(x.signal_kind||''),marketSymbol:String(x.market_symbol||''),
   contractType:String(x.contract_type||''),stake:Number(x.stake),status:String(x.status||''),
   currency:String(x.currency||'USD'),duration:Number(x.duration||0),durationUnit:String(x.duration_unit||''),
   createdAt:x.created_at,buyRequestedAt:x.buy_requested_at,openedAt:x.opened_at,
   settledAt:x.settled_at,contractId:x.contract_id,buyTransactionId:x.buy_transaction_id,
   askPrice:x.ask_price===null?null:Number(x.ask_price),payout:x.payout===null?null:Number(x.payout),
   buyPrice:x.buy_price===null?null:Number(x.buy_price),sellPrice:x.sell_price===null?null:Number(x.sell_price),
   entrySpot:x.entry_spot===null?null:Number(x.entry_spot),exitSpot:x.exit_spot===null?null:Number(x.exit_spot),
   executionMs:x.buy_requested_at&&x.opened_at?Math.max(0,new Date(x.opened_at).getTime()-new Date(x.buy_requested_at).getTime()):null,
   pendingMs:x.buy_requested_at&&!x.opened_at?Math.max(0,Date.now()-new Date(x.buy_requested_at).getTime()):null,
   settlementMs:x.opened_at&&x.settled_at?Math.max(0,new Date(x.settled_at).getTime()-new Date(x.opened_at).getTime()):null,
   profit:x.profit===null?null:Number(x.profit),
  }));
  return NextResponse.json({ok:true,mode:'virtual-deriv-demo-only',botCount:STRATEGIES.length,
   run:data?{desiredState:data.mode,observedState:workerConnected?'running':'stopped-or-disconnected',version:Number(data.control_version),accountId:data.account_id,botId:data.bot_id,stake:Number(data.stake),sessionStopLoss:Number(data.session_stop_loss),sessionTakeProfit:Number(data.session_take_profit),marketCategory:data.market_category,marketSymbol:data.market_symbol,contractFamily:data.contract_family,multiplier:Number(data.multiplier),perTradeStopLoss:Number(data.per_trade_stop_loss),perTradeTakeProfit:Number(data.per_trade_take_profit),workerConnected,progress,activity,lastError:data.last_error,restartCooldownSeconds:data.mode==='stopped'&&data.stopped_at?Math.max(0,Math.ceil((new Date(data.stopped_at).getTime()+30_000-now)/1000)):0,updatedAt:data.updated_at}:null,
   controlsEnabled:flagsOn(),realMoneySupported:false,demoCurrency,
   message:workerConnected?'Current 4.0 Demo worker lease is fresh; contract IDs and settlements are read from the server order ledger.':'No current 4.0 Demo worker lease is attached.'
  },{headers:noStore});
 }catch{return denied('QUANTUM_DEMO_STATUS_UNAVAILABLE',503);}
}

export async function POST(request:NextRequest){
 try{
  if(request.headers.get('origin')!==request.nextUrl.origin)return rejectControl('SAME_ORIGIN_REQUIRED');
  const raw=await request.text();if(raw.length>2048)return rejectControl('CONTROL_REQUEST_TOO_LARGE',400);
  let body:Record<string,unknown>;try{body=JSON.parse(raw);}catch{return rejectControl('INVALID_JSON',400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['start','stop'].includes(String(body.action)))return rejectControl('UNKNOWN_CONTROL_ACTION',400);
  console.info('[quantum-demo-control] command received',{action:String(body.action),hasBlocklySettings:body.strategySettings!==undefined,hasLegacyPlan:body.tradePlan!==undefined});
  const {userId,db,failureCode}=await serverContext();if(!userId||!db){const code=failureCode||'SIGNED_IN_DEMO_PILOT_REQUIRED';return rejectControl(code,code==='SIGNED_IN_REQUIRED'?401:403);}
  const {data:current,error:readError}=await db.from('quantum_demo_bot_control').select('account_id,control_version').eq('user_id',userId).maybeSingle();
  if(readError)return rejectControl('QUANTUM_DEMO_SCHEMA_NOT_RELEASED',503);
  if(body.action==='stop'){
   const {data,error}=await db.rpc('quantum_demo_control',{p_user_id:userId,p_account_id:current?.account_id||'',p_action:'stop',p_expected_version:null,p_bot_id:null,p_stake:null,p_stop_loss:null,p_take_profit:null});
   if(error||data?.ok!==true)return rejectControl('STOP_NOT_CONFIRMED',503);
   return NextResponse.json({ok:true,desiredState:'stopped',version:data.version,brokerOrderPlaced:false,warning:'Stop blocks new purchases. An already submitted or uncertain Deriv contract must still be reconciled.'},{headers:noStore});
  }
  if(!flagsOn())return rejectControl('QUANTUM_DEMO_EXECUTION_NOT_RELEASED',503);
  if(body.confirmVirtualDemoAutomation!==true||!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<0)return rejectControl('EXPLICIT_CURRENT_BOT_AND_DEMO_CONSENT_REQUIRED',400);
  let plan:BlocklyPlan|null=null;
  let strategySettings:{marketCategory:'synthetic_index'|'cryptocurrency';marketSymbol:string;currency:'USD';tradeTypeCategory:string;tradeType:string;contractType:string}|null=null;
  if(body.strategySettings!==undefined&&body.tradePlan!==undefined)return rejectControl('AMBIGUOUS_BLOCKLY_EXECUTION_PLAN',400);
  if(body.strategySettings!==undefined){
   const settings=body.strategySettings as Record<string,unknown>;
   const expected=expectedBlocklyContract(body.botId);
   if(!settings||typeof settings!=='object'||!expected||
      (settings.marketCategory!=='synthetic_index'&&settings.marketCategory!=='cryptocurrency')||
      typeof settings.marketSymbol!=='string'||!/^[A-Za-z0-9_]{2,30}$/.test(settings.marketSymbol)||
      settings.currency!=='USD'||settings.tradeTypeCategory!==expected.category||settings.tradeType!==expected.type||String(settings.contractType).toLowerCase()!=='both')
     return rejectControl('BLOCKLY_CONTRACT_DOES_NOT_MATCH_STRATEGY',400);
   strategySettings={marketCategory:settings.marketCategory,marketSymbol:settings.marketSymbol,currency:'USD',tradeTypeCategory:expected.category,tradeType:expected.type,contractType:'both'};
  }else if(body.tradePlan!==undefined){
   if(!body.tradePlan||typeof body.tradePlan!=='object')return rejectControl('BLOCKLY_PLAN_AND_DEMO_CONSENT_REQUIRED',400);
   const normalized:{ok:boolean;code?:string;plan?:BlocklyPlan}=normalizeBlocklyExecutionPlan(body.tradePlan);
   if(!normalized.ok||!normalized.plan)return rejectControl(normalized.code||'INVALID_BLOCKLY_PLAN',400);
   if(body.botId!==normalized.plan.strategyId)return rejectControl('BLOCKLY_STRATEGY_MISMATCH',400);
   plan=normalized.plan;
  }else if(typeof body.botId!=='string'||!STRATEGIES.some(x=>x.id===body.botId))return rejectControl('EXPLICIT_CURRENT_BOT_AND_DEMO_CONSENT_REQUIRED',400);
  const stake=money(body.stake),stopLoss=money(body.sessionStopLoss),takeProfit=money(body.sessionTakeProfit);
  if(stake===null||stopLoss===null||takeProfit===null||stake>stopLoss)return rejectControl('POSITIVE_STAKE_AND_SESSION_LIMITS_REQUIRED',400);
  const context=await getDerivDemoContext();
  const requiredCurrency=plan?.currency||strategySettings?.currency||'USD';
  if(context.user.id!==userId||context.account.account_type!=='demo')return rejectControl('VERIFIED_DEMO_ACCOUNT_REQUIRED',403);
  if(context.account.currency!==requiredCurrency)return rejectControl('DEMO_CURRENCY_MISMATCH',409);
  const verifiedBalance=Number(context.account.balance);
  if(!Number.isFinite(verifiedBalance))return rejectControl('VERIFIED_DEMO_BALANCE_UNAVAILABLE',503);
  if(verifiedBalance<stake||verifiedBalance<stopLoss||verifiedBalance<takeProfit)return rejectControl('DEMO_BALANCE_BELOW_SESSION_LIMITS',400);
  if(current&&Number(current.control_version)!==body.expectedVersion)return rejectControl('VERSION_OR_ACCOUNT_MISMATCH',409);
  let result;
  if(plan){
   if(stake!==plan.stake||stopLoss!==plan.sessionStopLoss||takeProfit!==plan.sessionTakeProfit)return rejectControl('BLOCKLY_RISK_SETTINGS_MISMATCH',400);
   result=await db.rpc('quantum_demo_start_blockly',{p_user_id:userId,p_account_id:context.account.account_id,p_expected_version:body.expectedVersion,p_plan:plan});
  }else if(strategySettings){
   result=await db.rpc('quantum_demo_start_strategy',{p_user_id:userId,p_account_id:context.account.account_id,p_expected_version:body.expectedVersion,p_bot_id:body.botId,p_market_category:strategySettings.marketCategory,p_market_symbol:strategySettings.marketSymbol,p_currency:strategySettings.currency,p_stake:stake,p_stop_loss:stopLoss,p_take_profit:takeProfit});
  }else result=await db.rpc('quantum_demo_control',{p_user_id:userId,p_account_id:context.account.account_id,p_action:'start',p_expected_version:body.expectedVersion,p_bot_id:body.botId,p_stake:stake,p_stop_loss:stopLoss,p_take_profit:takeProfit});
  const {data,error}=result;
  if(error||data?.ok!==true)return rejectControl(String(data?.code||'DEMO_RUN_REJECTED'),409);
  console.info('[quantum-demo-control] run accepted',{botId:data.botId,version:data.version});
  return NextResponse.json({ok:true,desiredState:'running',version:data.version,botId:data.botId,brokerOrderPlaced:false,workerConnected:false,realMoneyEnabled:false,message:'Run requested. Broker execution is not confirmed until the server worker lease, Deriv contract ID, and settlement are recorded.'},{headers:noStore});
 }catch(error){const safe=safeDemoError(error);console.warn('[quantum-demo-control] command rejected',{code:safe.code,status:safe.status});return NextResponse.json({ok:false,code:safe.code,error:safe.error,brokerOrderPlaced:false},{status:safe.status,headers:noStore});}
}
