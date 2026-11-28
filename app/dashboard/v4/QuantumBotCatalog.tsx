'use client';

import Link from 'next/link';
import styles from './workspace.module.css';

type Props={premium?:boolean};

export default function QuantumBotCatalog({premium=false}:Props){
  return <section className={styles.quantumCatalog} aria-label="Fresh Blockly workspace">
    <div className={styles.quantumCatalogHead}>
      <div><small>TRADE SCHEME FX · CLEAN WORKSPACE</small><h2>{premium?'Premium AI Bots':'Blockly Bot Workspace'}</h2></div>
      <span>READY TO BUILD</span>
    </div>
    <p className={styles.quantumCatalogNote}>The old bot catalog and Blockly strategies have been cleared. Your customer accounts and Deriv connections remain in place.</p>
    <div className={styles.quantumBotGrid}>
      <article className={styles.quantumBotCard}>
        <small>NEW BOT</small>
        <h3>Start with a blank workspace</h3>
        <p>Open the official Deriv Blockly editor and add blocks for a new bot.</p>
        <Link href={premium?'/builder':'/builder/free'}>OPEN BLOCKLY WORKSPACE</Link>
      </article>
    </div>
  </section>;
}
