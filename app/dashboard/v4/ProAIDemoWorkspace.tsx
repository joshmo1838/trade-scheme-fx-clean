'use client';

import {useCallback,useEffect,useMemo,useState} from 'react';
import {createBrowserClient} from '@supabase/ssr';
import {STRATEGIES} from '@/lib/quantum/strategies';
import styles from './pro-ai-demo-workspace.module.css';

type Activity={id:string;signalKind:string;marketSymbol:string;contractType:string;stake:number;status:string;currency:string;duration:number|null;durationUnit:string|null;createdAt:string;settledAt:string|null;contractId:string|null;executionMs:number|null;pendingMs:number|null;profit:number|null};
type Run={desiredState:string;observedState:string;version:number;botId:string;stake:number;sessionStopLoss:number;sessionTakeProfit:number;martingaleMultiplier:number;marketSymbol:string;workerConnected:boolean;lastError:string|null;restartCooldownSeconds:number;latestContractId:string|null;progress:{tradesAttempted:number;pending:number;completed:number;wins:number;losses:number;netVirtualProfit:number;latestContractId:string|null}|null;activity:Activity[]};
type Status={ok?:boolean;controlsEnabled?:boolean;code?:string;realMoneySupported?:boolean;message?:string;run?:Run|null};

const API='/api/deriv/demo/v4/bots/control';
const MARKETS=['R_10','R_25','R_50','R_75','R_100'];
const QUANTUM_AI=STRATEGIES.find(item=>item.id==='quantum-edge-ai')||STRATEGIES[0];
const contractFor=(model:string)=>model==='ODD_EVEN'?{category:'digits',type:'evenodd',label:'Odd / Even'}:
  model==='DIGIT_ANALYSIS'||model==='SEQUENTIAL_ANALYSIS'?{category:'digits',type:'matchesdiffers',label:'Matches / Differs'}:
  {category:'callput',type:'callput',label:'Rise / Fall'};
const money=(value:string)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(value)&&Number.isFinite(Number(value))&&Number(value)>0&&Number.isSafeInteger(Math.round(Number(value)*100));
const age=(value:string|null)=>value?Math.max(0,Date.now()-Date.parse(value)):null;
const time=(value:string|null)=>value?new Date(value).toLocaleTimeString(): '—';
const duration=(value:number|null)=>value===null?'—':value<1000?`${value} ms`:`${(value/1000).toFixed(1)} s`;

export default function ProAIDemoWorkspace(){
 const [mode,setMode]=useState<'chooser'|'entry'|'pro'>('chooser');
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
 const [snapshot,setSnapshot]=useState<{updated_at:string;payload:Record<string,unknown>}|null>(null);
 const [db]=useState(()=>createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!));
 const strategy=useMemo(()=>STRATEGIES.find(item=>item.id===strategyId)||QUANTUM_AI,[strategyId]);
 const contract=useMemo(()=>contractFor(strategy.model),[strategy.model]);

 const refresh=useCallback(async()=>{
  try{const response=await fetch(API,{credentials:'same-origin',cache:'no-store'});const data:Status=await response.json();setStatus(data);if(!response.ok)setMessage(data.code||'Demo controls are unavailable.');}
  catch{setStatus(null);setMessage('Could not read the current Demo run.');}
 },[]);
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer);},[refresh]);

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
 const controlsReady=status?.ok===true&&status.controlsEnabled===true;
 const valid=money(stake)&&money(stopLoss)&&money(takeProfit)&&Number(stake)<=Number(stopLoss)&&Number.isFinite(Number(martingale))&&Number(martingale)>=1&&Number(martingale)<=10&&Math.round(Number(martingale)*100)===Number(martingale)*100;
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
   if(!response.ok){setMessage('Run rejected: '+String(data.code||'SERVER_ERROR'));return;}
   if(action==='start'){setApproved(false);setScanOn(true);setMessage('Run requested. Waiting for the verified worker, existing contract signal, and Demo ledger.');}
   else setMessage('Stop confirmed. Any submitted contract remains under settlement reconciliation.');
   await refresh();
  }catch{setMessage('Command confirmation failed. Check the Demo ledger before retrying.');}
  finally{setPending(false);}
 }

 const progress=sameBot?run?.progress:null;
 const observedAt=snapshot?.updated_at||null;
 const snapshotAge=age(observedAt);
 const researchFresh=snapshotAge!==null&&snapshotAge<90000&&snapshot?.payload?.feedFresh===true&&snapshot?.payload?.workerStopped!==true;
 const deepScan=snapshot?.payload?.deepScan&&typeof snapshot.payload.deepScan==='object'?snapshot.payload.deepScan as Record<string,unknown>:null;
 const millionTicks=deepScan?.millionTicks&&typeof deepScan.millionTicks==='object'?deepScan.millionTicks as Record<string,unknown>:null;
 const millionRanking=Array.isArray(millionTicks?.ranking)?millionTicks.ranking as Array<Record<string,unknown>>:[];
 const bestHistorical=millionRanking[0]||null;
 const bestValidatedEVCandidate=millionTicks?.bestValidatedEVCandidate&&typeof millionTicks.bestValidatedEVCandidate==='object'?millionTicks.bestValidatedEVCandidate as Record<string,unknown>:null;
 const bestEVStrategyId=typeof bestValidatedEVCandidate?.strategyId==='string'?bestValidatedEVCandidate.strategyId:null;
 const millionSample=Math.max(0,Math.min(1_000_000,Number(millionTicks?.sampleSize)||0));
 const millionReady=millionTicks?.complete===true&&bestHistorical!==null&&researchFresh;
 const millionProgress=Math.round(millionSample/10_000)/100;
 const canStart=controlsReady&&!running&&!pending&&valid&&approved&&millionReady&&bestEVStrategyId!==null&&strategyId===bestEVStrategyId&&Number(run?.restartCooldownSeconds||0)===0;
 const researchRows=Array.isArray(snapshot?.payload?.bots)?snapshot?.payload?.bots as Array<Record<string,unknown>>:[];
 const signal=researchRows.find(row=>row.bot===strategy.name);
 const scannerLabel=!scanOn?'SCANNER PAUSED':researchFresh?'RESEARCH FEED FRESH':'WAITING FOR RESEARCH';

 return <section className={styles.root} aria-label="Trade Scheme FX Pro AI Demo workspace">
  <header className={styles.top}><div><small>TRADE SCHEME FX · AI SCANNER</small><h2>{mode==='pro'?'Pro AI':'AI Scanner'}</h2></div><span className={styles.demoTag}>DERIV DEMO · VIRTUAL USD ONLY</span></header>

  {mode==='chooser'&&<div className={styles.choiceGrid}>
   <button type="button" className={styles.entryChoice} onClick={()=>{setMode('entry');setScanOn(true);}}><span className={styles.artIcon}>⌕</span><strong>Entry Scanner</strong><small>Read the existing AI research and prepare its current contract.</small><span className={styles.choiceAction}>MARKET SCAN · BOT SETUP</span></button>
   <button type="button" className={styles.proChoice} onClick={()=>{setMode('pro');setScanOn(true);}}><span className={styles.artIcon}>✧</span><strong>Pro AI</strong><small>Set session limits and start the selected current strategy on Deriv Demo.</small><span className={styles.choiceAction}>AUTO TRADE · SESSION LIMITS</span></button>
  </div>}

  {mode==='entry'&&<section className={styles.entryPanel}>
   <div className={styles.actions}><button type="button" className={styles.back} onClick={()=>setMode('chooser')}>‹ Back to scanner options</button><span className={researchFresh?styles.freshTag:styles.waitTag}>{scannerLabel}</span></div>
   <div className={styles.entryContent}><div className={styles.entryArt}><span>⌕</span><strong>ENTRY SCANNER</strong><small>{strategy.name} · {market}</small></div>
    <div className={styles.entryData}><label className={styles.field}>AI strategy<select value={strategyId} onChange={event=>setStrategyId(event.target.value)}>{STRATEGIES.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
     <label className={styles.field}>Market<select value={market} onChange={event=>setMarket(event.target.value)}>{MARKETS.map(item=><option key={item} value={item}>Volatility {item.slice(2)} Index</option>)}</select></label>
     <div className={styles.signalCard}><small>EXISTING CONTRACT · READ ONLY</small><strong>{contract.label} · 1 tick · USD</strong><span>{signal?String(signal.decision||'Research ready'):'Waiting for the shared research snapshot.'}</span><p>{signal?String(signal.reason||'Read-only market research.'):scanOn?'Research feed refreshes every 30 seconds.':'Start the scanner to read the shared feed.'}</p></div>
     <button type="button" className={styles.start} onClick={()=>setScanOn(value=>!value)}>{scanOn?'PAUSE ENTRY SCAN':'RUN ENTRY SCAN'}</button><button type="button" className={styles.scanToggle} onClick={()=>setMode('pro')}>BOT SETUP → PRO AI</button>
    </div></div>
   <p className={styles.helper}>Entry Scanner reads the existing shared research feed. It does not submit orders. Pro AI starts a separate, explicitly authorized Deriv Demo run.</p>
  </section>}

  {mode==='pro'&&<>
   <div className={styles.actions}><button type="button" className={styles.back} onClick={()=>setMode('chooser')}>‹ Back to scanner options</button><button type="button" className={styles.scanToggle} onClick={()=>setScanOn(value=>!value)}>{scanOn?'PAUSE SCANNER':'START SCANNER'}</button></div>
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
     <button type="button" className={styles.start} disabled={!canStart} onClick={()=>void command('start')}>{pending?'SENDING…':'SCAN & START'}</button>
     {!bestValidatedEVCandidate&&<p className={styles.evRunStatus}>{millionReady?'No strategy has validated expected value for this exact contract and Demo quote. Pro AI will not auto-buy from the historical ranking.':`Waiting for the selected market’s 1M-tick scan (${millionSample.toLocaleString()} / 1,000,000).`}</p>}
     <button type="button" className={styles.stop} disabled={!canStop} onClick={()=>void command('stop')}>STOP PRO AI</button>
     <p className={styles.helper}>The server applies the existing AI gate, verifies the contract with Deriv, and observes the session stop loss and take profit. The displayed research rate is historical and does not predict a win.</p>
    </section>

    <section className={styles.scanner}>
     <div className={styles.sectionTitle}><span>02</span><div><small>{scannerLabel}</small><h3>Live AI scan</h3></div><i className={researchFresh?styles.live:styles.wait}/></div>
     <div className={styles.aiOrb} data-mode={sameBot?'trading':'scanning'} role="img" aria-label={sameBot?'Pro AI trading animation':'Pro AI scanning animation'}>
      <i className={styles.satellite}/><i className={styles.satelliteAlt}/>
      <span className={styles.core}>AI</span><strong>{sameBot?'TRADING':millionReady?'MONITORING':`SCANNING ${millionProgress}%`}</strong><small>{strategy.name} · {market}</small>
     </div>
     <div className={styles.millionCard}>
      <div className={styles.millionHeading}><strong>LAST 1M TICKS</strong><span>{millionTicks?.complete===true?'SCAN COMPLETE':'COLLECTING'}</span></div>
      <div className={styles.millionTrack} role="progressbar" aria-label="One million tick scan progress" aria-valuenow={millionProgress} aria-valuemin={0} aria-valuemax={100}><i style={{width:`${millionProgress}%`}}/></div>
      <p>{millionSample.toLocaleString()} / 1,000,000 distinct ticks · {market}</p>
      {bestHistorical&&<div className={styles.bestCandidate}><small>TOP HISTORICAL HIT-RATE · RESEARCH ONLY</small><strong>{String(bestHistorical.strategy||'—')}</strong><span>{(Number(bestHistorical.historicalHitRate)*100).toFixed(2)}% observed · {Number(bestHistorical.scored||0).toLocaleString()} scored observations</span></div>}
      <div className={styles.evStatus}><strong>BEST BY VALIDATED EXPECTED VALUE</strong><span>{Number(millionTicks?.validatedStrategyCount||0)} validated strategies available · no historical-only candidate can trigger a buy.</span></div>
      <small className={styles.millionNote}>A 1M-tick hit rate is research, not a calibrated win probability. Best-EV execution requires same-contract forward Demo validation, a fresh live quote, and the unchanged server-side gate.</small>
     </div>
     <p className={styles.scanState}>{signal?String(signal.decision||'Research ready'):'Waiting for the shared research snapshot.'}</p>
     <p className={styles.scanDetail}>{signal?String(signal.reason||'Read-only market research.'):scanOn?'Refreshing the research feed every 30 seconds.':'Start the scanner to read the shared feed.'}</p>
     <div className={styles.runState} role="status" aria-live="polite"><b>{sameBot?(run?.workerConnected?'DEMO WORKER VERIFIED':'RUN REQUESTED'):running?'ANOTHER BOT IS ACTIVE':controlsReady?'DEMO CONTROLS READY':'DEMO ACCESS CHECK'}</b><span>{sameBot?'Waiting for the existing contract signal and server-side eligibility check.':running?'Stop the active bot before selecting another.':status?.ok!==true?'Connect and select a verified Deriv Demo account.':status?.controlsEnabled!==true?'Demo execution is not enabled for this workspace.':message}</span></div>
     {run?.lastError&&sameBot&&<p className={styles.error}>Latest worker update: {run.lastError}</p>}
     <div className={styles.metrics}>
      <div><small>TRADES</small><strong>{progress?.tradesAttempted??0}</strong></div><div><small>WINS</small><strong>{progress?.wins??0}</strong></div><div><small>LOSSES</small><strong>{progress?.losses??0}</strong></div><div><small>VIRTUAL P/L</small><strong>{'$'+Number(progress?.netVirtualProfit||0).toFixed(2)}</strong></div>
     </div>
     <div className={styles.last}><span>OPEN / RECONCILING</span><strong>{progress?.pending??0}</strong><span>SETTLED</span><strong>{progress?.completed??0}</strong></div>
    </section>

    <aside className={styles.ledger}>
     <div className={styles.sectionTitle}><span>03</span><div><small>DERIV LEDGER</small><h3>Transactions</h3></div><button type="button" className={styles.refresh} onClick={()=>void refresh()}>↻</button></div>
     {!sameBot||!run?.activity?.length?<p className={styles.empty}>Verified contracts and settlements will appear here while this bot runs.</p>:<div className={styles.activity}>{run.activity.slice(0,10).map(item=><article key={item.id}>
      <header><strong>{item.contractType||item.signalKind}</strong><span data-state={item.status}>{item.status.replaceAll('_',' ').toUpperCase()}</span></header>
      <small>{item.marketSymbol} · {'$'+Number(item.stake).toFixed(2)} {item.currency} · {item.duration??1}{item.durationUnit||'t'}</small>
      <small>Contract {item.contractId||'awaiting confirmation'} · {time(item.createdAt)}</small>
      <small>Execution {duration(item.executionMs)}{item.pendingMs!==null?` · pending ${duration(item.pendingMs)}`:''}{item.profit!==null?` · P/L ${item.profit>=0?'+':''}$${Number(item.profit).toFixed(2)}`:''}</small>
     </article>)}</div>}
     <footer>{run?.latestContractId?`Latest settled contract · ${run.latestContractId}`:'Real-money execution disabled'}</footer>
    </aside>
   </div>
   <p className={styles.message} role="status">{message}</p>
  </>}
 </section>;
}
