/**
 * Pure fail-closed Deriv virtual Demo broker checks.
 * No network calls, credentials, database access or broker orders.
 */
const USD="USD";
export const MIN_WORKER_SAMPLE=32;
export const MAX_PUBLIC_TICK_AGE_MS=10000;
export const MAX_QUOTE_AGE_MS=15000;
export function validVirtualStake(stake){
 return typeof stake==="number"&&Number.isFinite(stake)&&stake>0&&
  Number.isSafeInteger(Math.round(stake*100))&&
  Math.abs(stake*100-Math.round(stake*100))<0.000001;
}

export function isVerifiedDemoAccount(record,selectedAccountId,stake=1,currency=USD){
 if(!record||typeof record!=="object")return false;
 const type=String(record.account_type||"").toLowerCase();
 const status=String(record.status||"").toLowerCase();
 const balance=Number(record.balance);
 return validVirtualStake(stake)&&type==="demo"&&status==="active"&&
   record.account_id===selectedAccountId&&
   record.currency===currency&&
   Number.isFinite(balance)&&balance>=stake;
}
export function isFreshPublicTick(tick,now=Date.now()){
 if(!tick||typeof tick!=="object")return false;
 const epochMs=Number(tick.epoch)*1000;
 return Number.isSafeInteger(tick.epoch)&&
  Number.isFinite(tick.price)&&tick.price>0&&
  Number.isInteger(tick.digit)&&tick.digit>=0&&tick.digit<=9&&
  Number.isFinite(now)&&epochMs<=now&&now-epochMs<=MAX_PUBLIC_TICK_AGE_MS;
}
export function validBrokerProposal(quote,stake=1,expected={}){
 const ask=Number(quote?.ask_price);
 const payout=Number(quote?.payout);
 const id=quote?.id;
 return validVirtualStake(stake)&&
  typeof id==="string"&&/^[A-Za-z0-9_-]{32,128}$/.test(id)&&
  Number.isFinite(ask)&&ask>0&&ask<=stake&&
  Number.isFinite(payout)&&payout>0&&
  typeof quote?.longcode==="string"&&quote.longcode.length>3&&quote.longcode.length<=500&&
  (!expected.market||!quote.underlying_symbol||quote.underlying_symbol===expected.market)&&
  (!expected.currency||!quote.currency||quote.currency===expected.currency)&&
  (!expected.contractType||!quote.contract_type||quote.contract_type===expected.contractType)&&
  (!expected.multiplier||quote.multiplier===undefined||Number(quote.multiplier)===expected.multiplier)&&
  (expected.stopLoss===undefined||Number(quote?.contract_details?.limit_order?.stop_loss?.order_amount)===expected.stopLoss)&&
  (expected.takeProfit===undefined||Number(quote?.contract_details?.limit_order?.take_profit?.order_amount)===expected.takeProfit);
}
export function verifiedBuyResponse(message,expectedAmount){
 const v=message?.buy;
 if(!v||typeof v!=="object")return null;
 const contractId=String(v.contract_id||"");
 const buyTransactionId=String(v.transaction_id||"");
 const buyPrice=Number(v.buy_price);
 if(!/^[A-Za-z0-9_-]{3,100}$/.test(contractId)||
  !/^[A-Za-z0-9_-]{3,100}$/.test(buyTransactionId)||
  !validVirtualStake(expectedAmount)||!Number.isFinite(buyPrice)||
  buyPrice<=0||buyPrice>expectedAmount)return null;
 return Object.freeze({contractId,buyTransactionId,buyPrice});
}
export function verifiedFinalContract(contract,expected){
 if(!contract||!expected)return null;
 const contractId=String(contract.contract_id||"");
 if(contractId!==String(expected.contractId))return null;
 const status=String(contract.status||"").toLowerCase();
 const terminal=status==="won"||status==="lost"||status==="sold"||contract.is_sold===1||contract.is_sold===true;
 if(!terminal)return null;
 const buy=Number(contract.buy_price),profit=Number(contract.profit);
 const rawSell=contract.sell_price;
 const explicitSell=rawSell===null||rawSell===undefined||rawSell===""?NaN:Number(rawSell);
 const payout=contract.payout===null||contract.payout===undefined||contract.payout===""?NaN:Number(contract.payout);
 if(!validVirtualStake(expected.stake)||!Number.isFinite(buy)||buy<=0||buy>expected.stake||
    !Number.isFinite(profit))return null;
 // Deriv may omit sell_price on expiry. Prefer its final payout when it agrees
 // with final profit; otherwise use buy_price + final profit for won/lost only.
 let sell=NaN;
 if(Number.isFinite(explicitSell)&&explicitSell>=0&&Math.abs((explicitSell-buy)-profit)<=0.02){
  sell=explicitSell;
 }else if((status==="won"||status==="lost")&&Number.isFinite(payout)&&payout>=0&&Math.abs((payout-buy)-profit)<=0.02){
  sell=payout;
 }else if((status==="won"||status==="lost")&&Number.isFinite(buy+profit)&&buy+profit>=0&&
   ((status==="won"&&profit>0)||(status==="lost"&&profit<=0))){
  sell=buy+profit;
 }
 if(!Number.isFinite(sell)||sell<0||Math.abs((sell-buy)-profit)>0.02)return null;
 if(contract.currency&&contract.currency!==(expected.currency||USD))return null;
 if(contract.underlying_symbol&&contract.underlying_symbol!==expected.market)return null;
 if(contract.contract_type&&contract.contract_type!==expected.contractType)return null;
 if(expected.multiplier!==undefined&&Number(contract.multiplier)!==Number(expected.multiplier))return null;
 if(expected.accountId!==undefined&&String(contract.account_id)!==String(expected.accountId))return null;
 if(expected.buyTransactionId!==undefined&&String(contract.transaction_ids?.buy)!==String(expected.buyTransactionId))return null;
 if(expected.barrier!==undefined&&String(contract.barrier??"")!==String(expected.barrier))return null;
 const parseSpot=value=>{
  if(value===null||value===undefined||value==="")return null;
  const spot=Number(value);return Number.isFinite(spot)&&spot>=0?spot:null;
 };
 return Object.freeze({
  contractId,buyPrice:buy,sellPrice:sell,profit,
  entrySpot:parseSpot(contract.entry_spot),exitSpot:parseSpot(contract.exit_spot),
  finalStatus:status==="won"||status==="lost"?status:(profit>0?"won":profit<0?"lost":"sold")
 });
}
export function safeToPurchase({operatorAllowed,globalBuyFlag,workerAuthorized,runVersion,
controlVersion,leaseValid,accountVerified,proposalVerified,openOrders,
reservedOrders,buyUnknownOrders,foreignActiveOrders}){
 return operatorAllowed===true&&globalBuyFlag===true&&workerAuthorized===true&&
   Number.isSafeInteger(runVersion)&&runVersion>=1&&runVersion===controlVersion&&
   leaseValid===true&&accountVerified===true&&proposalVerified===true&&
   Number.isInteger(openOrders)&&openOrders>=0&&openOrders<2&&
   Number.isInteger(reservedOrders)&&reservedOrders===1&&
   Number.isInteger(buyUnknownOrders)&&buyUnknownOrders===0&&
   Number.isInteger(foreignActiveOrders)&&foreignActiveOrders===0;
}
