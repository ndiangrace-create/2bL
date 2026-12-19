import {contestPaymentView} from './contest-payment-view.mjs';

// Integration boundary to the original 2BL finance module; functions are bound
// server side, never from a request body. No alternative ledger or payment provider.
const T='tuibile',S='SES_46f5567c897d42a181d6';
const id=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
export function nativeContestFinance(deps){
 if(!deps||['readOwnedEntry','readExistingBalance','readActiveMethods','verifyMember','reportNativePayment'].some(k=>typeof deps[k]!=='function'))
  throw Error('Original payment and member bindings are required');
 return async (operation,auth,input)=>{
  if(!['read','report'].includes(operation)||input?.tenant!==T||input?.sessionId!==S||!id(input?.receiptId)||
    !['solo','duo'].includes(input?.kind))return {ok:false,code:'scope'};
  const viewer=await deps.verifyMember(auth,{tenant:T,sessionId:S});
  if(!viewer?.memberId||viewer.tenant!==T)return {ok:false,code:'login-required'};
  const ref={tenant:T,sessionId:S,receiptId:input.receiptId,kind:input.kind,memberId:viewer.memberId};
  const entry=await deps.readOwnedEntry(ref);
  if(!entry||entry.memberId!==ref.memberId||entry.receiptId!==ref.receiptId||entry.kind!==ref.kind)
   return {ok:false,code:'missing'};
  const payable=entry.status==='accepted'&&Number.isSafeInteger(entry.feeTwd)&&entry.feeTwd>0&&entry.priceRevision;
  const ledger=payable?await deps.readExistingBalance(ref):null;
  const methods=payable&&ledger?await deps.readActiveMethods(ref,ledger):[];
  const view=contestPaymentView({entry,ledger,viewer,methods});
  if(!view)return {ok:false,code:'scope'};
  if(operation==='read'){
   const b=view.canReport?methods.find?.(m=>m.enabled===true&&m.type==='bank-transfer')?.bank:null;
   return {ok:true,...view,...(b?{bank:{bankName:b.bankName,branchName:b.branchName,accountName:b.accountName,accountNumber:b.accountNumber}}:{})};
  }
  if(!view.canReport)return {ok:false,code:view.state};
  if(!id(input.requestId))return {ok:false,code:'invalid-request'};
  const method=Array.isArray(methods)&&methods.find(m=>m.enabled===true&&m.type===input.method);
  if(!method||!['bank-transfer','external-payment-link'].includes(method.type))return {ok:false,code:'method-unavailable'};
  if(method.type==='bank-transfer'&&!/^\d{5}$/.test(input.reference??''))return {ok:false,code:'invalid-reference'};
  // The native operation must validate owner, event, balance revision and dedupe
  // in its own atomic operation. A report is not a settlement.
  const response=await deps.reportNativePayment({...ref,paymentRef:view.paymentRef,dueTwd:view.dueTwd,
   method:method.type,reference:method.type==='bank-transfer'?input.reference:null,requestId:input.requestId,expectedRevision:ledger.revision});
  return response?.ok===true&&response.status==='reported'?{ok:true,state:'reported'}:{ok:false,code:'unconfirmed'};
 };
}
