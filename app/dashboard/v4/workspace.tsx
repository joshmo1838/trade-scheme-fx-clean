'use client';

import Link from 'next/link';
import {useEffect,useState} from 'react';
import {useRouter,useSearchParams} from 'next/navigation';
import NativeDerivBuilder from '@/app/builder/NativeDerivBuilder';
import {STRATEGIES} from '@/lib/quantum/strategies';
import type {CSSProperties} from 'react';
import QuantumLiveCharts from './QuantumLiveCharts';
import QuantumBotCatalog from './QuantumBotCatalog';
import LiveCandleChart from '@/app/components/LiveCandleChart';
import {modules,moduleTargets,type WorkspaceModule} from './registry';
import styles from './workspace.module.css';

// The top-level Blockly entry must load a supported strategy as well as its
// workspace. Regent Parity is the user's selected current strategy and matches
// the digits Even/Odd Blockly contract already shown in this workspace.
const DEFAULT_BLOCKLY_STRATEGY='regent-parity';

const themes:Record<string,{color:string;icon:string;description:string}>={
  'Bulk Trader':{color:'#22d3ee',icon:'▥',description:'Plan batch exposure'},
  'Premium AI Bots':{color:'#fbbf24',icon:'◇',description:'Build from blank Blockly blocks'},
  Speedbot:{color:'#fb7185',icon:'ϟ',description:'Live digit research'},
  'Manual Trader':{color:'#34d399',icon:'↗',description:'Manual paper practice'},
  'Apex Bot':{color:'#a78bfa',icon:'△',description:'Strict strategy research'},
  'Volt AI':{color:'#818cf8',icon:'✦',description:'Market intelligence'},
  'Hedging Tool':{color:'#2dd4bf',icon:'⇄',description:'Hedge scenarios'},
  'Quick Bot':{color:'#fb923c',icon:'ϟ',description:'Historical backtesting'},
  'Copy Trader':{color:'#f472b6',icon:'⧉',description:'Prototype workspace'},
  Automated:{color:'#60a5fa',icon:'◎',description:'Owner-controlled Deriv Demo'},
  'Analysis Tools':{color:'#38bdf8',icon:'▥',description:'Market scanner'},
  'Signal AI':{color:'#c084fc',icon:'✧',description:'Signal research'},
  Charts:{color:'#34d399',icon:'▥',description:'Public-market candles'},
  'Bot Builder':{color:'#22d3ee',icon:'▦',description:'Official Deriv Blockly'},
  'Free Bots':{color:'#60a5fa',icon:'◇',description:'Build from blank Blockly blocks'},
  'Auto AI':{color:'#a78bfa',icon:'✦',description:'Golden Rule validation'},
};

function ModuleArt({name}:{name:string}){
  const theme=themes[name]||themes['Volt AI'];
  return <div className={styles.moduleArt} style={{'--module-accent':theme.color} as CSSProperties} aria-hidden="true">
    <div className={styles.moduleOrbit}/><div className={styles.moduleOrbit}/>
    <div className={styles.moduleGlyph}>{theme.icon}</div>
    <div className={styles.moduleBars}>{Array.from({length:16},(_,i)=><i key={i} style={{height:20+(i*23)%70+'%',animationDelay:-i*.13+'s'}}/>)}</div>
  </div>;
}

function ToolLaunch({module}:{module:Exclude<WorkspaceModule,'Dashboard'|'Automated'|'Bot Builder'|'Charts'>}){
  const target=moduleTargets[module];
  const theme=themes[module]||themes['Volt AI'];
  const stateLabel=target.state==='prototype'?'Prototype':target.state==='research'?'Research tool':'Connected tool';
  return <section className={styles.targetCard} style={{'--module-accent':theme.color} as CSSProperties}>
    <ModuleArt name={module}/>
    <div className={styles.targetCopy}>
      <small>{stateLabel.toUpperCase()}</small>
      <h2>{target.title}</h2>
      <p>{target.detail}</p>
      <Link className={styles.targetButton} href={target.href}>Open {target.title} ↗</Link>
    </div>
  </section>;
}

export default function MasterWorkspace(){
  const router=useRouter();
  const searchParams=useSearchParams();
  const strategyId=searchParams.get('senfx_strategy');
  const selectedStrategy=STRATEGIES.find(item=>item.id===strategyId)||null;
  const [tab,setTab]=useState<WorkspaceModule>('Dashboard');
  const [orb,setOrb]=useState(false);
  useEffect(()=>{
    if(strategyId){setTab('Bot Builder');return;}
    if(searchParams.get('tool')==='builder'){
      setTab('Bot Builder');
      router.replace('/dashboard?senfx_strategy='+DEFAULT_BLOCKLY_STRATEGY);
    }
  },[strategyId,searchParams,router]);
  useEffect(()=>{const active=tab==='Bot Builder'||!!selectedStrategy;if(active)document.body.dataset.botBuilderFullscreen='true';else delete document.body.dataset.botBuilderFullscreen;return()=>{delete document.body.dataset.botBuilderFullscreen;};},[tab,selectedStrategy]);
  const theme=themes[tab]||themes['Volt AI'];
  return <div className={`${styles.shell} ${(tab==='Bot Builder'||selectedStrategy)?styles.builderFullscreen:''}`}>
    <nav className={styles.nav} aria-label="Trading tools">
      {modules.map(module=><button key={module} aria-pressed={tab===module} onClick={()=>{
        router.replace(module==='Bot Builder'?'/dashboard?senfx_strategy='+DEFAULT_BLOCKLY_STRATEGY:'/dashboard');
        setTab(module);
      }}>{module}</button>)}
    </nav>
    <div className={selectedStrategy?styles.builderLayout:styles.layout}>
      <section className={styles.main} key={tab}>
        {!selectedStrategy&&<header><small>TRADE SCHEME FX / 4.0 WORKSPACE</small><h1>{tab}</h1></header>}
        {selectedStrategy&&<NativeDerivBuilder embedded fullscreen key={selectedStrategy.id} onBack={()=>{router.replace('/dashboard');setTab('Premium AI Bots');}}/>}
        {!selectedStrategy&&tab!=='Dashboard'&&tab!=='Bot Builder'&&<div className={styles.moduleHeader} style={{'--module-accent':theme.color} as CSSProperties}>
          <ModuleArt name={tab}/><div><small>TRADE SCHEME FX · TOOL WORKSPACE</small><h2>{tab}</h2><p>{theme.description}</p></div>
        </div>}

        {!selectedStrategy&&tab==='Dashboard'&&<>
          <div className={styles.hero}>
            <div className={styles.wave} aria-hidden="true"/><div className={styles.waveTwo} aria-hidden="true"/>
            <div className={styles.marketArt} aria-hidden="true">{Array.from({length:32},(_,i)=><i key={i} className={i%5===1||i%5===2?styles.down:styles.up} style={{left:`${i*3.2}%`,bottom:`${18+i*1.35+Math.sin(i*.65)*15}%`,height:`${18+(i*17)%48}px`,animationDelay:`${-i*.23}s`}}/>)}</div>
            <div className={styles.floor} aria-hidden="true"/>
            <h2>Your 17-tool workspace</h2>
            <p>Open the existing research tools, the pinned Blockly editor, and the current 4.0 strategy bots.</p>
          </div>
          <div className={`${styles.grid} ${styles.launchGrid}`}>
            {(['Bulk Trader','Premium AI Bots','Speedbot','Manual Trader'] as const).map(module=>{
              const target=moduleTargets[module];
              return <button key={module} className={styles.launchCard} style={{'--module-accent':themes[module].color} as CSSProperties} onClick={()=>setTab(module)}>
                <ModuleArt name={module}/><strong>{module} ↗</strong><small>{target.title}</small>
              </button>;
            })}
          </div>
        </>}

        {!selectedStrategy&&tab==='Bot Builder'&&<>
          <p className={styles.muted}>Open a current 4.0 bot here while your workspace tabs and verified Deriv Demo balance remain visible.</p>
          <NativeDerivBuilder embedded fullscreen onBack={()=>setTab('Dashboard')}/>
        </>}

        {!selectedStrategy&&tab==='Premium AI Bots'&&<QuantumBotCatalog premium/>}
        {!selectedStrategy&&tab==='Free Bots'&&<QuantumBotCatalog/>}

        {!selectedStrategy&&tab==='Automated'&&<><QuantumBotCatalog/><QuantumLiveCharts/></>}
        {!selectedStrategy&&tab==='Charts'&&<><div className={styles.chartFrame}><LiveCandleChart embedded/></div><QuantumLiveCharts/></>}
        {!selectedStrategy&&tab!=='Dashboard'&&tab!=='Bot Builder'&&tab!=='Automated'&&tab!=='Charts'&&tab!=='Premium AI Bots'&&tab!=='Free Bots'&&<ToolLaunch module={tab}/>}
      </section>
      {!selectedStrategy&&<aside className={styles.side}>
        <h3>Session</h3><p>Current 4.0 strategy references are available in the bot library and Deriv Blockly. Demo execution remains separate.</p>
        <Link href="/bot-library">Open current 4.0 bot library</Link>
        <Link href="/strategy-library">Open 100 Strategy Research Library</Link>
        <p className={styles.sideSafety}>Real-money trading is disabled. Research tools do not place orders.</p>
      </aside>}
    </div>
    {orb&&<div className={styles.assistant}><h3>AI Market Scanner</h3><p>Research and public-market indicators.</p><Link href="/ai-scanner">Open market analysis ↗</Link><button onClick={()=>setOrb(false)}>Close</button></div>}
    <button className={styles.orb} aria-label="Open AI scanner" aria-expanded={orb} onClick={()=>setOrb(value=>!value)}><span className={styles.aiOrbit}/><span className={styles.aiOrbit}/><span className={styles.aiCenter}>✦<small>AI</small></span></button>
  </div>;
}
