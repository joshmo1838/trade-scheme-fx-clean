'use client';

import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import Link from 'next/link';
import {CLOSED_POSITION_STATES, OPEN_POSITION_STATES, PublicTraderChart} from '@/app/components/TraderChart';
import {createBrowserClient} from '@supabase/ssr';
import {STRATEGIES} from '@/lib/quantum/strategies';
import styles from './pro-ai-demo-workspace.module.css';

type Activity={id:string;signalKind:string;marketSymbol:string;contractType:string;stake:number;status:string;currency:string;duration:number|null;durationUnit:string|null;createdAt:string;settledAt:string|null;contractId:string|null;executionMs?:number|null;pendingMs?:number|null;profit:number|null;pendingReason?:string|null};
type Run={desiredState:string;observedState:string;version:number;botId:string;stake:number;sessionStopLoss:number;sessionTakeProfit:number;martingaleMultiplier:number;marketSymbol:string;workerConnected:boolean;lastError:string|null;restartCooldownSeconds:number;latestContractId:string|null;progress:{tradesAttempted:number;pending:number;completed:number;wins:number;losses:number;netVirtualProfit:number;latestContractId:string|null}|null;activity:Activity[]};
type Status={ok?:boolean;controlsEnabled?:boolean;code?:string;realMoneySupported?:boolean;message?:string;demoUsdBalance?:number|null;run?:Run|null};

const API='/api/deriv/demo/v4/bots/control';
const MARKETS=['R_10','R_25','R_50','R_75','R_100'];
const QUANTUM_AI=STRATEGIES.find(item=>item.id==='quantum-edge-ai')||STRATEGIES[0];
const contractFor=(model:string)=>model==='ODD_EVEN'?{category:'digits',type:'evenodd',label:'Odd / Even'}:
  model==='DIGIT_ANALYSIS'||model==='SEQUENTIAL_ANALYSIS'?{category:'digits',type:'matchesdiffers',label:'Matches / Differs'}:
  {category:'callput',type:'callput',label:'Rise / Fall'};
const money=(value:string)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(value)&&Number.isFinite(Number(value))&&Number(value)>0&&Number.isSafeInteger(Math.round(Number(value)*100));
const age=(value:string|null)=>value?Math.max(0,Date.now()-Date.parse(value)):null;
const time=(value:string|null)=>value?new Date(value).toLocaleTimeString(): '—';
const duration=(value?:number|null)=>value==null?'—':value<1000?`${value} ms`:`${(value/1000).toFixed(1)} s`;

export default function ProAIDemoWorkspace({trader=false}:{trader?:boolean}){
 const [mode,setMode]=useState<'chooser'|'entry'|'pro'>(trader?'pro':'chooser');
 const [strategyId,setStrategyId]=useState(QUANTUM_AI.id);
 const [market,setMarket]=useState('R_100');
 const [stake,setStake]=useState('');
 const [martingale,setMartingale]=useState('2');
 const [takeProfit,setTakeProfit]=useState('');
 const [stopLoss,setStopLoss]=useState('');
 const [approved,setApproved]=useState(false);
 const [pending,setPending]=useState(false);
 const [status,setStatus]=useState<Status|null>(null);
 const [message,setMessage]=useState('Connect and select a verified Deriv Demo account to begin.');
 const [scanOn,setScanOn]=useState(false);
 const [positions,setPositions]=useState<'open'|'closed'|'activity'>('open');
 const [balance,setBalance]=useState<number|null>(null);
 const [snapshot,setSnapshot]=useState<{updated_at:string;payload:Record<string,unknown>}|null>(null);
 const [errorPopup,setErrorPopup]=useState<string|null>(null);
 const notifiedError=useRef('');
 const showError=(detail:string)=>{const clean=detail.trim();if(/^No entry:/i.test(clean)){notifiedError.current='';setErrorPopup(null);return;}if(clean&&clean!==notifiedError.current){notifiedError.current=clean;setErrorPopup(clean);}};
 const [db]=useState(()=>createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!));
 const strategy=useMemo(()=>STRATEGIES.find(item=>item.id===strategyId)||QUANTUM_AI,[strategyId]);
 const contract=useMemo(()=>contractFor(strategy.model),[strategy.model]);

 const refresh=useCallback(async()=>{
  try{const response=await fetch(API,{credentials:'same-origin',cache:'no-store'});const data:Status=await response.json();setStatus(data);if(!response.ok){const detail=String(data.message||data.code||'Demo controls are unavailable.');setMessage(detail);showError(detail);}else if(data.run?.lastError){showError(data.run.lastError);}else notifiedError.current='';}
  catch{setStatus(null);const detail='Could not read the current Demo run. Check your connection and try again.';setMessage(detail);showError(detail);}
 },[]);
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer);},[refresh]);

 useEffect(()=>{
  if(!trader)return;
  const controller=new AbortController();
  let loading=false;
  async function refreshBalance(){
   if(loading)return;
   loading=true;
   try{
    const response=await fetch(API+'?includeDemoBalance=1',{cache:'no-store',signal:controller.signal});
    const result:Status=await response.json();
    if(!controller.signal.aborted)setBalance(response.ok&&typeof result.demoUsdBalance==='number'?result.demoUsdBalance:null);
   }catch{
    if(!controller.signal.aborted)setBalance(null);
   }finally{loading=false;}
  }
  void refreshBalance();
  const timer=setInterval(()=>void refreshBalance(),10000);
  return()=>{controller.abort();clearInterval(timer);};
 },[trader]);

 const refreshSnapshot=useCallback(async()=>{
  try{
   const {data,error}=await db.from('quantum_ai_latest').select('updated_at,payload').eq('symbol',market).maybeSingle();
   if(!error&&typeof data?.updated_at==='string'&&data.payload&&typeof data.payload==='object')setSnapshot({updated_at:data.updated_at,payload:data.payload as Record<string,unknown>});
  }catch{/* The server worker remains the execution source of truth. */}
 },[db,market]);
 useEffect(()=>{if(!scanOn)return;void refreshSnapshot();const timer=setInterval(()=>void refreshSnapshot(),30000);return()=>clearInterval(timer);},[scanOn,refreshSnapshot]);

 const run=status?.run||null;
 const running=run?.desiredState==='running';
 const sameBot=running&&run?.botId===strategyId;
 const showingActiveRun=trader?running:sameBot;
 const activeMarket=trader&&running&&run?.marketSymbol?run.marketSymbol:market;
 const activeStrategy=trader&&running?STRATEGIES.find(item=>item.id===run?.botId):strategy;
 const controlsReady=status?.ok===true&&status.controlsEnabled===true;
 const valid=money(stake)&&money(stopLoss)&&money(takeProfit)&&Number(stake)<=Number(stopLoss)&&Number.isFinite(Number(martingale))&&Number(martingale)>=1&&Number(martingale)<=10&&Math.round(Number(martingale)*100)===Number(martingale)*100;
 const canStart=controlsReady&&!running&&!pending&&valid&&approved&&Number(run?.restartCooldownSeconds||0)===0;
 const canStop=controlsReady&&!!running&&!pending;

 async function command(action:'start'|'stop'){
  if(action==='start'&&!canStart||action==='stop'&&!canStop)return;
  setPending(true);
  try{
   const response=await fetch(API,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='stop'?{action}:{
    action,botId:strategyId,stake,sessionStopLoss:stopLoss,sessionTakeProfit:takeProfit,
    expectedVersion:run?.version??0,confirmVirtualDemoAutomation:true,
    strategySettings:{marketCategory:'synthetic_index',marketSymbol:market,currency:'USD',tradeTypeCategory:contract.category,tradeType:contract.type,contractType:'both',martingaleMultiplier:Number(martingale)},
   })});
   const data=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
   if(!response.ok){const detail=String(data.message||data.code||'The Demo trading request was rejected.');setMessage(detail);showError(detail);return;}
   if(action==='start'){setApproved(false);setScanOn(true);setMessage('Run requested. Waiting for the verified worker, existing contract signal, and Demo ledger.');}
   else setMessage('Stop confirmed. Any submitted contract remains under settlement reconciliation.');
   await refresh();
  }catch{const detail='Command confirmation failed. Check the Demo ledger before retrying.';setMessage(detail);showError(detail);}
  finally{setPending(false);}
 }

 const progress=trader||sameBot?run?.progress:null;
 const visibleActivity=(trader||sameBot?run?.activity||[]:[]).filter(item=>!trader||positions==='activity'||
  (positions==='open'?OPEN_POSITION_STATES:CLOSED_POSITION_STATES).includes(item.status));
 const observedAt=snapshot?.updated_at||null;
 const snapshotAge=age(observedAt);
 const researchFresh=snapshotAge!==null&&snapshotAge<90000&&snapshot?.payload?.feedFresh===true&&snapshot?.payload?.workerStopped!==true;
 const researchRows=Array.isArray(snapshot?.payload?.bots)?snapshot?.payload?.bots as Array<Record<string,unknown>>:[];
 const signal=researchRows.find(row=>row.bot===strategy.name);
 const scannerLabel=!scanOn?'SCANNER PAUSED':researchFresh?'RESEARCH FEED FRESH':'WAITING FOR RESEARCH';

 return <section className={styles.root} data-trader={trader} aria-label="Trade Scheme FX Pro AI Demo workspace">
  {errorPopup&&<div className={styles.errorScrim} role="alertdialog" aria-modal="true" aria-labelledby="pro-ai-error-title" aria-describedby="pro-ai-error-detail"><div className={styles.errorPopup}><span>DERIV DEMO · ERROR</span><h3 id="pro-ai-error-title">Trading needs attention</h3><p id="pro-ai-error-detail">{errorPopup}</p><button type="button" autoFocus onClick={()=>setErrorPopup(null)}>Close</button></div></div>}
  <header className={styles.top}><div><small>TRADE SCHEME FX · AI SCANNER</small><h2>{trader?'Bot Trader':mode==='pro'?'Pro AI':'AI Scanner'}</h2></div><span className={styles.demoTag}>{trader&&balance!==null?`DERIV DEMO · USD ${balance.toFixed(2)}`:'DERIV DEMO · VIRTUAL USD ONLY'}</span></header>

  {mode==='chooser'&&<div className={styles.chooserStage}>
   <div className={styles.marketBackdrop} aria-hidden="true">
    <div className={styles.marketMesh}/><span className={styles.marketWave}/><span className={styles.marketWaveTwo}/>
    <div className={styles.marketCandles}>{Array.from({length:22},(_,index)=><i key={index} style={{height:(24+(index*19)%51)+'%',color:index%5===0?'#ff416d':'#20e8a0'}}/>)}</div>
    <div className={styles.marketFloor}/>
   </div>
   <div className={styles.choiceGrid}>
    <button type="button" className={styles.entryChoice} onClick={()=>{setMode('entry');setScanOn(true);}}>
     <span className={styles.choiceRadar} data-kind="entry" aria-hidden="true"><i/><i/><b>⌕</b><span className={styles.choiceSweep}/></span>
     <strong>Entry Scanner</strong><small>Read the existing AI research and prepare its current contract.</small><span className={styles.choiceAction}>MARKET SCAN · BOT SETUP</span>
    </button>
    <button type="button" className={styles.proChoice} onClick={()=>{setMode('pro');setScanOn(true);}}>
     <span className={styles.choiceRadar} data-kind="pro" aria-hidden="true"><i/><i/><b>✧</b><span className={styles.choiceSweep}/></span>
     <strong>Pro AI</strong><small>Set session limits and start the selected current strategy on Deriv Demo.</small><span className={styles.choiceAction}>AUTO TRADE · SESSION LIMITS</span>
    </button>
   </div>
  </div>}

  {mode==='entry'&&<section className={styles.entryPanel}>
   <div className={styles.actions}><button type="button" className={styles.back} onClick={()=>setMode('chooser')}>‹ Back to scanner options</button><span className={researchFresh?styles.freshTag:styles.waitTag}>{scannerLabel}</span></div>
   <div className={styles.entryContent}><div className={styles.entryArt} data-scanning={scanOn} role="img" aria-label={scanOn?"Live market scanning animation":"Market scanner paused"}><span className={styles.entryRadar} aria-hidden="true"><i/><i/><i/><b>AI</b></span><span className={styles.entrySweep} aria-hidden="true"/><strong>{scanOn?"SCANNING LIVE MARKETS":"SCANNER PAUSED"}</strong><small>{strategy.name} · {market}</small></div>
    <div className={styles.entryData}><label className={styles.field}>AI strategy<select value={strategyId} onChange={event=>setStrategyId(event.target.value)}>{STRATEGIES.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
     <label className={styles.field}>Market<select value={market} onChange={event=>setMarket(event.target.value)}>{MARKETS.map(item=><option key={item} value={item}>Volatility {item.slice(2)} Index</option>)}</select></label>
     <div className={styles.signalCard}><small>EXISTING CONTRACT · READ ONLY</small><strong>{contract.label} · 1 tick · USD</strong><span>{signal?String(signal.decision||'Research ready'):'Waiting for the shared research snapshot.'}</span><p>{signal?String(signal.reason||'Read-only market research.'):scanOn?'Research feed refreshes every 30 seconds.':'Start the scanner to read the shared feed.'}</p></div>
     <button type="button" className={styles.start} onClick={()=>setScanOn(value=>!value)}>{scanOn?'PAUSE ENTRY SCAN':'RUN ENTRY SCAN'}</button><button type="button" className={styles.scanToggle} onClick={()=>setMode('pro')}>BOT SETUP → PRO AI</button>
    </div></div>
   <p className={styles.helper}>Entry Scanner reads the existing shared research feed. It does not submit orders. Pro AI starts a separate, explicitly authorized Deriv Demo run.</p>
  </section>}

  {mode==='pro'&&<>
   <div className={styles.actions}>{trader?<Link className={styles.back} href="/manual-trader">Manual Trader</Link>:<button type="button" className={styles.back} onClick={()=>setMode('chooser')}>‹ Back to scanner options</button>}<button type="button" className={styles.scanToggle} onClick={()=>setScanOn(value=>!value)}>{scanOn?'PAUSE SCANNER':'START SCANNER'}</button></div>
   <div className={styles.columns}>
    <section className={styles.settings}>
     <div className={styles.sectionTitle}><span>01</span><div><small>AI STRATEGY</small><h3>Session settings</h3></div></div>
     <label className={styles.field}>Strategy<select value={strategyId} disabled={running||pending} onChange={event=>setStrategyId(event.target.value)}>{STRATEGIES.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
     <label className={styles.field}>Market<select value={market} disabled={running||pending} onChange={event=>setMarket(event.target.value)}>{MARKETS.map(item=><option key={item} value={item}>Volatility {item.slice(2)} Index</option>)}</select></label>
     <div className={styles.formGrid}>
      <label className={styles.field}>Stake (USD)<input inputMode="decimal" value={stake} disabled={running||pending} onChange={event=>setStake(event.target.value)} placeholder="0.50"/></label>
      <label className={styles.field}>Martingale<input inputMode="decimal" value={martingale} disabled={running||pending} onChange={event=>setMartingale(event.target.value)} placeholder="2"/></label>
      <label className={styles.field}>Take profit (USD)<input inputMode="decimal" value={takeProfit} disabled={running||pending} onChange={event=>setTakeProfit(event.target.value)} placeholder="5.00"/></label>
      <label className={styles.field}>Stop loss (USD)<input inputMode="decimal" value={stopLoss} disabled={running||pending} onChange={event=>setStopLoss(event.target.value)} placeholder="10.00"/></label>
     </div>
     <div className={styles.contract}><small>EXISTING STRATEGY CONTRACT · SERVER VALIDATED</small><strong>{contract.label} · 1 tick · {market} · USD</strong><span>Contract type follows the selected strategy’s current mapping.</span></div>
     <label className={styles.consent}><input type="checkbox" checked={approved} disabled={running||pending} onChange={event=>setApproved(event.target.checked)}/><span>I authorize virtual-funds Demo orders using these settings. Real-money execution is disabled.</span></label>
     <button type="button" className={styles.start} disabled={!canStart} onClick={()=>void command('start')}>{pending?'SENDING…':trader?'Run bot':'SCAN & START'}</button>
     <button type="button" className={styles.stop} disabled={!canStop} onClick={()=>void command('stop')}>{trader?'Stop bot':'STOP PRO AI'}</button>
     <p className={styles.helper}>The server applies the existing AI gate, verifies the contract with Deriv, and observes the session stop loss and take profit. The displayed research rate is historical and does not predict a win.</p>
    </section>

    <section className={styles.scanner}>
     <div className={styles.sectionTitle}><span>02</span><div><small>{scannerLabel}</small><h3>Live AI scan</h3></div><i className={researchFresh?styles.live:styles.wait}/></div>
     {trader&&<PublicTraderChart market={activeMarket} />}
     {!trader&&<><div className={styles.robotStage} data-mode={sameBot?'trading':'scanning'} aria-hidden="true">
      <svg viewBox="0 0 240 300" focusable="false">
       <defs>
        <linearGradient id="robotShell" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#16384b"/><stop offset=".48" stopColor="#081523"/><stop offset="1" stopColor="#1b2634"/></linearGradient>
        <linearGradient id="robotGlow" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#24e8f6"/><stop offset=".5" stopColor="#a6fff4"/><stop offset="1" stopColor="#39aaff"/></linearGradient>
       </defs>
       <path className={styles.robotAntenna} d="M120 23V9m-8 0h16"/>
       <path className={styles.robotHead} d="M66 56Q68 37 91 34h58q23 3 25 22l10 68q2 22-15 36l-17 14h-64l-17-14q-17-14-15-36z"/>
       <path className={styles.robotFace} d="M78 69q2-14 18-16h48q16 2 18 16l6 47q2 15-11 25l-14 11h-46l-14-11q-13-10-11-25z"/>
       <path className={styles.robotBrow} d="m88 81 15-5m49 5-15-5"/>
       <path className={styles.robotEye} d="m88 96 20-3m24 0 20 3"/>
       <path className={styles.robotNose} d="m119 96-4 22 8 4"/>
       <path className={styles.robotMouth} d="M103 132q17 8 34 0"/>
       <path className={styles.robotEar} d="M62 78h-9q-9 4-9 16v30q0 11 12 13l12 1m109-60h9q9 4 9 16v30q0 11-12 13l-12 1"/>
       <path className={styles.robotNeck} d="M99 166v26m42-26v26m-49-3h56l25 16 21 54H46l21-54z"/>
       <path className={styles.robotShoulder} d="M67 200 37 214l-15 35m151-49 30 14 15 35M81 224l-9 31m87-31 9 31"/>
       <circle className={styles.robotCore} cx="120" cy="224" r="16"/>
      </svg>
      <i className={styles.robotSweep}/>
      <span className={styles.robotLabel}>NEURAL SCAN · {sameBot?'LIVE':'READY'}</span>
     </div>
     <div className={styles.aiOrb} data-mode={sameBot?'trading':'scanning'} role="img" aria-label={sameBot?'Pro AI trading animation':'Pro AI scanning animation'}>
      <i className={styles.radarDots} aria-hidden="true"/><i className={styles.scanBeam} aria-hidden="true"/>
      <span className={styles.core}>{sameBot?'TRADING':scanOn?'SCANNING':'PRO AI'}</span>
      <small className={styles.scanCaption}>{sameBot?'DEMO RUN ACTIVE':'WATCHING MARKET FOR A QUALIFYING ENTRY'}</small>
     </div>
     </>}
     <p className={styles.orbMarket}>{activeStrategy?.name||run?.botId} · {activeMarket}</p>
     <p className={styles.scanState}>{signal?String(signal.decision||'Research ready'):'Waiting for the shared research snapshot.'}</p>
     <p className={styles.scanDetail}>{signal?String(signal.reason||'Read-only market research.'):scanOn?'Refreshing the research feed every 30 seconds.':'Start the scanner to read the shared feed.'}</p>
     <div className={styles.runState} role="status" aria-live="polite"><b>{showingActiveRun?(run?.workerConnected?'DEMO WORKER VERIFIED':'RUN REQUESTED'):running?'ANOTHER BOT IS ACTIVE':controlsReady?'DEMO CONTROLS READY':'DEMO ACCESS CHECK'}</b><span>{showingActiveRun?'Waiting for the existing contract signal and server-side eligibility check.':running?'Stop the active bot before selecting another.':status?.ok!==true?'Connect and select a verified Deriv Demo account.':status?.controlsEnabled!==true?'Demo execution is not enabled for this workspace.':message}</span></div>
     {run?.lastError&&showingActiveRun&&<p className={styles.error}>Latest worker update: {run.lastError}</p>}
     <div className={styles.metrics}>
      <div><small>TRADES</small><strong>{progress?.tradesAttempted??0}</strong></div><div><small>WINS</small><strong>{progress?.wins??0}</strong></div><div><small>LOSSES</small><strong>{progress?.losses??0}</strong></div><div><small>VIRTUAL P/L</small><strong>{'$'+Number(progress?.netVirtualProfit||0).toFixed(2)}</strong></div>
     </div>
     <div className={styles.last}><span>OPEN / RECONCILING</span><strong>{progress?.pending??0}</strong><span>SETTLED</span><strong>{progress?.completed??0}</strong></div>
    </section>

    <aside className={styles.ledger}>
     <div className={styles.sectionTitle}><span>03</span><div><small>DERIV LEDGER</small><h3>{trader?'Demo Positions':'Transactions'}</h3></div><button type="button" className={styles.refresh} onClick={()=>void refresh()}>↻</button></div>
     {trader&&<div className={styles.positionFilters} role="group" aria-label="Filter Demo positions">
      {(['open','closed','activity'] as const).map(view=><button type="button" key={view} aria-pressed={positions===view} onClick={()=>setPositions(view)}>{view}</button>)}
     </div>}
     {!visibleActivity.length?<p className={styles.empty}>{trader?positions==='activity'?'No recent bot activity.':`No ${positions} positions.`:'Verified contracts and settlements will appear here while this bot runs.'}</p>:<div className={styles.activity}>{visibleActivity.slice(0,10).map(item=><article key={item.id}>
      <header><strong>{item.contractType||item.signalKind}</strong><span data-state={item.status}>{item.status.replaceAll('_',' ').toUpperCase()}</span></header>
      <small>{item.marketSymbol}{item.status!=='skipped'&&` · $${Number(item.stake).toFixed(2)} ${item.currency} · ${item.duration??1}${item.durationUnit||'t'}`}</small>
      {item.status==='skipped'?<small>No purchase sent · {item.pendingReason}</small>:<>
       <small>Contract {item.contractId||'awaiting confirmation'} · {time(item.createdAt)}</small>
       <small>Execution {duration(item.executionMs)}{item.pendingMs!=null?` · pending ${duration(item.pendingMs)}`:''}{item.profit!==null?` · P/L ${item.profit>=0?'+':''}$${Number(item.profit).toFixed(2)}`:''}</small>
      </>}
     </article>)}</div>}
     <footer>{run?.latestContractId?`Latest settled contract · ${run.latestContractId}`:'Real-money execution disabled'}</footer>
    </aside>
   </div>
   <p className={styles.message} role="status">{message}</p>
  </>}
 </section>;
}
