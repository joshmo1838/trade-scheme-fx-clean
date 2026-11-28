import Link from 'next/link';
import type { Metadata } from "next";
import QuantumBotCatalog from '@/app/dashboard/v4/QuantumBotCatalog';

export const metadata: Metadata = { title: "New Blockly Workspace | Trade Scheme FX" };

export default function CurrentBotLibrary(){
  return <main className="appShell">
    <header className="dashNav">
      <Link className="brand" href="/">TRADE SCHEME <span>FX</span></Link>
      <Link className="button secondary small" href="/dashboard">Dashboard</Link>
    </header>
    <section className="dashContent" style={{maxWidth:1500}}>
      <p className="eyebrow">TRADE SCHEME FX · CLEAN WORKSPACE</p>
      <h1>Start building again</h1>
      <p className="muted">The previous bot catalog and saved bot records have been cleared. Customer accounts and Deriv connections are preserved.</p>
      <QuantumBotCatalog/>
      <p className="disclaimer">The new Blockly workspace starts blank. Real-money execution remains disabled.</p>
    </section>
  </main>;
}
