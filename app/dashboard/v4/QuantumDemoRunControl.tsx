'use client';
import {useCallback,useEffect,useState} from 'react';

type Props={botId:string;botName:string};
type CandidateEvent={id:string;signalKind:string;signalScore:number|null;sampleSize:number|null;marketSymbol:string;contract:Record<string,unknown>;currency:string;stake:number|null;askPrice:number|null;payout:number|null;quoteSpot:number|null;quoteDateStart:number|null;quoteLongcode:string|null;proposalId:string|null;quoteReceivedAt:string|null;quoteSpotTime:number|null;breakEvenProbability:number|null;quoteAwareStatus:string;decision:string;tradeReason:string|null;skipReason:string|null;settlement:string|null;netProfit:number|null;settledAt:string|null;createdAt:string};
type Status={ok:boolean;controlsEnabled?:boolean;code?:string;run?:{
 desiredState:string;observedState:string;version:number;botId:string;stake:number;
 sessionStopLoss:number;sessionTakeProfit:number;workerConnected:boolean;lastError:string|null;
 progress:{tradesAttempted:number;pending:number;pendingContracts?:Array<{contractId:string|null;marketSymbol:string;stake:number;currency:string;openedAt:string|null}>;completed:number;wins:number;losses:number;netVirtualProfit:number;latestContractId:string|null;candidateEvents?:CandidateEvent[]}|null;
 restartCooldownSeconds:number;
}|null};
const API='/api/deriv/demo/v4/bots/control';

export default function QuantumDemoRunControl({botId,botName}:Props){
 const [status,setStatus]=useState<Status|null>(null);
 const [stake,setStake]=useState('');
 const [stopLoss,setStopLoss]=useState('');
 const [takeProfit,setTakeProfit]=useState('');
 const [approved,setApproved]=useState(false);
 const [pending,setPending]=useState(false);
 const [note,setNote]=useState('Choose a virtual stake and both session limits before Run.');
 const refresh=useCallback(async()=>{
  try{const response=await fetch(API,{credentials:'same-origin',cache:'no-store'});const data:Status=await response.json();setStatus(data);if(!response.ok)setNote(data.code||'Demo control unavailable');}
  catch{setStatus(null);setNote('Could not read the current Demo run status.');}
 },[]);
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),4000);return()=>clearInterval(timer);},[refresh]);
 const running=status?.run?.desiredState==='running';
 const sameBot=running&&status?.run?.botId===botId;
 const moneyOk=(value:string)=>/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(value)&&Number.isFinite(Number(value))&&Number(value)>0&&Number.isSafeInteger(Math.round(Number(value)*100));
 const valid=moneyOk(stake)&&moneyOk(stopLoss)&&moneyOk(takeProfit)&&Number(stake)<=Number(stopLoss)&&approved;
 const canRun=!!status?.ok&&!!status.controlsEnabled&&!running&&valid&&!pending&&Number(status.run?.restartCooldownSeconds||0)===0;
 const canStop=!!status?.ok&&running&&!pending;
 async function command(action:'start'|'stop'){
  if(action==='start'&&!canRun||action==='stop'&&!canStop)return;
  setPending(true);
  try{
   const response=await fetch(API,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,botId,stake,sessionStopLoss:stopLoss,sessionTakeProfit:takeProfit,expectedVersion:status?.run?.version??0,confirmVirtualDemoAutomation:action==='start'&&approved})});
   const data=await response.json().catch(()=>({code:'INVALID_SERVER_RESPONSE'}));
   setNote(!response.ok?'Run rejected: '+String(data.code||'SERVER_ERROR'):action==='stop'?'Stop confirmed. Any already submitted contract still needs settlement reconciliation.':'Run requested. Wait for the verified worker status and settlement record.');
   if(response.ok&&action==='start')setApproved(false);
   await refresh();
  }catch{setNote('Could not confirm that command. Check the broker ledger before retrying.');}
  finally{setPending(false);}
 }
 const progress=sameBot?status?.run?.progress:null;
 const blocked=!status?'Checking signed-in Demo access…':!status.ok?'Sign in and connect the Deriv Demo account through Trade Scheme to use this control.':!status.controlsEnabled?'4.0 Demo execution is not enabled on the server.':running?(sameBot?(status?.run?.workerConnected?'Worker lease verified; watching for an eligible contract.':'Run requested; waiting for the worker lease.'):'Another bot is using this Demo account. Stop it before starting this bot.'):!moneyOk(stake)?'Enter a positive virtual USD stake.':!moneyOk(stopLoss)||Number(stake)>Number(stopLoss)?'Set a session stop loss at least as large as the stake.':!moneyOk(takeProfit)?'Set a positive session take profit.':!approved?'Confirm virtual-funds Demo authorization to enable Run.':'Ready to run this current 4.0 strategy on the selected Demo account.';
 return <section aria-label={`${botName} Deriv Demo run controls`} style={{marginTop:16,padding:16,border:'1px solid #38506c',borderRadius:12,background:'#0c1828',color:'#e2e8f0'}}>
  <small style={{color:'#67e8f9',fontWeight:700}}>DERIV DEMO · CURRENT 4.0 BOT · VIRTUAL USD ONLY</small>
  <h3 style={{margin:'8px 0'}}>{botName} Run settings</h3>
  <p style={{margin:'0 0 14px',color:'#b7c8da',fontSize:14,lineHeight:1.5}}>On a phone, enter your stake and limits here. The small boxes in the Blockly preview do not control this Demo run.</p>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,220px),1fr))',gap:12}}>
   <label style={{display:'grid',gap:6,fontSize:14}}>Stake per contract (USD)<input aria-label="Virtual stake" inputMode="decimal" value={stake} disabled={running||pending} onChange={e=>setStake(e.target.value)} style={{display:'block',width:'100%',minHeight:48,boxSizing:'border-box',padding:'12px',fontSize:16,borderRadius:8,touchAction:'manipulation'}}/></label>
   <label style={{display:'grid',gap:6,fontSize:14}}>Session stop loss (USD)<input aria-label="Session stop loss" inputMode="decimal" value={stopLoss} disabled={running||pending} onChange={e=>setStopLoss(e.target.value)} style={{display:'block',width:'100%',minHeight:48,boxSizing:'border-box',padding:'12px',fontSize:16,borderRadius:8,touchAction:'manipulation'}}/></label>
   <label style={{display:'grid',gap:6,fontSize:14}}>Session take profit (USD)<input aria-label="Session take profit" inputMode="decimal" value={takeProfit} disabled={running||pending} onChange={e=>setTakeProfit(e.target.value)} style={{display:'block',width:'100%',minHeight:48,boxSizing:'border-box',padding:'12px',fontSize:16,borderRadius:8,touchAction:'manipulation'}}/></label>
  </div>
  <label style={{display:'flex',gap:12,alignItems:'flex-start',margin:'14px 0',padding:10,border:'1px solid #38506c',borderRadius:10,fontSize:14,lineHeight:1.5,cursor:'pointer',touchAction:'manipulation'}}><input type="checkbox" checked={approved} disabled={running||pending} onChange={e=>setApproved(e.target.checked)} style={{width:26,height:26,minWidth:26,minHeight:26,margin:0,flexShrink:0,accentColor:'#22d3ee'}}/><span>I authorize this bot to submit Deriv virtual Demo orders at the stake and session limits above. Real-money execution is disabled.</span></label>
  <p role="status" aria-live="polite"><strong>{sameBot&&status?.run?.workerConnected?'DEMO WORKER VERIFIED':running?'DEMO RUN ACTIVE':canRun?'READY TO RUN':'RUN CHECK'}</strong> · {blocked}{status?.run?.lastError?` Last worker result: ${status.run.lastError}`:''}</p>
  <div style={{display:'flex',gap:10,flexWrap:'wrap'}}><button type="button" aria-label={`RUN AI BOT for ${botName}`} disabled={!canRun} onClick={()=>void command('start')} style={{minHeight:48,minWidth:160,padding:'12px 16px',fontSize:14,touchAction:'manipulation'}}>RUN AI BOT</button><button type="button" disabled={!canStop} onClick={()=>void command('stop')} style={{minHeight:48,padding:'12px 16px',fontSize:14,touchAction:'manipulation'}}>Stop / Emergency Stop</button><button type="button" disabled={pending} onClick={()=>void refresh()} style={{minHeight:48,padding:'12px 16px',fontSize:14,touchAction:'manipulation'}}>Refresh status</button></div>
  {progress&&<div style={{marginTop:12}}><p><strong>Settled Demo performance:</strong> {progress.completed} · wins/losses: {progress.wins}/{progress.losses} · net P/L: ${Number(progress.netVirtualProfit).toFixed(2)}</p><p>Pending or reconciling: {progress.pending} · attempted: {progress.tradesAttempted}</p>{progress.pendingContracts?.map((contract,index)=><p key={`${contract.contractId||'pending'}-${index}`}><strong>Pending contract:</strong> {contract.contractId||'Awaiting ID'} · {contract.marketSymbol} · ${Number(contract.stake).toFixed(2)} {contract.currency}</p>)}{progress.latestContractId&&<p>Latest settled Deriv contract ID: {progress.latestContractId}</p>}
   {!!progress.candidateEvents?.length&&<section aria-label="Recent Demo candidate decisions" style={{marginTop:14,paddingTop:12,borderTop:'1px solid #38506c'}}><h4 style={{margin:'0 0 8px'}}>Recent candidate decisions</h4><small>Quote break-even is shadow-only and not validated against this signal score. Performance above includes settled Demo contracts only.</small>
    {progress.candidateEvents.map(event=><article key={event.id} style={{marginTop:10,padding:10,border:'1px solid #38506c',borderRadius:8}}>
     <strong>{event.decision==='TRADED'?'Why traded':'Why skipped'}:</strong> {event.decision==='TRADED'?event.tradeReason||'Passed the verified Demo purchase checks.':event.skipReason||'Candidate did not reach purchase.'}
     <div style={{fontSize:13,lineHeight:1.6,marginTop:4}}>{event.marketSymbol} · {String(event.contract.contract_type||'contract')} · {String(event.contract.duration??'—')} {String(event.contract.duration_unit||'')} · {event.signalKind} · score {event.signalScore===null?'unavailable':`${event.signalScore}%`}{event.sampleSize===null?'':` (${event.sampleSize} observations)`} · quote-aware: {event.quoteAwareStatus.replaceAll('_',' ').toLowerCase()}</div>
     <div style={{fontSize:13,lineHeight:1.6}}>Ask ${event.askPrice===null?'—':event.askPrice.toFixed(2)} · payout ${event.payout===null?'—':event.payout.toFixed(2)} · break-even {event.breakEvenProbability===null?'—':`${(event.breakEvenProbability*100).toFixed(2)}%`} · {event.currency}</div>
     {event.quoteSpot!==null&&<div style={{fontSize:13,lineHeight:1.6}}>Quoted spot {event.quoteSpot} · quote time {event.quoteSpotTime?new Date(event.quoteSpotTime*1000).toLocaleTimeString(): '—'} · proposal {event.proposalId||'unavailable'}</div>}
     {event.settlement&&<div style={{fontSize:13,lineHeight:1.6}}>Settlement: {event.settlement} · net {event.netProfit===null?'pending':`${event.netProfit>=0?'+':''}$${event.netProfit.toFixed(2)}`}</div>}
    </article>)}
   </section>}
  </div>}
  <p role="status">{note}</p><small>A confirmed open Demo contract can remain pending while the bot places one additional trade, within the session loss limit. An uncertain purchase or reserved order still blocks new buys until reconciliation.</small>
 </section>;
}
