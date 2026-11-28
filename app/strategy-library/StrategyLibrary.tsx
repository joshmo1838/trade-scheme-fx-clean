import Link from 'next/link';

export default function StrategyLibrary(){
  return <main style={{minHeight:'100vh',background:'#030a16',color:'#e6f1ff',padding:'24px',fontFamily:'system-ui,sans-serif'}}>
    <div style={{maxWidth:1100,margin:'0 auto'}}>
      <header style={{border:'1px solid #28506d',borderRadius:16,padding:24,background:'linear-gradient(145deg,#12263ce8,#071322)'}}>
        <small style={{color:'#8ba9cc'}}>TRADE SCHEME FX · CLEAN WORKSPACE</small>
        <h1 style={{margin:'8px 0',fontSize:'clamp(26px,4vw,42px)'}}>Strategy library cleared</h1>
        <p>Old strategy candidates and saved bot records have been cleared. Customer accounts and Deriv connections remain connected.</p>
        <strong style={{display:'inline-block',padding:'8px 12px',border:'1px solid #22d3ee',borderRadius:8,color:'#a5f3fc'}}>NEW BLOCKLY WORKSPACE · REAL-MONEY EXECUTION DISABLED</strong>
      </header>
      <section style={{marginTop:18,border:'1px solid #28506d',borderRadius:12,padding:20,background:'#0b1728'}}>
        <h2>Build from a blank workspace</h2>
        <p>Open Deriv Blockly to create your next bot.</p>
        <Link href="/builder" style={{display:'inline-block',padding:'10px 14px',borderRadius:8,background:'#0891b2',color:'#fff',fontWeight:700,textDecoration:'none'}}>OPEN BLOCKLY</Link>
      </section>
    </div>
  </main>;
}
