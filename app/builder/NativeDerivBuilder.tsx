"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {STRATEGIES} from "@/lib/quantum/strategies";

const editorOrigin="https://trade-scheme-fx-clean.vercel.app";
const trustedEditorOrigins=new Set([editorOrigin,"https://tradesche.com","https://www.tradesche.com"]);
const api='/api/deriv/demo/v4/bots/control';
const amountValid=(value:string)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(value)&&Number.isFinite(Number(value))&&Number(value)>0&&Number(value)<=1000;
type Progress={netVirtualProfit:number;wins:number;losses:number;pending:number;completed:number};
type RunState={ok?:boolean;controlsEnabled?:boolean;demoCurrency?:"USD"|"AUD"|null;run?:{desiredState:string;observedState:string;version:number;botId:string;workerConnected:boolean;lastError:string|null;restartCooldownSeconds:number;progress?:Progress|null}|null;code?:string};

export default function NativeDerivBuilder() {
 const frame=useRef<HTMLIFrameElement>(null);
 const [src,setSrc]=useState(`${editorOrigin}/?native_deriv=1&tsfx_fresh=1&tsfx_new_bot=1#bot_builder`);
 const [strategy,setStrategy]=useState<(typeof STRATEGIES)[number]|null>(null);
 const [status,setStatus]=useState<RunState|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('Checking the selected Deriv Demo account…');
 const [demoCurrency,setDemoCurrency]=useState<"USD"|"AUD"|null>(null);
 const [sessionStopLoss,setSessionStopLoss]=useState('');
 const [sessionTakeProfit,setSessionTakeProfit]=useState('');
 const [approved,setApproved]=useState(false);
 const running=status?.run?.desiredState==='running';
 const limitsReady=amountValid(sessionStopLoss)&&amountValid(sessionTakeProfit);

 const refresh=useCallback(async()=>{
  try {
   const response=await fetch(api,{credentials:'same-origin',cache:'no-store'});
   const data:RunState=await response.json();
   setStatus(data);
   const serverCurrency=data.demoCurrency==='USD'||data.demoCurrency==='AUD'?data.demoCurrency:null;
   if(serverCurrency)setDemoCurrency(serverCurrency);
   const currency=serverCurrency||demoCurrency;
   const active=data.run?.desiredState==='running';
   const sameRun=active&&data.run?.botId===strategy?.id&&data.run?.workerConnected;
   const parityWorkspace=strategy?.id==='regent-parity';
   const note=parityWorkspace
    ?'Deriv Digits Even/Odd blocks are available for building; Demo execution is not enabled for Digits.'
    :!response.ok?(data.code||'Demo unavailable')
    :!strategy?'New clean Deriv workspace. Add blocks from the menu to build your bot.'
    :!data.controlsEnabled?'Demo execution is not enabled on the server.'
    :!currency?'Select a verified Deriv Demo account to load its currency.'
    :currency!=='USD'?`This Blockly bot uses USD, but the selected Demo account is ${currency}. Select a USD Demo account.`
    :active?(sameRun?'Demo run active.':data.run?.botId===strategy.id?'Demo run requested; waiting for the worker to confirm it.':'Another bot is running; stop it first.')
    :!limitsReady?'Enter both session limits from $0.01 to $1,000.'
    :!approved?'Review the limits and confirm virtual Demo authorization to enable Run.'
    :data.run?.lastError||'Session limits are set. Add a supported Multiplier strategy before running.';
   setMessage(note);
   frame.current?.contentWindow?.postMessage({
    source:'TSFX_TRADE_SCHEME_PARENT',type:'RUN_STATE',currency,
    sessionStopLoss:amountValid(sessionStopLoss)?Number(sessionStopLoss):null,
    sessionTakeProfit:amountValid(sessionTakeProfit)?Number(sessionTakeProfit):null,
    canRun:response.ok&&!!strategy?.id&&strategy.id!=='regent-parity'&&currency==='USD'&&data.controlsEnabled===true&&!active&&!busy&&limitsReady&&approved&&Number(data.run?.restartCooldownSeconds||0)===0,
    running:!!sameRun,message:note,
   },'*');
  } catch {
   setStatus(null);
   setMessage('Could not verify the selected Demo account.');
  }
 },[strategy,busy,demoCurrency,sessionStopLoss,sessionTakeProfit,limitsReady,approved]);

 useEffect(()=>{
  const selectedId=new URL(window.location.href).searchParams.get('strategyId');
  const selected=STRATEGIES.find(item=>item.id===selectedId);
  if(selected){setStrategy(selected);setSrc(`${editorOrigin}/?native_deriv=1&senfx_strategy=${encodeURIComponent(selected.id)}&tsfx_fresh=1#bot_builder`);}
 },[]);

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
   if(data.type==='PLAN_ERROR'){
    const planMessages:Record<string,string>={
     BLOCKLY_CURRENCY_SYNC_REQUIRED:'Syncing Blockly currency with your verified Demo account. Wait a moment, then try again.',
     BLOCKLY_STAKE_REQUIRED:'Set a positive stake in the Deriv Multiplier blocks.',
     BLOCKLY_PER_TRADE_STOP_LOSS_REQUIRED:'Set a per contract stop loss in the Deriv Multiplier blocks.',
     BLOCKLY_PER_TRADE_TAKE_PROFIT_REQUIRED:'Set a per contract take profit in the Deriv Multiplier blocks.',
     BLOCKLY_SESSION_STOP_LOSS_REQUIRED:'Enter a session stop loss from $0.01 to $1,000.',
     SESSION_STOP_LOSS_BELOW_STAKE:'Set the session stop loss at least as high as the per contract stake.',
     BLOCKLY_SESSION_TAKE_PROFIT_REQUIRED:'Enter a session take profit from $0.01 to $1,000.',
    };
    setMessage(planMessages[String(data.code)]||String(data.code||'Invalid Blockly settings.'));
    return;
   }
   if(data.type!=='RUN'&&data.type!=='STOP')return;
   if(data.type==='RUN'&&(!strategy||data.plan?.strategyId!==strategy.id)){
    setMessage('Select a current supported strategy before starting Demo. A new custom Blockly bot needs server validation first.');
    return;
   }
   if(data.type==='RUN'&&(!demoCurrency||data.plan?.currency!==demoCurrency)){
    setMessage('Blockly currency does not match your verified Demo account yet. Wait for currency sync, then try again.');
    return;
   }
   if(data.type==='RUN'&&(!approved||!amountValid(sessionStopLoss)||!amountValid(sessionTakeProfit))){
    setMessage('Set both session risk limits and confirm virtual Demo authorization before running.');
    return;
   }
   void(async()=>{
    setBusy(true);
    const action=data.type==='RUN'?'start':'stop';
    setMessage(action==='start'?'Submitting Blockly Demo run…':'Submitting Blockly Demo stop…');
    try{
     const response=await fetch(api,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='start'?{
      action,botId:strategy?.id,stake:data.plan?.stake,sessionStopLoss:Number(sessionStopLoss),sessionTakeProfit:Number(sessionTakeProfit),
      tradePlan:{...data.plan,sessionStopLoss:Number(sessionStopLoss),sessionTakeProfit:Number(sessionTakeProfit)},
      expectedVersion:status?.run?.version??0,confirmVirtualDemoAutomation:approved,
     }:{action,expectedVersion:status?.run?.version??0})});
     const result=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
     const rejectionMessage=result.code==='DEMO_CURRENCY_MISMATCH'?'Blockly currency does not match your selected Deriv Demo account. Wait for currency sync, then try again.':result.code==='DEMO_BALANCE_BELOW_SESSION_LIMITS'?'Your Demo balance is below the stake or a session limit. Lower the values or reset your virtual Demo balance.':result.code==='VERIFIED_DEMO_BALANCE_UNAVAILABLE'?'Could not verify the Demo balance. Check the selected account and try again.':result.code==='VERIFIED_DEMO_ACCOUNT_REQUIRED'?'Select an active Deriv Demo account before running.':String(result.code||'Run rejected');
     setMessage(response.ok?(action==='start'?'Demo run request accepted; waiting for the worker.':'Stop request accepted.'):rejectionMessage);
     if(response.ok&&action==='start')setApproved(false);
     await refresh();
    }catch{setMessage('Could not confirm the Demo command; check run status before retrying.');}
    finally{setBusy(false);}
   })();
  };
  window.addEventListener('message',onMessage);
  return()=>window.removeEventListener('message',onMessage);
 },[status,refresh,strategy,demoCurrency,approved,sessionStopLoss,sessionTakeProfit]);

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
 const progress=status?.run?.progress;
 const fieldStyle={minHeight:42,boxSizing:'border-box' as const,padding:'8px 10px',borderRadius:8,fontSize:16};
 const riskStyle={display:'grid',gap:4,fontSize:12,color:'#dbeafe'};
 return <main style={{position:'fixed',inset:'44px 0 0',width:'100vw',height:'calc(100dvh - 44px)',overflow:'hidden',background:'#fff',display:'grid',gridTemplateRows:'48px auto minmax(0,1fr)'}}>
  <header style={{display:'flex',alignItems:'center',gap:'clamp(6px,2vw,16px)',padding:'0 10px',background:'#081525',color:'#eaf2ff',borderBottom:'1px solid #263b54',fontFamily:'system-ui,sans-serif',zIndex:20}}><a href="/dashboard" style={{color:'#8deaff',textDecoration:'none',fontSize:13,fontWeight:700,whiteSpace:'nowrap'}}>← Workspace</a><strong style={{minWidth:0,maxWidth:'calc(100vw - 210px)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',fontSize:13}}>{strategy?strategy.name+' · Deriv DBot':'New Deriv Bot · Official Blockly'}</strong><span role="status" aria-live="polite" style={{marginLeft:'auto',fontSize:12}}>{message}</span></header>
  <section aria-label="Virtual Demo risk controls" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,175px),1fr))',alignItems:'end',gap:10,padding:'10px 12px',background:'#101e31',color:'#eaf2ff',borderBottom:'1px solid #263b54',fontFamily:'system-ui,sans-serif'}}>
   <label style={riskStyle}>Session stop loss (USD)<input aria-label="Session stop loss (USD)" inputMode="decimal" value={sessionStopLoss} disabled={activeRun||busy} onChange={event=>setSessionStopLoss(event.target.value)} placeholder="Required · 0.01–1000" style={fieldStyle}/></label>
   <label style={riskStyle}>Session take profit (USD)<input aria-label="Session take profit (USD)" inputMode="decimal" value={sessionTakeProfit} disabled={activeRun||busy} onChange={event=>setSessionTakeProfit(event.target.value)} placeholder="Required · 0.01–1000" style={fieldStyle}/></label>
   <label style={{display:'flex',alignItems:'center',gap:8,minHeight:42,fontSize:12,lineHeight:1.35}}><input type="checkbox" checked={approved} disabled={activeRun||busy||!limitsReady} onChange={event=>setApproved(event.target.checked)} style={{width:22,height:22,accentColor:'#22d3ee'}}/><span>Authorize virtual Demo only</span></label>
   <div style={{fontSize:12,lineHeight:1.5,color:'#b7c8da'}}><strong style={{color:'#67e8f9'}}>SESSION</strong> · P/L ${Number(progress?.netVirtualProfit||0).toFixed(2)} · W/L {progress?.wins||0}/{progress?.losses||0} · Open {progress?.pending||0}<br/>Per contract SL/TP stay in Deriv Multiplier blocks.</div>
   <button type="button" disabled={!activeRun||busy} onClick={()=>void stopRun()} style={{minHeight:42,padding:'8px 12px',border:'1px solid #fb7185',borderRadius:8,background:activeRun?'#7f1d1d':'#334155',color:'#fff',fontWeight:700,fontSize:13,touchAction:'manipulation'}}>Emergency Stop</button>
  </section>
  <div style={{minHeight:0,position:'relative'}}><iframe ref={frame} title={strategy?strategy.name+' Deriv DBot workspace':'New Deriv bot workspace'} src={src} sandbox="allow-scripts allow-downloads allow-same-origin" referrerPolicy="no-referrer" style={{display:'block',width:'100%',height:'100%',minHeight:0,border:0,background:'#fff'}}/></div>
 </main>;
}
