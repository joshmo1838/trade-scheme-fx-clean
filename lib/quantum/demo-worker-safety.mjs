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
 const spotTime=Number(quote?.spot_time);
 const dateStart=Number(quote?.date_start);
 const spot=Number(quote?.spot);
 const now=Number(expected.now??Date.now());
 const echo=expected.echoReq??quote?.echo_req;
 const request=expected.request;
 const wireRequest=request?JSON.parse(JSON.stringify(request)):null;
 const canonical=value=>value&&typeof value==="object"&&!Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]))
  : Array.isArray(value)?value.map(canonical):value;
 const requestMatches=!!wireRequest&&!!echo&&Object.keys(wireRequest).every(key=>{
  const actual=echo[key];
  return actual!==undefined&&JSON.stringify(canonical(actual))===JSON.stringify(canonical(wireRequest[key]));
 });
 return validVirtualStake(stake)&&
  typeof id==="string"&&/^[A-Za-z0-9_-]{32,128}$/.test(id)&&
  Number.isFinite(ask)&&ask>0&&ask<=stake&&
  Number.isFinite(payout)&&payout>0&&
  typeof quote?.longcode==="string"&&quote.longcode.length>3&&quote.longcode.length<=500&&
  requestMatches&&Number.isSafeInteger(spotTime)&&spotTime>0&&Number.isSafeInteger(dateStart)&&dateStart>0&&
  Number.isFinite(spot)&&spot>0&&Number.isFinite(now)&&
  now-spotTime*1000>=-2000&&now-spotTime*1000<=MAX_QUOTE_AGE_MS&&
  now-dateStart*1000>=-2000&&now-dateStart*1000<=MAX_QUOTE_AGE_MS&&
  (!expected.accountId||expected.sessionAccountId===expected.accountId)&&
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
function evaluateFinalContract(contract,expected){
 if(!contract||!expected)return {final:null,reason:"missing_contract_or_expected"};
 const contractId=String(contract.contract_id||"");
 if(contractId!==String(expected.contractId))return {final:null,reason:"contract_id"};
 const status=String(contract.status||"").toLowerCase();
 const terminal=status==="won"||status==="lost"||status==="sold"||contract.is_sold===1||contract.is_sold===true;
 if(!terminal)return {final:null,reason:"not_terminal"};
 const buy=Number(contract.buy_price),profit=Number(contract.profit);
 const rawSell=contract.sell_price;
 const explicitSell=rawSell===null||rawSell===undefined||rawSell===""?NaN:Number(rawSell);
 const payout=contract.payout===null||contract.payout===undefined||contract.payout===""?NaN:Number(contract.payout);
 if(!validVirtualStake(expected.stake)||!Number.isFinite(buy)||buy<=0||buy>expected.stake)return {final:null,reason:"buy_price_or_stake"};
 if(!Number.isFinite(profit))return {final:null,reason:"profit"};
 let sell=NaN;
 if(Number.isFinite(explicitSell)&&explicitSell>=0&&Math.abs((explicitSell-buy)-profit)<=0.02)sell=explicitSell;
 else if((status==="won"||status==="lost")&&Number.isFinite(payout)&&payout>=0&&Math.abs((payout-buy)-profit)<=0.02)sell=payout;
 else if((status==="won"||status==="lost")&&Number.isFinite(buy+profit)&&buy+profit>=0&&
   ((status==="won"&&profit>0)||(status==="lost"&&profit<=0)))sell=buy+profit;
 if(!Number.isFinite(sell)||sell<0||Math.abs((sell-buy)-profit)>0.02)return {final:null,reason:"settlement_price_or_profit_mismatch"};
 if(contract.currency&&contract.currency!==(expected.currency||USD))return {final:null,reason:"currency"};
 if(contract.underlying_symbol&&contract.underlying_symbol!==expected.market)return {final:null,reason:"market"};
 if(contract.contract_type&&contract.contract_type!==expected.contractType)return {final:null,reason:"contract_type"};
 if(expected.multiplier!==undefined&&Number(contract.multiplier)!==Number(expected.multiplier))return {final:null,reason:"multiplier"};
 // The REST options account ID is a login string (for example DOT...); the
 // WebSocket contract account_id is Deriv's separate numeric internal ID.
 // The scoped Demo OTP session is the account binding; compare directly only
 // when the expected value is itself the broker's numeric ID.
 if(expected.accountId!==undefined&&/^[0-9]+$/.test(String(expected.accountId))&&String(contract.account_id)!==String(expected.accountId))return {final:null,reason:"account_id"};
 if(expected.buyTransactionId!==undefined&&String(contract.transaction_ids?.buy)!==String(expected.buyTransactionId))return {final:null,reason:"buy_transaction_id"};
 if(expected.barrier!==undefined&&String(contract.barrier??"")!==String(expected.barrier))return {final:null,reason:"barrier"};
 const parseSpot=value=>{
  if(value===null||value===undefined||value==="")return null;
  const spot=Number(value);return Number.isFinite(spot)&&spot>=0?spot:null;
 };
 return {reason:null,final:Object.freeze({
  contractId,buyPrice:buy,sellPrice:sell,profit,
  entrySpot:parseSpot(contract.entry_spot),exitSpot:parseSpot(contract.exit_spot),
  finalStatus:status==="won"||status==="lost"?status:(profit>0?"won":profit<0?"lost":"sold")
 })};
}
export function finalContractFailureReason(contract,expected){return evaluateFinalContract(contract,expected).reason;}
export function verifiedFinalContract(contract,expected){return evaluateFinalContract(contract,expected).final;}
export function safeToPurchase({operatorAllowed,globalBuyFlag,workerAuthorized,runVersion,
controlVersion,leaseValid,accountVerified,proposalVerified,openOrders,
reservedOrders,buyUnknownOrders,foreignActiveOrders}){
 return operatorAllowed===true&&globalBuyFlag===true&&workerAuthorized===true&&
   Number.isSafeInteger(runVersion)&&runVersion>=1&&runVersion===controlVersion&&
   leaseValid===true&&accountVerified===true&&proposalVerified===true&&
   Number.isInteger(openOrders)&&openOrders>=0&&
   Number.isInteger(buyUnknownOrders)&&buyUnknownOrders>=0&&
   openOrders===0&&buyUnknownOrders===0&&
   Number.isInteger(reservedOrders)&&reservedOrders===1&&
   Number.isInteger(foreignActiveOrders)&&foreignActiveOrders===0;
}
