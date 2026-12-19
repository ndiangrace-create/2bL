// Read-only presentation on top of the original review + finance record.
// Never substitutes a client amount or marks a user-reported payment as settled.
const T='tuibile',S='SES_46f5567c897d42a181d6';
const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=1_000_000;
const lifecycle=['pending','supplement','accepted','rejected','cancelled'];
export function contestPaymentView({entry,ledger,viewer,methods}={}){
 const e=entry;
 if(!e||e.tenant!==T||e.sessionId!==S||!['solo','duo'].includes(e.kind)||!lifecycle.includes(e.status)||
   !viewer||viewer.memberId!==e.memberId||viewer.tenant!==T)return null;
 if(e.feeTwd==null&&e.priceRevision==null)return {state:'historical-free',dueTwd:0,canReport:false};
 if(typeof e.priceRevision!=='string'||!e.priceRevision||!money(e.feeTwd))return {state:'unavailable',canReport:false};
 if(e.feeTwd===0)return {state:'free',dueTwd:0,canReport:false};
 if(e.status!=='accepted')return {state:e.status,feeTwd:e.feeTwd,canReport:false};
 if(!ledger||typeof ledger.id!=='string'||!ledger.id||ledger.tenant!==T||ledger.sessionId!==S||ledger.memberId!==e.memberId||
    ledger.receiptId!==e.receiptId||ledger.kind!==e.kind||ledger.amountTwd!==e.feeTwd||!money(ledger.settledTwd)||ledger.settledTwd>e.feeTwd)
  return {state:'unavailable',feeTwd:e.feeTwd,canReport:false};
 const dueTwd=e.feeTwd-ledger.settledTwd;
 if(dueTwd===0)return {state:'paid',feeTwd:e.feeTwd,dueTwd,canReport:false};
 if(ledger.reportStatus==='pending')return {state:'reported',feeTwd:e.feeTwd,dueTwd,canReport:false};
 if(ledger.reportStatus!=='unreported')return {state:'unavailable',feeTwd:e.feeTwd,dueTwd,canReport:false};
 const configured=Array.isArray(methods)&&methods.some(m=>m?.enabled===true&&['bank-transfer','external-payment-link'].includes(m.type));
 return configured
  ? {state:'due',feeTwd:e.feeTwd,dueTwd,canReport:true,paymentRef:ledger.id}
  : {state:'unavailable',feeTwd:e.feeTwd,dueTwd,canReport:false};
}
