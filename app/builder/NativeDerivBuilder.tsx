"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {STRATEGIES} from "@/lib/quantum/strategies";

const editorOrigin="https://trade-scheme-fx-clean.vercel.app";
const cleanEditorUrl=`${editorOrigin}/?native_deriv=1&tsfx_video_workspace=1&tsfx_editor_revision=strategy-contracts-demo-1#bot_builder`;
const trustedEditorOrigins=new Set([editorOrigin,"https://tradesche.com","https://www.tradesche.com"]);
const api='/api/deriv/demo/v4/bots/control';
const amountValid=(value:string|number)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(String(value))&&Number.isFinite(Number(value))&&Number(value)>0&&Number(value)<=1000;
type DemoActivity={id:string;signalKind:string;marketSymbol:string;contractType:string;stake:number;status:string;createdAt:string;buyRequestedAt:string|null;openedAt:string|null;settledAt:string|null;contractId:string|null;buyTransactionId:string|null;profit:number|null};
type DemoProgress={tradesAttempted:number;pending:number;completed:number;wins:number;losses:number;netVirtualProfit:number};
type RunState={ok?:boolean;controlsEnabled?:boolean;demoCurrency?:"USD"|"AUD"|null;run?:{desiredState:string;observedState:string;version:number;botId:string;workerConnected:boolean;lastError:string|null;restartCooldownSeconds:number;updatedAt?:string;progress?:DemoProgress;activity?:DemoActivity[]}|null;code?:string};
const runStartStorageKey=(botId:string,version:number)=>`tsfx-demo-run-started:${botId}:${version}`;
const formatDuration=(ms:number)=>{const seconds=Math.max(0,Math.floor(ms/1000));if(seconds<60)return `00:${String(seconds).padStart(2,'0')}`;return `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;};
const formatSpan=(ms:number)=>{const seconds=Math.max(0,ms)/1000;return seconds<60?`${seconds.toFixed(1)}s`:`${Math.floor(seconds/60)}m ${String(Math.floor(seconds%60)).padStart(2,'0')}s`;};
const activityStatus=(status:string)=>{const labels:Record<string,string>={quoted:'Quote ready',reserved:'Order reserved',buy_unknown:'Confirming with Deriv',open:'Trade open',won:'Won',lost:'Lost',sold:'Closed'};return labels[status]||status;};

export default function NativeDerivBuilder({embedded=false,onBack}:{embedded?:boolean;onBack?:()=>void}={}) {
 const frame=useRef<HTMLIFrameElement>(null);
 const [src,setSrc]=useState(cleanEditorUrl.replace('#bot_builder','&tsfx_new_bot=1#bot_builder'));
 const [strategy,setStrategy]=useState<(typeof STRATEGIES)[number]|null>(null);
 const [status,setStatus]=useState<RunState|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('Checking the selected Deriv Demo account…');
 const [feedback,setFeedback]=useState<string|null>(null);
 const [demoCurrency,setDemoCurrency]=useState<"USD"|"AUD"|null>(null);
 const [clock,setClock]=useState(()=>Date.now());
 const [runStartedAt,setRunStartedAt]=useState<number|null>(null);
 const [activityOpen,setActivityOpen]=useState(false);

 useEffect(()=>{
  const strategyId=new URLSearchParams(window.location.search).get('senfx_strategy');
  const selected=STRATEGIES.find(item=>item.id===strategyId)||null;
  setStrategy(selected);
 },[]);

 useEffect(()=>{
  const base=cleanEditorUrl.replace('#bot_builder','&tsfx_new_bot=1#bot_builder');
  setSrc(strategy?base.replace('#bot_builder','&senfx_strategy='+encodeURIComponent(strategy.id)+'#bot_builder'):base);
 },[strategy]);
 const running=status?.run?.desiredState==='running';
 useEffect(()=>{const timer=window.setInterval(()=>setClock(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 useEffect(()=>{
  const run=status?.run;
  if(!run?.botId||run.botId!==strategy?.id)return;
  try{
   const key=runStartStorageKey(run.botId,run.version);
   let started=Number(window.localStorage.getItem(key));
   if(!started&&run.desiredState==='running'){
    started=Date.parse(run.updatedAt||'')||Date.now();
    window.localStorage.setItem(key,String(started));
   }
   setRunStartedAt(started>0?started:null);
  }catch{setRunStartedAt(run.desiredState==='running'?Date.now():null);}
 },[strategy?.id,status?.run?.botId,status?.run?.version,status?.run?.desiredState]);
 useEffect(()=>{if(!feedback)return;const timer=window.setTimeout(()=>setFeedback(null),10000);return()=>clearTimeout(timer);},[feedback]);

 const refresh=useCallback(async()=>{
  try {
   const response=await fetch(api,{credentials:'same-origin',cache:'no-store'});
   const data:RunState=await response.json();
   setStatus(data);
   const serverCurrency=data.demoCurrency==='USD'||data.demoCurrency==='AUD'?data.demoCurrency:null;
   if(serverCurrency)setDemoCurrency(serverCurrency);
   const currency=serverCurrency||demoCurrency;
   const active=data.run?.desiredState==='running';
   const sameBot=active&&data.run?.botId===strategy?.id;
   const sameRun=sameBot&&data.run?.workerConnected;
   const note=!response.ok?(data.code||'Demo unavailable')
    :!strategy?'Video-matched Deriv Blockly parameters loaded in USD. Add to or edit this workspace.'
    :!data.controlsEnabled?'Demo execution is not enabled on the server.'
    :!currency?'Select a verified Deriv Demo account to load its currency.'
    :currency!=='USD'?`This Blockly bot uses USD, but the selected Demo account is ${currency}. Select a USD Demo account.`
    :active?(sameBot?(sameRun?'Demo worker connected; scanning for a safe entry.':'Demo run accepted; connecting to the worker.'):'Another bot is running; stop it first.')
    :data.run?.lastError||'Use the Deriv trade blocks and the Session Risk block, then run in virtual Demo.';
   setMessage(note);
   frame.current?.contentWindow?.postMessage({
    source:'TSFX_TRADE_SCHEME_PARENT',type:'RUN_STATE',currency,
    canRun:response.ok&&!!strategy?.id&&currency==='USD'&&data.controlsEnabled===true&&!active&&!busy&&Number(data.run?.restartCooldownSeconds||0)===0,
    running:!!sameBot,workerConnected:!!sameRun,message:note,
   },'*');
  } catch {
   setStatus(null);
   setMessage('Could not verify the selected Demo account.');
  }
 },[strategy,busy,demoCurrency]);


 useEffect(()=>{
  let live=true;
  const loadCurrency=async()=>{
   try{const response=await fetch(`${api}?includeDemoCurrency=1`,{credentials:'same-origin',cache:'no-store'});const data=await response.json();if(live&&response.ok)setDemoCurrency(data.demoCurrency==='USD'||data.demoCurrency==='AUD'?data.demoCurrency:null);}
   catch{if(live)setDemoCurrency(null);}
  };
  void loadCurrency();const timer=setInterval(()=>void loadCurrency(),30000);
  return()=>{live=false;clearInterval(timer);};
 },[]);

 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),4000);return()=>clearInterval(timer);},[refresh]);

 useEffect(()=>{
  const onMessage=(event:MessageEvent)=>{
   if(!trustedEditorOrigins.has(event.origin)||event.source!==frame.current?.contentWindow||event.data?.source!=='TSFX_BLOCKLY')return;
   const data=event.data;
   const d=data;
   if(data.type==='PLAN_ERROR'){
    const planMessages:Record<string,string>={
     BLOCKLY_CURRENCY_SYNC_REQUIRED:'Syncing Blockly currency with your verified Demo account. Wait a moment, then try again.',
     BLOCKLY_STAKE_REQUIRED:'Set a positive stake in the Deriv Multiplier blocks.',
     BLOCKLY_PER_TRADE_STOP_LOSS_REQUIRED:'Set a per contract stop loss in the Deriv Multiplier blocks.',
     BLOCKLY_PER_TRADE_TAKE_PROFIT_REQUIRED:'Set a per contract take profit in the Deriv Multiplier blocks.',
     BLOCKLY_SESSION_STOP_LOSS_REQUIRED:'Set a session stop loss from $0.01 to $1,000 in the Blockly Session Risk block.',
     SESSION_STOP_LOSS_BELOW_STAKE:'Set the session stop loss at least as high as the per contract stake.',
     BLOCKLY_SESSION_TAKE_PROFIT_REQUIRED:'Set a session take profit from $0.01 to $1,000 in the Blockly Session Risk block.',
     BLOCKLY_DEMO_AUTHORIZATION_REQUIRED:'Check Virtual Demo only in the Blockly Session Risk block.',
     BLOCKLY_CONTRACT_DOES_NOT_MATCH_STRATEGY:'This trade type does not match the selected bot. Reload the bot to restore its matching Deriv blocks.',
    };
    const note=planMessages[String(data.code)]||String(data.code||'Invalid Blockly settings.');
    setMessage(note);if(embedded)setFeedback(note);
    return;
   }
   if(data.type!=='RUN'&&data.type!=='STOP')return;
   if(data.type==='RUN'&&(!strategy||data.plan?.strategyId!==strategy.id)){
    const note='Select a current supported strategy before starting Demo. A new custom Blockly bot needs server validation first.';
    setMessage(note);if(embedded)setFeedback(note);
    return;
   }
   if(data.type==='RUN'&&(!demoCurrency||data.plan?.currency!==demoCurrency)){
    const note='Blockly currency does not match your verified Demo account yet. Wait for currency sync, then try again.';
    setMessage(note);if(embedded)setFeedback(note);
    return;
   }
   if(data.type==='RUN'&&(!amountValid(data.plan?.stake)||!amountValid(data.plan?.sessionStopLoss)||Number(data.plan?.sessionStopLoss)<Number(data.plan?.stake)||!amountValid(data.plan?.sessionTakeProfit)||data.plan?.demoAuthorized!==true)){
    const note='Set both session limits and check Virtual Demo only in the Blockly Session Risk block.';
    setMessage(note);if(embedded)setFeedback(note);
    return;
   }
   void(async()=>{
    setBusy(true);
    const action=data.type==='RUN'?'start':'stop';
    const submitting=action==='start'?'Submitting Blockly Demo run…':'Submitting Blockly Demo stop…';
    setMessage(submitting);if(embedded)setFeedback(submitting);
    try{
     const response=await fetch(api,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='start'?{
      action,botId:strategy?.id,stake:data.plan?.stake,sessionStopLoss:Number(data.plan?.sessionStopLoss),sessionTakeProfit:Number(data.plan?.sessionTakeProfit),
      strategySettings:{marketCategory:data.plan?.marketCategory,marketSymbol:data.plan?.marketSymbol,currency:data.plan?.currency,tradeTypeCategory:data.plan?.tradeTypeCategory,tradeType:data.plan?.tradeType,contractType:data.plan?.contractType},
      expectedVersion:status?.run?.version??0,confirmVirtualDemoAutomation:data.plan?.demoAuthorized===true,
     }:{action,expectedVersion:status?.run?.version??0})});
     const result=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
     const rejectionMessage=result.code==='DEMO_CURRENCY_MISMATCH'?'Blockly currency does not match your selected Deriv Demo account. Wait for currency sync, then try again.':result.code==='DEMO_BALANCE_BELOW_SESSION_LIMITS'?'Your Demo balance is below the stake or a session limit. Lower the values or reset your virtual Demo balance.':result.code==='VERIFIED_DEMO_BALANCE_UNAVAILABLE'?'Could not verify the Demo balance. Check the selected account and try again.':result.code==='VERIFIED_DEMO_ACCOUNT_REQUIRED'?'Select an active Deriv Demo account before running.':String(result.code||'Run rejected');
     const outcome=response.ok?(action==='start'?'Demo run request accepted; waiting for the worker.':'Stop request accepted.'):rejectionMessage;
     if(action==='start'&&response.ok&&strategy?.id&&Number.isSafeInteger(Number(result.version))){
      const started=Date.now();
      try{window.localStorage.setItem(runStartStorageKey(strategy.id,Number(result.version)),String(started));}catch{}
      setRunStartedAt(started);setClock(started);
     }
     setMessage(outcome);if(embedded&&!response.ok)setFeedback(outcome);
     await refresh();
    }catch{const note='Could not confirm the Demo command; check run status before retrying.';setMessage(note);if(embedded)setFeedback(note);}
    finally{setBusy(false);}
   })();
  };
  window.addEventListener('message',onMessage);
  return()=>window.removeEventListener('message',onMessage);
 },[status,refresh,strategy,demoCurrency]);

 const stopRun=async()=>{
  if(!status?.ok||!running||busy)return;
  setBusy(true);setMessage('Sending emergency stop to the Demo control service…');
  try{
   const response=await fetch(api,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'stop',expectedVersion:status.run?.version??0})});
   const result=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
   setMessage(response.ok?'Stop requested. Any submitted or uncertain contract still needs reconciliation.':String(result.code||'Stop not confirmed.'));
   await refresh();
  }catch{setMessage('Could not confirm stop. Refresh status and reconcile any open contract before retrying.');}
  finally{setBusy(false);}
 };

 const activeRun=status?.run?.desiredState==='running';
 const selectedRun=status?.run&&status.run.botId===strategy?.id?status.run:null;
 const isSelectedRunActive=selectedRun?.desiredState==='running';
 const workerConnected=!!isSelectedRunActive&&!!selectedRun?.workerConnected;
 const tradeProgress=selectedRun?.progress;
 const transactions=selectedRun?.activity||[];
 const statusTitle=isSelectedRunActive?(workerConnected?'Demo worker connected · scanning safely':'Run accepted · connecting to worker'):selectedRun?'Demo run stopped':status?.run?.desiredState==='running'?'Another bot is running':'Demo bot stopped';
 const statusDetail=isSelectedRunActive?(workerConnected?'Collecting 300 fresh ticks and waiting for a safe entry signal. Unsafe setups are skipped.':'The server accepted the Demo run and is waiting for the worker lease.'):selectedRun?.lastError||'No Demo orders yet for this run.';
 const elapsedLabel=runStartedAt&&selectedRun?formatDuration(clock-runStartedAt):'00:00';
 const activitySummary=tradeProgress?`${tradeProgress.tradesAttempted} sent · ${tradeProgress.pending} pending · ${tradeProgress.completed} settled`:'No trades yet';
 const activityTiming=(item:DemoActivity)=>{
  const requested=item.buyRequestedAt?Date.parse(item.buyRequestedAt):0;
  const opened=item.openedAt?Date.parse(item.openedAt):0;
  const settled=item.settledAt?Date.parse(item.settledAt):0;
  if(requested>0&&opened>0)return `Entry ${formatSpan(opened-requested)}${settled>0?` · contract ${formatSpan(settled-opened)}`:''}`;
  if(requested>0)return `Awaiting Deriv ${formatSpan(clock-requested)}`;
  return item.status==='quoted'?'Quote only':'Waiting for a qualifying signal';
 };
 return <main style={{position:embedded?'relative':'fixed',inset:embedded?'auto':'44px 0 0',width:embedded?'100%':'100vw',height:embedded?'calc(100dvh - 210px)':'calc(100dvh - 44px)',minHeight:embedded?420:0,overflow:'hidden',background:'#fff',display:'grid',gridTemplateRows:embedded?'minmax(0,1fr)':'48px minmax(0,1fr)',border:embedded?'1px solid #263b54':undefined,borderRadius:embedded?12:0}}>
  {!embedded&&<header style={{display:'flex',alignItems:'center',gap:'clamp(6px,2vw,16px)',padding:'0 10px',background:'#081525',color:'#eaf2ff',borderBottom:'1px solid #263b54',fontFamily:'system-ui,sans-serif',zIndex:20}}>{onBack?<button type="button" onClick={onBack} style={{color:'#8deaff',textDecoration:'none',fontSize:13,fontWeight:700,whiteSpace:'nowrap',background:'transparent',border:0,padding:0,cursor:'pointer'}}>← Bots</button>:<a href="/dashboard" style={{color:'#8deaff',textDecoration:'none',fontSize:13,fontWeight:700,whiteSpace:'nowrap'}}>← Workspace</a>}<strong style={{minWidth:0,maxWidth:'calc(100vw - 210px)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',fontSize:13}}>{strategy?strategy.name+' · Deriv DBot':'Deriv DBot · Video Template'}</strong><span role="status" aria-live="polite" style={{marginLeft:'auto',fontSize:12}}>{message}</span><button type="button" disabled={!activeRun||busy} onClick={()=>void stopRun()} style={{minHeight:36,padding:'6px 10px',border:'1px solid #fb7185',borderRadius:8,background:activeRun?'#7f1d1d':'#334155',color:'#fff',fontWeight:700,fontSize:12,touchAction:'manipulation'}}>Emergency Stop</button></header>}
  <div style={{minHeight:0,position:'relative'}}><iframe ref={frame} title={strategy?strategy.name+' Deriv DBot workspace':'Deriv DBot video template workspace'} src={src} sandbox="allow-scripts allow-downloads allow-same-origin" referrerPolicy="no-referrer" style={{display:'block',width:'100%',height:'100%',minHeight:0,border:0,background:'#fff'}}/>
   {embedded&&strategy&&status?.ok&&<section aria-live="polite" style={{position:'absolute',zIndex:48,top:8,left:'50%',transform:'translateX(-50%)',width:'min(94%,680px)',padding:10,border:'1px solid #38bdf8',borderRadius:12,background:'rgba(8,21,37,.96)',color:'#eaf2ff',boxShadow:'0 8px 24px rgba(0,0,0,.22)',font:'600 12px/1.4 system-ui,sans-serif'}}>
    <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
     <span aria-hidden="true" style={{width:9,height:9,borderRadius:9,background:isSelectedRunActive?(workerConnected?'#34d399':'#fbbf24'):'#94a3b8'}}/>
     <strong>{statusTitle}</strong>
     {selectedRun&&<span>Run time {elapsedLabel}</span>}
     <span style={{marginLeft:'auto'}}>{activitySummary}</span>
     <button type="button" onClick={()=>setActivityOpen(value=>!value)} aria-expanded={activityOpen} style={{border:'1px solid #52708e',borderRadius:7,padding:'4px 8px',background:'#13283d',color:'#eaf2ff',font:'600 12px system-ui,sans-serif',cursor:'pointer'}}>Activity {transactions.length?(`(${transactions.length})`):''}</button>
    </div>
    {activityOpen&&<div style={{marginTop:8,paddingTop:8,borderTop:'1px solid #334155',maxHeight:170,overflowY:'auto'}}>
     {transactions.length===0?<div style={{fontWeight:500,color:'#cbd5e1'}}>{statusDetail}</div>:
      transactions.map(item=><div key={item.id} style={{padding:'6px 0',borderBottom:'1px solid #263b54'}}>
       <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}><strong>{activityStatus(item.status)}</strong><span>{item.signalKind||item.contractType} · {item.marketSymbol}</span><span>Stake USD {Number(item.stake||0).toFixed(2)}</span></div>
       <div style={{color:'#cbd5e1',fontWeight:500}}>{activityTiming(item)}{item.profit!==null?(` · P/L USD ${Number(item.profit).toFixed(2)}`):''}</div>
      </div>)}
    </div>}
   </section>}
   {embedded&&feedback&&<div role="status" aria-live="assertive" style={{position:'absolute',zIndex:50,top:80,left:'50%',transform:'translateX(-50%)',width:'max-content',maxWidth:'min(92%,620px)',padding:'10px 14px',border:'1px solid #38bdf8',borderRadius:10,background:'rgba(8,21,37,.96)',color:'#eaf2ff',boxShadow:'0 8px 24px rgba(0,0,0,.22)',font:'600 13px/1.4 system-ui,sans-serif',display:'flex',gap:12,alignItems:'center'}}><span>{feedback}</span><button type="button" aria-label="Dismiss message" onClick={()=>setFeedback(null)} style={{border:0,background:'transparent',color:'#bae6fd',fontSize:18,cursor:'pointer'}}>×</button></div>}
  </div>
 </main>;
}
