import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createClient as createAdminClient, type SupabaseClient} from '@supabase/supabase-js';
import {getDerivDemoContext,openDerivDemoSession,safeDemoError} from '@/lib/deriv/demo-server';
import {STRATEGIES} from '@/lib/quantum/strategy-catalog.mjs';
import {normalizeBlocklyExecutionPlan} from '@/lib/quantum/blockly-execution-plan.mjs';
import {verifiedFinalContract} from '@/lib/quantum/demo-worker-safety.mjs';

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
  const {data,error}=await db.from('quantum_demo_bot_control').select('account_id,mode,observed_state,control_version,heartbeat_at,lease_expires_at,bot_id,stake,session_stop_loss,session_take_profit,market_category,market_symbol,contract_family,multiplier,per_trade_stop_loss,per_trade_take_profit,trade_plan,last_error,stopped_at,updated_at').eq('user_id',userId).maybeSingle();
  if(error)return denied('QUANTUM_DEMO_SCHEMA_NOT_RELEASED',503);
  const now=Date.now(),lease=new Date(data?.lease_expires_at||0).getTime(),heartbeat=new Date(data?.heartbeat_at||0).getTime();
  const workerConnected=!!data&&data.mode==='running'&&data.observed_state==='running'&&lease>now&&heartbeat>now-15000&&heartbeat<=now+5000;
  const version=data?.mode==='stopped'?Number(data.control_version)-1:Number(data?.control_version);
  const orders=data?.bot_id&&data.account_id?await db.from('quantum_demo_bot_orders').select('id,account_id,control_version,bot_id,signal_kind,market_symbol,contract_type,stake,status,profit,ask_price,payout,buy_price,sell_price,entry_spot,exit_spot,currency,duration,duration_unit,buy_requested_at,contract_id,buy_transaction_id,quote_expires_at,pending_reason,reconciliation_status,created_at,opened_at,settled_at').eq('user_id',userId).eq('account_id',data.account_id).or(`and(control_version.eq.${version},bot_id.eq.${data.bot_id}),status.in.(quoted,reserved,buy_unknown,open)`).order('created_at',{ascending:false}).limit(200):null;
  if(orders?.error){console.error('[quantum-demo-control] order status query failed',{code:orders.error.code||'unknown',message:orders.error.message.slice(0,240)});return denied('QUANTUM_DEMO_ORDER_STATUS_UNAVAILABLE',503);}
  const candidateEvents=data?.account_id?await db.from('quantum_demo_candidate_events')
   .select('id,signal_kind,signal_score,signal_sample_size,market_symbol,requested_contract,currency,stake,ask_price,payout,quote_spot,quote_date_start,quote_longcode,proposal_id,quote_received_at,quote_spot_time,break_even_probability,quote_aware_status,order_id,strategy_version,selector_sample_size,selector_win_rate,selector_wilson_lower,selector_wilson_upper,selector_net_profit,selector_max_drawdown,decision,trade_reason,skip_reason,settlement,net_profit,settled_at,created_at')
   .eq('user_id',userId).eq('account_id',data.account_id).eq('control_version',version)
   .order('created_at',{ascending:false}).limit(100):null;
  if(candidateEvents?.error){console.error('[quantum-demo-control] candidate journal query failed',{code:candidateEvents.error.code||'unknown',message:candidateEvents.error.message.slice(0,240)});return denied('QUANTUM_DEMO_CANDIDATE_JOURNAL_UNAVAILABLE',503);}
  let demoCurrency:string|null=null;
  let demoUsdBalance:number|null=null;
  const includeBalance=request.nextUrl.searchParams.get('includeDemoBalance')==='1';
  if(request.nextUrl.searchParams.get('includeDemoCurrency')==='1'||includeBalance){
   try{
    const verified=await getDerivDemoContext();
    if(verified.user.id===userId&&verified.account.account_type==='demo'){
     if(['USD','AUD'].includes(verified.account.currency))demoCurrency=verified.account.currency;
     const balance=Number(verified.account.balance);
     if(includeBalance&&demoCurrency==='USD'&&Number.isFinite(balance)&&balance>=0)demoUsdBalance=balance;
    }
   }catch{}
  }
  const rows=orders?.data||[];
  const completed=rows.filter(x=>['won','lost','sold'].includes(x.status));
  // Count early-sold contracts from their finalized profit as well as Deriv's
  // terminal won/lost statuses, so every settled outcome lands in W/L totals.
  const wins=completed.filter(x=>x.status==='won'||(x.status==='sold'&&Number(x.profit||0)>0)).length;
  const losses=completed.filter(x=>x.status==='lost'||(x.status==='sold'&&Number(x.profit||0)<0)).length;
  const progress={
   tradesAttempted:rows.filter(x=>x.buy_requested_at!==null).length,
   pending:rows.filter(x=>['quoted','reserved','buy_unknown','open'].includes(x.status)).length,
   pendingContracts:rows.filter(x=>x.status==='open').map(x=>({contractId:x.contract_id,marketSymbol:x.market_symbol,stake:Number(x.stake),currency:x.currency||'USD',openedAt:x.opened_at})),
   completed:completed.length,wins,losses,
   totalStake:rows.filter(x=>x.buy_requested_at!==null&&(x.opened_at!==null||['won','lost','sold'].includes(x.status))).reduce((sum,x)=>sum+Number(x.buy_price??x.stake??0),0),
   totalPayout:completed.reduce((sum,x)=>sum+Number(x.payout||0),0),
   netVirtualProfit:completed.reduce((sum,x)=>sum+Number(x.profit||0),0),
   latestContractId:completed.find(x=>x.contract_id)?.contract_id||null,
   candidateEvents:(candidateEvents?.data||[]).map((x:any)=>({
    id:String(x.id),signalKind:String(x.signal_kind||''),signalScore:x.signal_score===null?null:Number(x.signal_score),
    sampleSize:x.signal_sample_size===null?null:Number(x.signal_sample_size),marketSymbol:String(x.market_symbol||''),
    contract:x.requested_contract||{},currency:String(x.currency||'USD'),stake:x.stake===null?null:Number(x.stake),
    askPrice:x.ask_price===null?null:Number(x.ask_price),payout:x.payout===null?null:Number(x.payout),
    quoteSpot:x.quote_spot===null?null:Number(x.quote_spot),quoteDateStart:x.quote_date_start===null?null:Number(x.quote_date_start),quoteLongcode:x.quote_longcode,
    proposalId:x.proposal_id,quoteReceivedAt:x.quote_received_at,quoteSpotTime:x.quote_spot_time===null?null:Number(x.quote_spot_time),
    breakEvenProbability:x.break_even_probability===null?null:Number(x.break_even_probability),
    quoteAwareStatus:String(x.quote_aware_status||'NOT_YET_VALIDATED'),strategyVersion:x.strategy_version||null,selectorSampleSize:x.selector_sample_size===null?null:Number(x.selector_sample_size),selectorWinRate:x.selector_win_rate===null?null:Number(x.selector_win_rate),selectorWilsonLower:x.selector_wilson_lower===null?null:Number(x.selector_wilson_lower),selectorWilsonUpper:x.selector_wilson_upper===null?null:Number(x.selector_wilson_upper),selectorNetProfit:x.selector_net_profit===null?null:Number(x.selector_net_profit),selectorMaxDrawdown:x.selector_max_drawdown===null?null:Number(x.selector_max_drawdown),decision:String(x.decision||''),tradeReason:x.trade_reason,
    skipReason:x.skip_reason,settlement:x.settlement,netProfit:x.net_profit===null?null:Number(x.net_profit),
    settledAt:x.settled_at,createdAt:x.created_at
   })),
  };
  const orderActivity=rows.slice(0,100).map(x=>({
   id:String(x.id),signalKind:String(x.signal_kind||''),marketSymbol:String(x.market_symbol||''),
   contractType:String(x.contract_type||''),stake:Number(x.stake),status:String(x.status||''),
   currency:String(x.currency||'USD'),duration:Number(x.duration||0),durationUnit:String(x.duration_unit||''),
   createdAt:x.created_at,buyRequestedAt:x.buy_requested_at,openedAt:x.opened_at,quoteExpiresAt:x.quote_expires_at,pendingReason:x.pending_reason||(['quoted','reserved'].includes(x.status)?'Proposal reserved; purchase not yet confirmed.':x.status==='buy_unknown'?'Buy result unknown; reconciling with Deriv.':x.status==='open'?'Waiting for Deriv settlement.':null),pendingAgeMs:['quoted','reserved','buy_unknown','open'].includes(x.status)?Math.max(0,now-new Date(x.buy_requested_at||x.opened_at||x.created_at).getTime()):null,reconciliationStatus:x.reconciliation_status||(['buy_unknown'].includes(x.status)?'awaiting_deriv_contract_or_statement':x.status==='open'?'contract_open_confirmed':x.status==='quoted'?'proposal_unpurchased':null),
   settledAt:x.settled_at,contractId:x.contract_id,buyTransactionId:x.buy_transaction_id,
   askPrice:x.ask_price===null?null:Number(x.ask_price),payout:x.payout===null?null:Number(x.payout),
   buyPrice:x.buy_price===null?null:Number(x.buy_price),sellPrice:x.sell_price===null?null:Number(x.sell_price),
   entrySpot:x.entry_spot===null?null:Number(x.entry_spot),exitSpot:x.exit_spot===null?null:Number(x.exit_spot),
   executionMs:x.buy_requested_at&&x.opened_at?Math.max(0,new Date(x.opened_at).getTime()-new Date(x.buy_requested_at).getTime()):null,
   pendingMs:x.buy_requested_at&&!x.opened_at?Math.max(0,Date.now()-new Date(x.buy_requested_at).getTime()):null,
   settlementMs:x.opened_at&&x.settled_at?Math.max(0,new Date(x.settled_at).getTime()-new Date(x.opened_at).getTime()):null,
   profit:x.profit===null?null:Number(x.profit),
  }));
  const skippedActivity=(candidateEvents?.data||[]).filter((x:any)=>x.decision==='SKIPPED'&&!x.order_id).map((x:any)=>({
   id:'candidate:'+String(x.id),signalKind:String(x.signal_kind||''),marketSymbol:String(x.market_symbol||''),
   contractType:String(x.requested_contract?.contract_type||''),stake:Number(x.stake||0),status:'skipped',
   currency:String(x.currency||'USD'),duration:Number(x.requested_contract?.duration||0),durationUnit:String(x.requested_contract?.duration_unit||''),
   createdAt:x.created_at,pendingReason:String(x.skip_reason||'Candidate skipped before purchase.'),pendingAgeMs:null,
   reconciliationStatus:'no_purchase_sent',askPrice:x.ask_price===null?null:Number(x.ask_price),payout:x.payout===null?null:Number(x.payout),
   buyPrice:null,sellPrice:null,entrySpot:null,exitSpot:null,profit:null
  }));
  const activity=[...orderActivity,...skippedActivity].sort((a,b)=>new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime()).slice(0,100);
  return NextResponse.json({ok:true,mode:'virtual-deriv-demo-only',botCount:STRATEGIES.length,
   run:data?{desiredState:data.mode,observedState:workerConnected?'running':'stopped-or-disconnected',version:Number(data.control_version),accountId:data.account_id,botId:data.bot_id,stake:Number(data.stake),sessionStopLoss:Number(data.session_stop_loss),sessionTakeProfit:Number(data.session_take_profit),marketCategory:data.market_category,marketSymbol:data.market_symbol,contractFamily:data.contract_family,multiplier:Number(data.multiplier),martingaleMultiplier:Number(data.trade_plan?.martingaleMultiplier||1),perTradeStopLoss:Number(data.per_trade_stop_loss),perTradeTakeProfit:Number(data.per_trade_take_profit),workerConnected,progress,activity,lastError:data.last_error,restartCooldownSeconds:data.mode==='stopped'&&data.stopped_at?Math.max(0,Math.ceil((new Date(data.stopped_at).getTime()+30_000-now)/1000)):0,updatedAt:data.updated_at}:null,
   controlsEnabled:flagsOn(),realMoneySupported:false,demoCurrency,...(includeBalance?{demoUsdBalance}:{}),
   message:workerConnected?'Current 4.0 Demo worker lease is fresh; contract IDs and settlements are read from the server order ledger.':'No current 4.0 Demo worker lease is attached.'
  },{headers:noStore});
 }catch{return denied('QUANTUM_DEMO_STATUS_UNAVAILABLE',503);}
}

export async function POST(request:NextRequest){
 try{
  if(request.headers.get('origin')!==request.nextUrl.origin)return rejectControl('SAME_ORIGIN_REQUIRED');
  const raw=await request.text();if(raw.length>2048)return rejectControl('CONTROL_REQUEST_TOO_LARGE',400);
  let body:Record<string,unknown>;try{body=JSON.parse(raw);}catch{return rejectControl('INVALID_JSON',400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['start','stop','reconcile'].includes(String(body.action)))return rejectControl('UNKNOWN_CONTROL_ACTION',400);
  console.info('[quantum-demo-control] command received',{action:String(body.action),hasBlocklySettings:body.strategySettings!==undefined,hasLegacyPlan:body.tradePlan!==undefined});
  const {userId,db,failureCode}=await serverContext();if(!userId||!db){const code=failureCode||'SIGNED_IN_DEMO_PILOT_REQUIRED';return rejectControl(code,code==='SIGNED_IN_REQUIRED'?401:403);}
  const {data:current,error:readError}=await db.from('quantum_demo_bot_control').select('account_id,control_version').eq('user_id',userId).maybeSingle();
  if(readError)return rejectControl('QUANTUM_DEMO_SCHEMA_NOT_RELEASED',503);

  if(body.action==='reconcile'){
   const context=await getDerivDemoContext();
   if(context.user.id!==userId||context.account.account_type!=='demo')return rejectControl('VERIFIED_DEMO_ACCOUNT_REQUIRED',403);
   if(!current||current.account_id!==context.account.account_id)return rejectControl('DEMO_ACCOUNT_CHANGED',409);
   const {data:pendingOrders,error:ordersError}=await db.from('quantum_demo_bot_orders')
    .select('id,account_id,market_symbol,contract_type,contract_family,multiplier,barrier,stake,currency,buy_price,buy_transaction_id,contract_id,buy_requested_at,status')
    .eq('user_id',userId).eq('account_id',context.account.account_id).in('status',['buy_unknown','open'])
    .order('created_at',{ascending:true}).limit(2);
   if(ordersError)return rejectControl('DEMO_RECONCILIATION_LEDGER_UNAVAILABLE',503);
   if(!pendingOrders?.length)return NextResponse.json({ok:true,reconciled:0,pending:0,brokerOrderPlaced:false},{headers:noStore});
   const session=await openDerivDemoSession(context);
   let reconciled=0,pending=pendingOrders.length;
   try{
    for(const order of pendingOrders){
     let candidates:Array<{contract:any;contractId:string;buyTransactionId:string;buyPrice:number}>=[];
     if(order.status==='open'){
      if(!order.contract_id||!order.buy_transaction_id)continue;
      const reply=await session.request<any>('proposal_open_contract',{proposal_open_contract:1,contract_id:Number(order.contract_id)},10000);
      const contract=reply?.proposal_open_contract;
      candidates=[{contract,contractId:String(order.contract_id),buyTransactionId:String(order.buy_transaction_id),buyPrice:Number(order.buy_price)}];
     }else{
      if(!order.buy_requested_at)continue;
      const from=Math.max(0,Math.floor(new Date(order.buy_requested_at).getTime()/1000)-5);
      const statement=await session.request<any>('statement',{statement:1,action_type:'buy',date_from:from,date_to:Math.floor(Date.now()/1000),description:1,limit:999},12000);
      const matches=(statement?.statement?.transactions||[]).filter((item:any)=>
       item.action_type==='buy'&&Number.isSafeInteger(item.contract_id)&&Number.isSafeInteger(item.transaction_id)&&
       Math.abs(Math.abs(Number(item.amount))-Number(order.stake))<0.011&&Number(item.transaction_time)>=from&&
       typeof item.shortcode==='string'&&item.shortcode.startsWith(`${order.contract_type}_${order.market_symbol}_`)).slice(0,5);
      for(const item of matches){
       const reply=await session.request<any>('proposal_open_contract',{proposal_open_contract:1,contract_id:item.contract_id},10000);
       const contract=reply?.proposal_open_contract,buyPrice=Number(contract?.buy_price);
       if(String(contract?.contract_id)!==String(item.contract_id)||(/^[0-9]+$/.test(String(order.account_id))&&String(contract?.account_id)!==String(order.account_id))||
        contract?.underlying_symbol!==order.market_symbol||contract?.contract_type!==order.contract_type||
        contract?.currency!==(order.currency||'USD')||String(contract?.transaction_ids?.buy)!==String(item.transaction_id)||
        !Number.isFinite(buyPrice)||buyPrice<=0||buyPrice>Number(order.stake)||
        Math.abs(Math.abs(Number(item.amount))-buyPrice)>0.011||
        (order.barrier!==null&&String(contract?.barrier??'')!==String(order.barrier))||
        (order.multiplier!==null&&Number(contract?.multiplier)!==Number(order.multiplier)))continue;
       candidates.push({contract,contractId:String(item.contract_id),buyTransactionId:String(item.transaction_id),buyPrice});
      }
     }
     if(candidates.length!==1)continue;
     const purchase=candidates[0],contract=purchase.contract;
     const identityMatches=String(contract?.contract_id)===purchase.contractId&&
      (!/^[0-9]+$/.test(String(order.account_id))||String(contract?.account_id)===String(order.account_id))&&contract?.underlying_symbol===order.market_symbol&&
      contract?.contract_type===order.contract_type&&contract?.currency===(order.currency||'USD')&&
      String(contract?.transaction_ids?.buy)===purchase.buyTransactionId&&
      Number.isFinite(purchase.buyPrice)&&purchase.buyPrice>0&&purchase.buyPrice<=Number(order.stake);
     if(!identityMatches)continue;
     const expected={contractId:purchase.contractId,market:order.market_symbol,contractType:order.contract_type,
      stake:Number(order.stake),currency:order.currency||'USD',accountId:order.account_id,buyTransactionId:purchase.buyTransactionId,
      ...(order.barrier!==null?{barrier:order.barrier}:{}),...(order.multiplier!==null?{multiplier:Number(order.multiplier)}:{})};
     let final=verifiedFinalContract(contract,expected);
     if(final){
      const {data:settlement,error:settlementError}=await db.rpc('quantum_demo_settle',{
       p_user_id:userId,p_order_id:order.id,p_contract_id:final.contractId,p_tx_id:purchase.buyTransactionId,
       p_status:final.finalStatus,p_buy:final.buyPrice,p_sell:final.sellPrice
      });
      if(settlementError)throw Error('Verified Demo settlement could not be recorded.');
      if(settlement?.settled===true){
       const spots:any={updated_at:new Date().toISOString()};
       if(final.entrySpot!==null)spots.entry_spot=final.entrySpot;
       if(final.exitSpot!==null)spots.exit_spot=final.exitSpot;
       await db.from('quantum_demo_bot_orders').update(spots).eq('id',order.id).in('status',['won','lost','sold']);
       await db.from('quantum_demo_candidate_events').update({decision:'TRADED',trade_reason:'Broker contract purchase was confirmed and reconciled.',skip_reason:null,settlement:final.finalStatus,net_profit:final.profit,settled_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('order_id',order.id).eq('user_id',userId);
       reconciled++;pending--;continue;
      }
      const {data:latest}=await db.from('quantum_demo_bot_orders').select('status').eq('id',order.id).maybeSingle();
      if(latest&&['won','lost','sold'].includes(latest.status)){reconciled++;pending--;}
      continue;
     }
     if(order.status==='buy_unknown'){
      const {data:opened,error:openError}=await db.from('quantum_demo_bot_orders').update({
       status:'open',contract_id:purchase.contractId,buy_transaction_id:purchase.buyTransactionId,
       buy_price:purchase.buyPrice,opened_at:new Date().toISOString(),updated_at:new Date().toISOString()
      }).eq('id',order.id).eq('status','buy_unknown').select('id').maybeSingle();
      if(openError)throw Error('Verified Demo purchase could not be recorded.');
      if(opened?.id)reconciled++;
     }
    }
   }finally{session.close();}
   return NextResponse.json({ok:true,reconciled,pending,brokerOrderPlaced:false,message:pending?'Confirmed open contracts remain pending. The worker may place one additional Demo trade within the session loss cap; uncertain purchases still block new buys.':'Verified Demo contracts were reconciled.'},{headers:noStore});
  }
  if(body.action==='stop'){
   const {data,error}=await db.rpc('quantum_demo_control',{p_user_id:userId,p_account_id:current?.account_id||'',p_action:'stop',p_expected_version:null,p_bot_id:null,p_stake:null,p_stop_loss:null,p_take_profit:null});
   if(error||data?.ok!==true)return rejectControl('STOP_NOT_CONFIRMED',503);
   return NextResponse.json({ok:true,desiredState:'stopped',version:data.version,brokerOrderPlaced:false,warning:'Stop blocks new purchases. An already submitted or uncertain Deriv contract must still be reconciled.'},{headers:noStore});
  }
  if(!flagsOn())return rejectControl('QUANTUM_DEMO_EXECUTION_NOT_RELEASED',503);
  if(body.confirmVirtualDemoAutomation!==true||!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<0)return rejectControl('EXPLICIT_CURRENT_BOT_AND_DEMO_CONSENT_REQUIRED',400);
  let plan:BlocklyPlan|null=null;
  let strategySettings:{marketCategory:'synthetic_index'|'cryptocurrency';marketSymbol:string;currency:'USD';tradeTypeCategory:string;tradeType:string;contractType:string;martingaleMultiplier?:number}|null=null;
  if(body.strategySettings!==undefined&&body.tradePlan!==undefined)return rejectControl('AMBIGUOUS_BLOCKLY_EXECUTION_PLAN',400);
  if(body.strategySettings!==undefined){
   const settings=body.strategySettings as Record<string,unknown>;
   const expected=expectedBlocklyContract(body.botId);
   if(!settings||typeof settings!=='object'||!expected||
      (settings.marketCategory!=='synthetic_index'&&settings.marketCategory!=='cryptocurrency')||
      typeof settings.marketSymbol!=='string'||!/^[A-Za-z0-9_]{2,30}$/.test(settings.marketSymbol)||
      settings.currency!=='USD'||settings.tradeTypeCategory!==expected.category||settings.tradeType!==expected.type||String(settings.contractType).toLowerCase()!=='both')
     return rejectControl('BLOCKLY_CONTRACT_DOES_NOT_MATCH_STRATEGY',400);
   const recovery= settings.martingaleMultiplier===undefined?undefined:Number(settings.martingaleMultiplier);
   if(recovery!==undefined&&(!Number.isFinite(recovery)||recovery<1||recovery>10||Math.round(recovery*100)!==recovery*100))return rejectControl('INVALID_MARTINGALE_MULTIPLIER',400);
   strategySettings={marketCategory:settings.marketCategory,marketSymbol:settings.marketSymbol,currency:'USD',tradeTypeCategory:expected.category,tradeType:expected.type,contractType:'both',...(recovery!==undefined?{martingaleMultiplier:recovery}:{})};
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
   result=strategySettings.martingaleMultiplier!==undefined
    ?await db.rpc('quantum_demo_start_strategy_recovery',{p_user_id:userId,p_account_id:context.account.account_id,p_expected_version:body.expectedVersion,p_bot_id:body.botId,p_market_category:strategySettings.marketCategory,p_market_symbol:strategySettings.marketSymbol,p_currency:strategySettings.currency,p_stake:stake,p_stop_loss:stopLoss,p_take_profit:takeProfit,p_martingale_multiplier:strategySettings.martingaleMultiplier})
    :await db.rpc('quantum_demo_start_strategy',{p_user_id:userId,p_account_id:context.account.account_id,p_expected_version:body.expectedVersion,p_bot_id:body.botId,p_market_category:strategySettings.marketCategory,p_market_symbol:strategySettings.marketSymbol,p_currency:strategySettings.currency,p_stake:stake,p_stop_loss:stopLoss,p_take_profit:takeProfit});
  }else result=await db.rpc('quantum_demo_control',{p_user_id:userId,p_account_id:context.account.account_id,p_action:'start',p_expected_version:body.expectedVersion,p_bot_id:body.botId,p_stake:stake,p_stop_loss:stopLoss,p_take_profit:takeProfit});
  const {data,error}=result;
  if(error||data?.ok!==true)return rejectControl(String(data?.code||'DEMO_RUN_REJECTED'),409);
  console.info('[quantum-demo-control] run accepted',{botId:data.botId,version:data.version});
  return NextResponse.json({ok:true,desiredState:'running',version:data.version,botId:data.botId,brokerOrderPlaced:false,workerConnected:false,realMoneyEnabled:false,message:'Run requested. Broker execution is not confirmed until the server worker lease, Deriv contract ID, and settlement are recorded.'},{headers:noStore});
 }catch(error){const safe=safeDemoError(error);console.warn('[quantum-demo-control] command rejected',{code:safe.code,status:safe.status});return NextResponse.json({ok:false,code:safe.code,error:safe.error,brokerOrderPlaced:false},{status:safe.status,headers:noStore});}
}
