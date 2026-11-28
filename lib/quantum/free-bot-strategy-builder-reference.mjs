const escapeXml = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');

export function createStrategyReferenceXml(strategy) {
  const label = `4.0 FREE BOT DIGITS STRATEGY — ${strategy.name}\nR_25 · 1 tick · USD\nInitial: 2 odd → Even; 2 even → Odd; last digit ≤3 → Over 4; last digit ≥6 → Under 5.\nAfter a loss, mode 1: last digit ≤4 → Under 5; ≥5 → Over 4.\nRisk: base $0.50, 2× recovery, $10 take profit, $50 session stop loss.\nRESEARCH / DEMO RULES ONLY`;
  return `<xml xmlns="https://developers.google.com/blockly/xml"><block type="text_print" id="senfx-reference-${escapeXml(strategy.id)}" x="24" y="24"><value name="TEXT"><block type="text"><field name="TEXT">${escapeXml(label)}</field></block></value></block></xml>`;
}

export function createStrategyBootstrap(strategies) {
  const catalog = strategies.map(({id,name,model,rule})=>({id,name,model,rule}));
  const source = [
    '(() => {',
    `  const catalog = ${JSON.stringify(catalog).replaceAll('</', '<\\/')};`,
    "  const params = new URLSearchParams(window.location.search);",
    "  const strategyId = params.get('senfx_scope') === 'free' ? params.get('senfx_strategy') : null;",
    '  // TSFX_SESSION_RISK_BLOCK_V1: all risk controls live inside the Blockly stack.',
    '  const strategy = catalog.find(item => item.id === strategyId);',
    '  let attempts = 0;',
    '  const mount = () => {',
    '    const workspace = window.Blockly && window.Blockly.derivWorkspace;',
    '    if (!workspace) { if (++attempts < 120) window.setTimeout(mount,250); return; }',
    '    if (!strategy) { for (const block of workspace.getAllBlocks(false).reverse()) { if (block.workspace) block.dispose(false); } workspace.render(); return; }',
    "    const root = workspace.getTopBlocks(false).find(block => block.type === 'trade_definition');",
    '    if (!root || !window.Blockly.FieldDropdown) { if (++attempts < 120) window.setTimeout(mount,250); return; }',
    '    if (!window.Blockly.Blocks.tsfx_strategy_rule) {',
    '      window.Blockly.Blocks.tsfx_strategy_rule = { init() {',
    "        this.appendDummyInput().appendField('Free bot strategy').appendField(new window.Blockly.FieldDropdown(catalog.map(item => [item.name,item.id])), 'STRATEGY');",
    "        this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(210); this.setTooltip('Bot identity for the shared free-bot Digits strategy.');",
    '      }};',
    '      window.Blockly.JavaScript.javascriptGenerator.forBlock.tsfx_strategy_rule = () => "";',
    '    }',
    '    if (!window.Blockly.Blocks.tsfx_session_risk) {',
    '      window.Blockly.Blocks.tsfx_session_risk = { init() {',
    '        this.appendDummyInput().appendField("Stake (USD)").appendField(new window.Blockly.FieldNumber(0.5,0.35,1000,0.01),"STAKE").appendField("Martingale ×").appendField(new window.Blockly.FieldNumber(2,1,10,0.1),"MARTINGALE");',
    '        this.appendDummyInput().appendField("Take profit (USD)").appendField(new window.Blockly.FieldNumber(10,0.01,1000,0.01),"TAKE_PROFIT").appendField("Session stop loss (USD)").appendField(new window.Blockly.FieldNumber(50,0.35,1000,0.01),"STOP_LOSS");',
    '        this.appendDummyInput().appendField("Recovery strategy").appendField(new window.Blockly.FieldDropdown([["1 · range continuation","1"],["2 · parity continuation","2"],["3 · range reversal","3"]]),"RECOVERY_MODE").appendField("Confirm digits").appendField(new window.Blockly.FieldNumber(2,1,3,1),"RECOVERY_DIGITS");',
    '        this.appendDummyInput().appendField(new window.Blockly.FieldCheckbox("FALSE"),"DEMO_AUTHORIZED").appendField("Virtual Demo only");',
    '        this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(15);',
    '        this.setTooltip("Blockly risk controls for all free bots. The server must enforce the $50 session stop before each new stake; martingale cannot exceed the remaining loss budget.");',
    '      }};',
    '      window.Blockly.JavaScript.javascriptGenerator.forBlock.tsfx_session_risk = () => "";',
    '    }',
    '    const addToInitialization = block => { const stack=root.getBlocksInStatement("INITIALIZATION")||[]; const last=stack[stack.length-1]; if(last?.nextConnection?.isConnected()) last.nextConnection.connect(block.previousConnection); else root.getInput("INITIALIZATION")?.connection?.connect(block.previousConnection); };',
    '    let rule=workspace.getAllBlocks(false).find(block=>block.type==="tsfx_strategy_rule");',
    '    if(!rule){rule=workspace.newBlock("tsfx_strategy_rule");rule.initSvg();addToInitialization(rule);rule.render();}',
    '    if(strategy){rule.setFieldValue(strategy.id,"STRATEGY");rule.setCommentText("Shared Digits rules applied across all free bots.\\nInitial: two odd digits → DIGITEVEN; two even digits → DIGITODD; last digit ≤3 → DIGITOVER 4; last digit ≥6 → DIGITUNDER 5. Otherwise skip.\\nAfter a loss, default recovery mode 1: last digit ≤4 → DIGITUNDER 5; last digit ≥5 → DIGITOVER 4. Modes 2 and 3 are selectable in the Blockly risk block.\\nThe server keeps the session stop loss as a hard limit.");}',
    '    let risk=workspace.getAllBlocks(false).find(block=>block.type==="tsfx_session_risk");',
    '    if(!risk){risk=workspace.newBlock("tsfx_session_risk");risk.initSvg();addToInitialization(risk);risk.render();}',
    '    let syncCount=0; let timer=null; let busy=false;',
    '    const num=(block,name)=>{const v=Number(block?.getFieldValue?.(name));return Number.isFinite(v)?v:null;};',
    '    const queue=()=>{if(timer||syncCount>=120)return;syncCount++;timer=setTimeout(()=>{timer=null;sync();},250);};',
    '    const opts=field=>{try{return field?.getOptions?.(false)||[];}catch{return[];}};',
    '    const choose=(field,needle)=>{const match=opts(field).find(item=>String(item[0]).toLowerCase().includes(needle)||String(item[1]).toLowerCase()===needle);if(match&&field.getValue()!==String(match[1])){field.setValue(String(match[1]));return true;}return false;};',
    '    const sync=()=>{if(busy||workspace.isDragging?.())return;busy=true;try{',
    '      const blocks=workspace.getAllBlocks(false); const market=blocks.find(b=>b.type==="trade_definition_market");',
    '      const trade=blocks.find(b=>b.type==="trade_definition_tradetype"); const options=blocks.find(b=>b.type==="trade_definition_tradeoptions");',
    '      if(!market||!trade||!options||!risk.workspace){queue();return;}',
    '      if(choose(market.getField("MARKET_LIST"),"synthetic")||choose(market.getField("SUBMARKET_LIST"),"random")||choose(market.getField("SYMBOL_LIST"),"r_25")){queue();return;}',
    '      if(choose(trade.getField("TRADETYPECAT_LIST"),"digits")||choose(trade.getField("TRADETYPE_LIST"),"evenodd")){queue();return;}',
    '      const contract=blocks.find(b=>b.type==="trade_definition_contracttype"); if(contract&&choose(contract.getField("TYPE_LIST"),"both")){queue();return;}',
    '      choose(options.getField("DURATIONTYPE_LIST"),"tick");',
    '      const duration=options.getInputTargetBlock("DURATION"); if(duration&&Number(duration.getFieldValue("NUM"))!==1)duration.setFieldValue("1","NUM");',
    '      const amount=options.getInputTargetBlock("AMOUNT"); if(amount&&Number(amount.getFieldValue("NUM"))!==num(risk,"STAKE"))amount.setFieldValue(String(num(risk,"STAKE")||0.5),"NUM");',
    '      rule=blocks.find(b=>b.type==="tsfx_strategy_rule")||rule; risk=blocks.find(b=>b.type==="tsfx_session_risk")||risk;',
    '      syncCount=0; workspace.__tsfxFreeBotDigitsReady=true; workspace.render();',
    '    }catch(error){console.warn("Free bot Blockly setup pending",error);queue();}finally{busy=false;}};',
    '    if(!workspace.__tsfxFreeBotDigitsListener){workspace.__tsfxFreeBotDigitsListener=true;workspace.addChangeListener(()=>{if(!busy){syncCount=0;queue();}});}',
    '    sync();',
    '  }; mount();',
    '})();',
  ].join('\n');
  return `<script>${source}</script>`;
}
