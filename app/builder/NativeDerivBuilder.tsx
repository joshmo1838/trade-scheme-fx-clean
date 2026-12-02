"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {STRATEGIES} from "@/lib/quantum/strategies";

const editorOrigin="https://trade-scheme-fx-clean.vercel.app";
// Keep the official Blockly editor on a separate origin so it cannot read
// Trade Scheme cookies or account storage. Authenticated Demo execution stays
// in the parent app and the server; only status and Blockly settings cross the bridge.
// The root rewrite is required: Deriv's router expects "/" and shows a 404 on the static asset path.
const cleanEditorUrl=`${editorOrigin}/?native_deriv=1&tsfx_video_workspace=1&tsfx_editor_revision=strategy-contracts-demo-1#bot_builder`;
const trustedEditorOrigins=new Set([editorOrigin,"https://tradesche.com","https://www.tradesche.com"]);
const api='/api/deriv/demo/v4/bots/control';
const parityApi='/api/deriv/demo/v4/free-bots/control';
const amountValid=(value:string|number,max=1000)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(String(value))&&Number.isFinite(Number(value))&&Number(value)>0&&Number(value)<=max;
type DemoActivity={id:string;signalKind:string;marketSymbol:string;contractType:string;stake:number;status:string;createdAt:string;buyRequestedAt:string|null;openedAt:string|null;settledAt:string|null;contractId:string|null;buyTransactionId:string|null;buyPrice:number|null;sellPrice:number|null;payout:number|null;profit:number|null;entrySpot:number|null;exitSpot:number|null;executionMs:number|null;pendingMs:number|null;settlementMs:number|null};
type DemoProgress={tradesAttempted:number;pending:number;completed:number;wins:number;losses:number;netVirtualProfit:number;totalStake:number;totalPayout:number};
type RunState={ok?:boolean;controlsEnabled?:boolean;demoCurrency?:"USD"|"AUD"|null;run?:{desiredState:string;observedState:string;version:number;botId:string;workerConnected:boolean;lastError:string|null;restartCooldownSeconds:number;updatedAt?:string;sessionTakeProfit?:number;progress?:DemoProgress;activity?:DemoActivity[]}|null;code?:string};


export default function NativeDerivBuilder({embedded=false,fullscreen=false,onBack,strategyId}:{embedded?:boolean;fullscreen?:boolean;onBack?:()=>void;strategyId?:string|null}={}) {
 const frame=useRef<HTMLIFrameElement>(null);
 const audioContext=useRef<AudioContext|null>(null);
 const soundEnabled=useRef(true);
 const executedTradesSeen=useRef<Set<string>|null>(null);
 const lastErrorSeen=useRef<string|null>(null);
 const strategy=STRATEGIES.find(item=>item.id===strategyId)||null;
 const editorBaseUrl=cleanEditorUrl.replace('#bot_builder','&tsfx_new_bot=1#bot_builder');
 const src=strategy?editorBaseUrl.replace('#bot_builder','&senfx_strategy='+encodeURIComponent(strategy.id)+'#bot_builder'):editorBaseUrl;
 const controlApi=strategy?.id==='regent-parity'?parityApi:api;
 const [status,setStatus]=useState<RunState|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('Using the Deriv Demo account linked to Trade Scheme…');
 const [feedback,setFeedback]=useState<string|null>(null);
 const [feedbackError,setFeedbackError]=useState(false);
 const [demoCurrency,setDemoCurrency]=useState<"USD"|"AUD"|null>(null);
 const [profitCelebration,setProfitCelebration]=useState<{profit:number;target:number}|null>(null);
 const celebratedRuns=useRef(new Set<string>());

 const running=status?.run?.desiredState==='running';
 const primeTradeSound=()=>{
  try{
   const AudioContextType=window.AudioContext;
   if(!AudioContextType)return;
   audioContext.current??=new AudioContextType();
   if(audioContext.current.state==='suspended')void audioContext.current.resume().catch(()=>{});
  }catch{}
 };
 const playProfitCelebration=()=>{
  if(!soundEnabled.current)return;
  primeTradeSound();
  const context=audioContext.current;
  if(!context)return;
  const play=()=>{
   if(!soundEnabled.current)return;
   try{
    const notes=[523.25,659.25,783.99,1046.5,1318.51];
    notes.forEach((frequency,index)=>{
     const start=context.currentTime+index*0.16;
     const oscillator=context.createOscillator();
     const gain=context.createGain();
     oscillator.type='sine';oscillator.frequency.setValueAtTime(frequency,start);
     gain.gain.setValueAtTime(0.0001,start);
     gain.gain.exponentialRampToValueAtTime(0.07,start+0.025);
     gain.gain.exponentialRampToValueAtTime(0.0001,start+0.42);
     oscillator.connect(gain);gain.connect(context.destination);
     oscillator.start(start);oscillator.stop(start+0.44);
    });
   }catch{}
  };
  if(context.state==='running')play();else void context.resume().then(play).catch(()=>{});
 };
 const playTradeSound=()=>{
  if(!soundEnabled.current)return;
  primeTradeSound();
  const context=audioContext.current;
  if(!context)return;
  const play=()=>{
   if(!soundEnabled.current)return;
   try{
    const oscillator=context.createOscillator();
    const gain=context.createGain();
    oscillator.type='sine';
    oscillator.frequency.setValueAtTime(660,context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(880,context.currentTime+0.09);
    gain.gain.setValueAtTime(0.0001,context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.035,context.currentTime+0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001,context.currentTime+0.16);
    oscillator.connect(gain);gain.connect(context.destination);
    oscillator.start();oscillator.stop(context.currentTime+0.17);
   }catch{}
  };
  if(context.state==='running')play();else void context.resume().then(play).catch(()=>{});
 };
 useEffect(()=>{
  const onSoundSetting=(event:Event)=>{
   const enabled=(event as CustomEvent<{enabled?:boolean}>).detail?.enabled===true;
   soundEnabled.current=enabled;
   if(enabled)primeTradeSound();
  };
  window.addEventListener('tsfx:trade-sound',onSoundSetting);
  return()=>window.removeEventListener('tsfx:trade-sound',onSoundSetting);
 },[]);
 useEffect(()=>{if(!feedback)return;const timer=window.setTimeout(()=>setFeedback(null),10000);return()=>clearTimeout(timer);},[feedback]);

 const refresh=useCallback(async()=>{
  try {
   const response=await fetch(controlApi,{credentials:'same-origin',cache:'no-store'});
   const data:RunState=await response.json();
   setStatus(data);
   const settledRun=data.run;
   const settledProfit=Number(settledRun?.progress?.netVirtualProfit);
   const profitTarget=Number(settledRun?.sessionTakeProfit);
   const targetWasReached=settledRun?.desiredState==='stopped'&&settledRun?.botId===strategy?.id&&Number.isFinite(settledProfit)&&Number.isFinite(profitTarget)&&profitTarget>0&&settledProfit>=profitTarget&&/take profit/i.test(settledRun?.lastError||'');
   if(targetWasReached&&settledRun){
    const celebrationKey=`${settledRun.botId}:${settledRun.version}`;
    let alreadyCelebrated=celebratedRuns.current.has(celebrationKey);
    try{alreadyCelebrated=alreadyCelebrated||window.sessionStorage.getItem(`tsfx-profit-celebrated:${celebrationKey}`)==='1';}catch{}
    if(!alreadyCelebrated){
     celebratedRuns.current.add(celebrationKey);
     try{window.sessionStorage.setItem(`tsfx-profit-celebrated:${celebrationKey}`,'1');}catch{}
     setProfitCelebration({profit:settledProfit,target:profitTarget});
     playProfitCelebration();
    }
   }
   const executionError=data.run?.botId===strategy?.id?data.run?.lastError:null;
   if(executionError){
    if(lastErrorSeen.current!==executionError){lastErrorSeen.current=executionError;if(embedded){setFeedback(executionError);setFeedbackError(true);}}
   }else lastErrorSeen.current=null;
   const confirmedTrades=(data.run?.botId===strategy?.id?data.run?.activity||[]:[])
    .filter(order=>!!(order.openedAt||order.buyTransactionId)).map(order=>order.id);
   if(executedTradesSeen.current===null)executedTradesSeen.current=new Set(confirmedTrades);
   else for(const orderId of confirmedTrades){
    if(executedTradesSeen.current.has(orderId))continue;
    executedTradesSeen.current.add(orderId);
    playTradeSound();
   }
   const serverCurrency=data.demoCurrency==='USD'||data.demoCurrency==='AUD'?data.demoCurrency:null;
   if(serverCurrency)setDemoCurrency(serverCurrency);
   const currency=serverCurrency||demoCurrency;
   const active=data.run?.desiredState==='running';
   const sameBot=active&&data.run?.botId===strategy?.id;
   const sameRun=sameBot&&data.run?.workerConnected;
   const note=!response.ok?(['SIGNED_IN_DEMO_PILOT_REQUIRED','DEMO_PILOT_ACCOUNT_REQUIRED','DEMO_PILOT_NOT_AUTHORIZED'].includes(String(data.code))?'Use the Deriv Demo account linked to Trade Scheme.':data.code||'Demo unavailable')
    :!strategy?'Video-matched Deriv Blockly parameters loaded in USD. Add to or edit this workspace.'
    :!data.controlsEnabled?'Demo execution is not enabled on the server.'
    :!currency?'Waiting for Trade Scheme to confirm the linked Demo account currency.'
    :currency!=='USD'?`This Blockly bot uses USD, but the selected Demo account is ${currency}. Select a USD Demo account.`
    :active?(sameBot?(sameRun?'Linked Deriv Demo · Trade Scheme worker scanning for a safe entry.':'Linked Deriv Demo · Trade Scheme worker starting.'):'Another bot is running; stop it first.')
    :data.run?.lastError?.includes('No matching Deriv statement transaction')?'Trade Scheme is using the linked Deriv Demo account. This purchase is not confirmed in Deriv’s statement yet, so the order remains blocked for verification.'
    :data.run?.lastError||'Use the Deriv trade blocks and the Session Risk block, then run in virtual Demo.';
   setMessage(note);
   frame.current?.contentWindow?.postMessage({
    source:'TSFX_TRADE_SCHEME_PARENT',type:'RUN_STATE',currency,
    linkedDerivConnected:currency==='USD'||currency==='AUD',
    canRun:response.ok&&!!strategy?.id&&currency==='USD'&&data.controlsEnabled===true&&!active&&!busy&&Number(data.run?.restartCooldownSeconds||0)===0,
    running:!!sameBot,workerConnected:!!sameRun,message:note,
    activity:data.run?.botId===strategy?.id?data.run?.activity||[]:[],progress:data.run?.botId===strategy?.id?data.run?.progress||null:null,
   },editorOrigin);
  } catch {
   setStatus(null);
   setMessage('Trade Scheme could not verify the linked Deriv Demo account status.');
  }
 },[strategy,busy,demoCurrency,controlApi]);


 useEffect(()=>{
  let live=true;
  const loadCurrency=async()=>{
   try{const response=await fetch(`${controlApi}?includeDemoCurrency=1`,{credentials:'same-origin',cache:'no-store'});const data=await response.json();if(live&&response.ok)setDemoCurrency(data.demoCurrency==='USD'||data.demoCurrency==='AUD'?data.demoCurrency:null);}
   catch{if(live)setDemoCurrency(null);}
  };
  void loadCurrency();const timer=setInterval(()=>void loadCurrency(),30000);
  return()=>{live=false;clearInterval(timer);};
 },[controlApi]);

 const reconcileAttempted=useRef(new Set<string>());
 const unresolvedKey=(status?.run?.activity||[]).filter(order=>order.status==='open'||order.status==='buy_unknown').map(order=>order.id).sort().join('|');
 useEffect(()=>{
  if(!unresolvedKey||reconcileAttempted.current.has(unresolvedKey))return;
  reconcileAttempted.current.add(unresolvedKey);
  void fetch(api,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'reconcile'})})
   .then(()=>refresh()).catch(()=>undefined);
 },[unresolvedKey,refresh]);

 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),2000);return()=>clearInterval(timer);},[refresh]);

 useEffect(()=>{
  const onMessage=(event:MessageEvent)=>{
   if((event.origin!==window.location.origin&&!trustedEditorOrigins.has(event.origin))||event.source!==frame.current?.contentWindow||event.data?.source!=='TSFX_BLOCKLY')return;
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
    const code=String(data.code||'');
    const note=code==='SELECT_CURRENT_BOT_FIRST'?'Choose a bot from the catalog before running.':planMessages[code]||code||'Invalid Blockly settings.';
    setMessage(note);if(embedded&&code!=='SELECT_CURRENT_BOT_FIRST'){setFeedback(note);setFeedbackError(true);}
    return;
   }
   if(data.type!=='RUN'&&data.type!=='STOP')return;
   if(data.type==='RUN'&&(!strategy||data.plan?.strategyId!==strategy.id)){
    const note='Select a current supported strategy before starting Demo. A new custom Blockly bot needs server validation first.';
    setMessage(note);if(embedded){setFeedback(note);setFeedbackError(true);}
    return;
   }
   if(data.type==='RUN'&&(!demoCurrency||data.plan?.currency!==demoCurrency)){
    const note='Waiting for Trade Scheme to sync the linked Demo account currency. No separate Blockly connection is needed.';
    setMessage(note);if(embedded){setFeedback(note);setFeedbackError(false);}
    return;
   }
   if(data.type==='RUN'&&(!amountValid(data.plan?.stake)||!amountValid(data.plan?.sessionStopLoss,100000)||Number(data.plan?.sessionStopLoss)<Number(data.plan?.stake)||!amountValid(data.plan?.sessionTakeProfit)||data.plan?.demoAuthorized!==true)){
    const note='Set both session limits and check Virtual Demo only in the Blockly Session Risk block.';
    setMessage(note);if(embedded){setFeedback(note);setFeedbackError(true);}
    return;
   }
   void(async()=>{
    if(data.type==='RUN')primeTradeSound();
    setBusy(true);
    const action=data.type==='RUN'?'start':'stop';
    const submitting=action==='start'?'Submitting Blockly Demo run…':'Submitting Blockly Demo stop…';
    setMessage(submitting);if(embedded){setFeedback(submitting);setFeedbackError(false);}
    try{
     const response=await fetch(controlApi,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='start'?{
      action,botId:strategy?.id,stake:data.plan?.stake,sessionStopLoss:Number(data.plan?.sessionStopLoss),sessionTakeProfit:Number(data.plan?.sessionTakeProfit),
      ...(strategy?.id==='regent-parity'?{tradePlan:data.plan}:{strategySettings:{marketCategory:data.plan?.marketCategory,marketSymbol:data.plan?.marketSymbol,currency:data.plan?.currency,tradeTypeCategory:data.plan?.tradeTypeCategory,tradeType:data.plan?.tradeType,contractType:data.plan?.contractType,martingaleMultiplier:Number(data.plan?.martingaleMultiplier??2)}}),
      expectedVersion:status?.run?.version??0,confirmVirtualDemoAutomation:data.plan?.demoAuthorized===true,
     }:{action,expectedVersion:status?.run?.version??0})});
     const result=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
     const rejectionMessage=result.code==='DEMO_CURRENCY_MISMATCH'?'Waiting for Trade Scheme to sync the linked Demo account currency.':result.code==='DEMO_BALANCE_BELOW_SESSION_LIMITS'?'Your Demo balance is below the stake or a session limit. Lower the values or reset your virtual Demo balance.':result.code==='VERIFIED_DEMO_BALANCE_UNAVAILABLE'?'Could not verify the Demo balance. Check the selected account and try again.':result.code==='VERIFIED_DEMO_ACCOUNT_REQUIRED'?'Select an active Deriv Demo account before running.':String(result.code||'Run rejected');
     const outcome=response.ok?(action==='start'?'Trade Scheme Demo run accepted; worker starting.':'Stop request accepted.'):rejectionMessage;
     setMessage(outcome);if(embedded&&!response.ok){setFeedback(outcome);setFeedbackError(true);}
     await refresh();
    }catch{const note='Could not confirm the Demo command; check run status before retrying.';setMessage(note);if(embedded){setFeedback(note);setFeedbackError(true);}}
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
   const response=await fetch(controlApi,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'stop',expectedVersion:status.run?.version??0})});
   const result=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
   const note=response.ok?'Stop requested. Any submitted or uncertain contract still needs reconciliation.':String(result.code||'Stop not confirmed.');
   setMessage(note);if(embedded&&!response.ok){setFeedback(note);setFeedbackError(true);}
   await refresh();
  }catch{const note='Could not confirm stop. Refresh status and reconcile any open contract before retrying.';setMessage(note);if(embedded){setFeedback(note);setFeedbackError(true);}}
  finally{setBusy(false);}
 };

 const activeRun=status?.run?.desiredState==='running';
 const selectedRunActive=activeRun&&status?.run?.botId===strategy?.id;
 const runTabReady=status?.ok===true&&status.controlsEnabled===true&&demoCurrency==='USD'&&!activeRun&&!busy&&Number(status.run?.restartCooldownSeconds||0)===0;
 return <main className={fullscreen?"tsfx-mobile-builder-main":undefined} style={{position:embedded?'relative':'fixed',inset:embedded?'auto':'44px 0 0',width:embedded?'100%':'100vw',height:fullscreen?'100%':embedded?'calc(100dvh - 210px)':'calc(100dvh - 44px)',minHeight:fullscreen?0:embedded?420:0,overflow:'hidden',background:'#fff',display:'grid',gridTemplateRows:fullscreen?'minmax(0,1fr)':embedded?'minmax(0,1fr)':'48px minmax(0,1fr)',border:embedded?'1px solid #263b54':undefined,borderRadius:embedded?12:0}}>
  {!embedded&&<header className={fullscreen?'tsfx-mobile-fullscreen-header':undefined} style={{display:'flex',alignItems:'center',gap:'clamp(6px,2vw,16px)',padding:'0 10px',background:'#081525',color:'#eaf2ff',borderBottom:'1px solid #263b54',fontFamily:'system-ui,sans-serif',zIndex:20}}>{onBack?<button data-builder-back type="button" aria-label="Back to workspace" onClick={onBack} style={{color:'#8deaff',textDecoration:'none',fontSize:13,fontWeight:700,whiteSpace:'nowrap',background:'transparent',border:0,padding:0,cursor:'pointer'}}>← Bots</button>:<a data-builder-back href="/dashboard" style={{color:'#8deaff',textDecoration:'none',fontSize:13,fontWeight:700,whiteSpace:'nowrap'}}>← Workspace</a>}<strong data-builder-title style={{minWidth:0,maxWidth:'calc(100vw - 210px)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',fontSize:13}}>{strategy?.id==='nexus-flow'?'Deriv DBot':strategy?strategy.name+' · Deriv DBot':'Deriv DBot · Video Template'}</strong><span data-builder-status role="status" aria-live="polite" style={{position:'absolute',width:1,height:1,padding:0,margin:-1,overflow:'hidden',clip:'rect(0,0,0,0)',whiteSpace:'nowrap',border:0}}>{message}</span><button data-builder-stop type="button" aria-label="Emergency Stop" disabled={!activeRun||busy} onClick={()=>void stopRun()} style={{minHeight:36,padding:'6px 10px',border:'1px solid #fb7185',borderRadius:8,background:activeRun?'#7f1d1d':'#334155',color:'#fff',fontWeight:700,fontSize:12,touchAction:'manipulation'}}>{fullscreen?"Stop":"Emergency Stop"}</button></header>}
  <div style={{minHeight:0,position:'relative'}}><iframe ref={frame} title={strategy?.id==='nexus-flow'?'Deriv DBot workspace':strategy?strategy.name+' Deriv DBot workspace':'Deriv DBot video template workspace'} src={src} sandbox="allow-scripts allow-downloads allow-same-origin" referrerPolicy="no-referrer" style={{display:'block',width:'100%',height:'100%',minHeight:0,border:0,background:'#fff'}}/>
   {embedded&&strategy&&<div data-demo-run-indicator role="status" aria-live="polite" style={{position:'absolute',zIndex:35,top:10,left:10,padding:'8px 12px',borderRadius:9,background:selectedRunActive?'#f44336':runTabReady?'#00c853':'#64748b',color:selectedRunActive||runTabReady?'#04130a':'#fff',font:'800 12px/1 system-ui,sans-serif',letterSpacing:'.045em',boxShadow:'0 3px 14px rgba(0,0,0,.28)',textShadow:'0 1px 0 rgba(255,255,255,.16)'}}>{selectedRunActive?'BOT RUNNING':runTabReady?'RUN READY · DEMO':'DEMO NOT READY'}</div>}
   {embedded&&fullscreen&&<button data-builder-stop type="button" aria-label="Emergency Stop" disabled={!activeRun||busy} onClick={()=>void stopRun()} style={{position:'absolute',top:8,right:8,zIndex:40,minHeight:34,padding:'6px 10px',border:'1px solid #fb7185',borderRadius:8,background:activeRun?'#7f1d1d':'#334155',color:'#fff',fontWeight:700,fontSize:12,touchAction:'manipulation'}}>{busy?'Stopping…':'Stop'}</button>}
   {embedded&&feedback&&<div role={feedbackError?'alert':'status'} aria-live={feedbackError?'assertive':'polite'} style={{position:'absolute',zIndex:50,top:10,left:'50%',transform:'translateX(-50%)',width:'max-content',maxWidth:'min(92%,620px)',padding:'10px 14px',border:`1px solid ${feedbackError?'#fb7185':'#38bdf8'}`,borderRadius:10,background:'rgba(8,21,37,.97)',color:'#eaf2ff',boxShadow:feedbackError?'0 8px 28px rgba(190,24,93,.28)':'0 8px 24px rgba(0,0,0,.22)',font:'600 13px/1.4 system-ui,sans-serif',display:'flex',gap:12,alignItems:'center'}}><span>{feedbackError?'⚠ ':''}{feedback}</span><button type="button" aria-label="Dismiss message" onClick={()=>setFeedback(null)} style={{border:0,background:'transparent',color:'#bae6fd',fontSize:18,cursor:'pointer'}}>×</button></div>}
  </div>
  {profitCelebration&&<div role="dialog" aria-modal="true" aria-labelledby="tsfx-profit-title" aria-describedby="tsfx-profit-description" onKeyDown={event=>{if(event.key==='Escape')setProfitCelebration(null);}} style={{position:'fixed',inset:0,zIndex:100000,display:'grid',placeItems:'center',padding:20,background:'rgba(2,10,20,.76)',backdropFilter:'blur(8px)',fontFamily:'system-ui,sans-serif'}}>
   <style>{`@keyframes tsfx-profit-pop{0%{opacity:0;transform:translateY(12px) scale(.92)}100%{opacity:1;transform:translateY(0) scale(1)}}@keyframes tsfx-profit-glow{0%,100%{box-shadow:0 0 20px rgba(74,222,128,.28),0 0 48px rgba(34,197,94,.18)}50%{box-shadow:0 0 34px rgba(74,222,128,.55),0 0 76px rgba(34,197,94,.32)}}@media(prefers-reduced-motion:reduce){.tsfx-profit-card,.tsfx-profit-light{animation:none!important}}`}</style>
   <section className="tsfx-profit-card" style={{width:'min(100%,440px)',boxSizing:'border-box',position:'relative',overflow:'hidden',border:'1px solid rgba(134,239,172,.7)',borderRadius:24,padding:'clamp(26px,7vw,42px)',textAlign:'center',color:'#f0fdf4',background:'linear-gradient(155deg,#052e1b 0%,#064e3b 54%,#052e1b 100%)',boxShadow:'0 24px 90px rgba(0,0,0,.48)',animation:'tsfx-profit-pop .38s cubic-bezier(.2,.8,.2,1) both'}}>
    <div className="tsfx-profit-light" aria-hidden="true" style={{width:88,height:88,margin:'0 auto 20px',display:'grid',placeItems:'center',border:'2px solid rgba(134,239,172,.9)',borderRadius:'50%',background:'radial-gradient(circle,rgba(74,222,128,.42),rgba(34,197,94,.1) 68%)',color:'#bbf7d0',fontSize:44,fontWeight:800,animation:'tsfx-profit-glow 1.8s ease-in-out infinite'}}>✓</div>
    <div style={{fontSize:12,fontWeight:800,letterSpacing:'.18em',textTransform:'uppercase',color:'#86efac'}}>Session target reached</div>
    <h2 id="tsfx-profit-title" style={{margin:'8px 0 12px',fontSize:'clamp(26px,7vw,34px)',lineHeight:1.1}}>Profit target achieved!</h2>
    <p id="tsfx-profit-description" style={{margin:'0 0 8px',color:'#dcfce7',fontSize:16}}>Confirmed Demo session profit</p>
    <div style={{fontVariantNumeric:'tabular-nums',fontSize:'clamp(38px,12vw,54px)',fontWeight:850,letterSpacing:'-.04em',color:'#86efac',textShadow:'0 0 24px rgba(74,222,128,.35)'}}>${profitCelebration.profit.toFixed(2)} USD</div>
    <div style={{marginTop:8,color:'#bbf7d0',fontSize:13}}>Take-profit target: ${profitCelebration.target.toFixed(2)} USD</div>
    <div style={{marginTop:24,padding:'10px 12px',borderRadius:12,background:'rgba(2,20,12,.5)',color:'#bbf7d0',fontSize:12}}>Virtual Demo result · Bot stopped at target</div>
    <button type="button" autoFocus onClick={()=>setProfitCelebration(null)} style={{width:'100%',minHeight:48,marginTop:18,border:0,borderRadius:12,background:'linear-gradient(90deg,#22c55e,#4ade80)',color:'#052e16',fontSize:16,fontWeight:800,cursor:'pointer'}}>Great!</button>
   </section>
  </div>}
 </main>;
}
