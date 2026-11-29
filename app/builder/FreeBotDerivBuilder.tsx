"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {STRATEGIES} from "@/lib/quantum/strategies";
import FreeBotWorkspaceTopbar from "./FreeBotWorkspaceTopbar";

const editorOrigin="https://trade-scheme-fx-clean.vercel.app";
const trustedEditorOrigins=new Set([editorOrigin,"https://tradesche.com","https://www.tradesche.com"]);
const api='/api/deriv/demo/v4/free-bots/control';
const amountValid=(value:string|number)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(String(value))&&Number.isFinite(Number(value))&&Number(value)>0&&Number(value)<=1000;
type RunState={ok?:boolean;controlsEnabled?:boolean;demoCurrency?:"USD"|"AUD"|null;run?:{desiredState:string;observedState:string;version:number;botId:string;workerConnected:boolean;lastError:string|null;restartCooldownSeconds:number}|null;code?:string};

export default function NativeDerivBuilder({connectionStatus="Not connected"}:{connectionStatus?:string}) {
 const frame=useRef<HTMLIFrameElement>(null);
 const [src,setSrc]=useState(`/?native_deriv_free=1&senfx_scope=free&tsfx_fresh=1&tsfx_new_bot=1#bot_builder`);
 const [strategy,setStrategy]=useState<(typeof STRATEGIES)[number]|null>(null);
 const [status,setStatus]=useState<RunState|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('Checking the selected Deriv Demo account…');
 const [demoCurrency,setDemoCurrency]=useState<"USD"|"AUD"|null>(null);

 useEffect(()=>{
  const params=new URLSearchParams(window.location.search);
  const strategyId=params.get('senfx_strategy');
  const selected=STRATEGIES.find(item=>item.id===strategyId)||null;
  setStrategy(selected);
  if(selected)setSrc(`/?native_deriv_free=1&senfx_scope=free&senfx_strategy=${encodeURIComponent(selected.id)}&tsfx_fresh=1&tsfx_new_bot=1#bot_builder`);
 },[]);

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
   const note=!response.ok?(data.code||'Demo unavailable')
    :!strategy?'New clean Deriv workspace. Add blocks from the menu to build your bot.'
    :!data.controlsEnabled?'Demo execution is not enabled on the server.'
    :!currency?'Select a verified Deriv Demo account to load its currency.'
    :currency!=='USD'?`This Blockly bot uses USD, but the selected Demo account is ${currency}. Select a USD Demo account.`
    :active?(sameRun?'Demo run active.':data.run?.botId===strategy.id?'Demo run requested; waiting for the worker to confirm it.':'Another bot is running; stop it first.')
    :data.run?.lastError||'Use the Deriv trade blocks and the Session Risk block, then run in virtual Demo.';
   setMessage(note);
   frame.current?.contentWindow?.postMessage({
    source:'TSFX_TRADE_SCHEME_PARENT',type:'RUN_STATE',currency,
    canRun:response.ok&&!!strategy?.id&&currency==='USD'&&data.controlsEnabled===true&&!active&&!busy&&Number(data.run?.restartCooldownSeconds||0)===0,
    running:!!sameRun,message:note,
   },'*');
  } catch {
   setStatus(null);
   setMessage('Could not verify the selected Demo account.');
  }
 },[strategy,busy,demoCurrency]);

 useEffect(()=>{
  document.body.dataset.freeBlocklyShell="true";
  return()=>{delete document.body.dataset.freeBlocklyShell;};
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
   if((event.origin!==window.location.origin&&!trustedEditorOrigins.has(event.origin))||event.source!==frame.current?.contentWindow||event.data?.source!=='TSFX_BLOCKLY')return;
   const data=event.data;
   if(data.type==='PLAN_ERROR'){
    const planMessages:Record<string,string>={
     BLOCKLY_CURRENCY_SYNC_REQUIRED:'Syncing Blockly currency with your verified Demo account. Wait a moment, then try again.',
     BLOCKLY_STAKE_REQUIRED:'Set the base stake in the Blockly risk block.',
     BLOCKLY_MARTINGALE_REQUIRED:'Set the loss recovery multiplier in the Blockly risk block.',
     BLOCKLY_SESSION_STOP_LOSS_REQUIRED:'Set the session stop loss in the Blockly risk block.',
     SESSION_STOP_LOSS_BELOW_STAKE:'Set the session stop loss at least as high as the base stake.',
     BLOCKLY_SESSION_TAKE_PROFIT_REQUIRED:'Set the take profit in the Blockly risk block.',
     BLOCKLY_DEMO_AUTHORIZATION_REQUIRED:'Check Virtual Demo only in the Blockly risk block.',
     DEMO_RUN_NOT_READY:'Wait until the selected USD Demo account is ready and no other bot is running.',
    };
    setMessage(planMessages[String(data.code)]||String(data.code||'Invalid Blockly settings.'));
    return;
   }
   if(data.type!=='RUN'&&data.type!=='STOP')return;
   if(data.type==='RUN'&&(!strategy||data.plan?.strategyId!==strategy.id)){
    setMessage('Select a current free bot before starting its Blockly Demo plan.');
    return;
   }
   if(data.type==='RUN'&&(!demoCurrency||data.plan?.currency!==demoCurrency)){
    setMessage('Blockly currency does not match your verified Demo account yet. Wait for currency sync, then try again.');
    return;
   }
   if(data.type==='RUN'&&(!amountValid(data.plan?.sessionStopLoss)||!amountValid(data.plan?.sessionTakeProfit)||data.plan?.demoAuthorized!==true)){
    setMessage('Set stake and both session limits, and check Virtual Demo only in the Blockly risk block.');
    return;
   }
   void(async()=>{
    setBusy(true);
    const action=data.type==='RUN'?'start':'stop';
    setMessage(action==='start'?'Submitting Blockly Demo run…':'Submitting Blockly Demo stop…');
    try{
     const response=await fetch(api,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='start'?{
      action,botId:strategy?.id,stake:data.plan?.stake,sessionStopLoss:Number(data.plan?.sessionStopLoss),sessionTakeProfit:Number(data.plan?.sessionTakeProfit),
      tradePlan:data.plan,
      expectedVersion:status?.run?.version??0,confirmVirtualDemoAutomation:data.plan?.demoAuthorized===true,
     }:{action,expectedVersion:status?.run?.version??0})});
     const result=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
     const rejectionMessage=result.code==='DEMO_CURRENCY_MISMATCH'?'Blockly currency does not match your selected Deriv Demo account. Wait for currency sync, then try again.':result.code==='DEMO_BALANCE_BELOW_SESSION_LIMITS'?'Your Demo balance is below the stake or a session limit. Lower the values or reset your virtual Demo balance.':result.code==='VERIFIED_DEMO_BALANCE_UNAVAILABLE'?'Could not verify the Demo balance. Check the selected account and try again.':result.code==='VERIFIED_DEMO_ACCOUNT_REQUIRED'?'Select an active Deriv Demo account before running.':String(result.code||'Run rejected');
     setMessage(response.ok?(action==='start'?'Demo run request accepted; waiting for the worker.':'Stop request accepted.'):rejectionMessage);
     await refresh();
    }catch{setMessage('Could not confirm the Demo command; check run status before retrying.');}
    finally{setBusy(false);}
   })();
  };
  window.addEventListener('message',onMessage);
  return()=>window.removeEventListener('message',onMessage);
 },[status,refresh,strategy,demoCurrency]);

 return <main className="freeBlocklyShell" style={{position:'fixed',inset:0,width:'100vw',height:'100dvh',overflow:'hidden',background:'#fff',display:'grid',gridTemplateRows:'54px 42px minmax(0,1fr)'}}>
  <FreeBotWorkspaceTopbar connectionStatus={connectionStatus} />
  <div className="freeBlocklyFrame" style={{minHeight:0,position:'relative'}}><iframe ref={frame} title={strategy?strategy.name+' Deriv DBot workspace':'New Deriv bot workspace'} src={src} sandbox="allow-scripts allow-downloads allow-same-origin" referrerPolicy="no-referrer" style={{display:'block',width:'100%',height:'100%',minHeight:0,border:0,background:'#fff'}}/></div>
  <span role="status" aria-live="polite" className="visuallyHidden">{message}</span>
 </main>;
}
