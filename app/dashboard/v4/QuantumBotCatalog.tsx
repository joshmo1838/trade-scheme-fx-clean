'use client';

import Link from 'next/link';
import {STRATEGIES} from '@/lib/quantum/strategies';
import styles from './workspace.module.css';

type Props={premium?:boolean};

const tiers:Record<string,'PREMIUM BOT'|'FREE BOT'|'QUICK BOT'>={
  'nexus-flow':'PREMIUM BOT',
  'volt-sprint':'PREMIUM BOT',
  'apex-signal':'PREMIUM BOT',
  'prism-range':'PREMIUM BOT',
  'straddle-shift':'PREMIUM BOT',
  'pulse-rhythm':'FREE BOT',
  'vertex-digits':'QUICK BOT',
  'quantum-edge-ai':'QUICK BOT',
};

const descriptions:Record<string,string>={
  'nexus-flow':'Premium automated trading bot with advanced algorithms.',
  'volt-sprint':'Premium automated trading bot with advanced algorithms.',
  'apex-signal':'Premium automated trading bot with advanced algorithms.',
  'prism-range':'Premium automated trading bot with advanced algorithms.',
  'straddle-shift':'Premium automated trading bot with advanced algorithms.',
  'pulse-rhythm':'Automate your trades with this efficient bot strategy.',
  'vertex-digits':'Extreme-digit Over/Under strategy for the Volatility 100 Index with recovery and risk controls.',
  'quantum-edge-ai':'Ready-made Quick Bot strategy with trade parameters, analysis, recovery, and risk controls.',
};

export default function QuantumBotCatalog({premium=false}:Props){
  const bots=STRATEGIES.slice(0,8);
  return <section className={styles.quantumCatalog} aria-label={premium?'Premium AI Bots':'Free Bots and Quick Bots'}>
    <div className={styles.quantumCatalogHead}>
      <div><small>TRADE SCHEME FX · BOT BUILDER</small><h2>{premium?'Premium AI Bots':'Free Bots'}</h2></div>
      <span>{bots.length} BOTS</span>
    </div>
    <p className={styles.quantumCatalogNote}>Load a bot to open its Deriv Blockly workspace with the trade parameters shown in your video.</p>
    <div className={styles.quantumBotGrid}>
      {bots.map((bot,index)=>{
        const tier=tiers[bot.id]||'QUICK BOT';
        return <article key={bot.id} className={styles.quantumBotCard} data-tier={tier.toLowerCase().replaceAll(' ','-')} style={{'--bot-accent':bot.color} as React.CSSProperties}>
          <small className={styles.quantumBotTier}>{tier}</small>
          <h3>{bot.name}</h3>
          <p>{descriptions[bot.id]||bot.rule}</p>
          <Link className={styles.quantumBotLoad} href={tier==='FREE BOT'?'/builder/free?senfx_strategy='+encodeURIComponent(bot.id):'/dashboard?senfx_strategy='+encodeURIComponent(bot.id)}>
            <span>LOAD BOT</span><span aria-hidden="true">⇩</span>
          </Link>
        </article>;
      })}
    </div>
  </section>;
}
