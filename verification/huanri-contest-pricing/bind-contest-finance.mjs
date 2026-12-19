import {nativeContestFinance} from './contest-native-finance.mjs';
const T='tuibile',S='SES_46f5567c897d42a181d6';
export function bindContestFinance({env,dbRpc,memberBinding,readTransferSnapshot}){
 if(env.COSER_CONTEST_PAYMENT_READY!=='true'||typeof readTransferSnapshot!=='function')return null;
 const m=x=>({p_t:x.tenant,p_s:x.sessionId,p_r:x.receiptId,p_k:x.kind,p_m:x.memberId});
 return nativeContestFinance({
  verifyMember:(token,scope)=>memberBinding.applicant({memberToken:token},scope),
  readOwnedEntry:x=>dbRpc(env,'coser_read_owned_contest_fee',m(x)),
  readExistingBalance:x=>dbRpc(env,'coser_read_native_charge',m(x)),
  async readActiveMethods(ref,ledger){
   if(ref.tenant!==T||ref.sessionId!==S)return [];
   const x=await readTransferSnapshot(env,ref.tenant,ref.sessionId);
   if(!x||x.payment_profile_id!==ledger.paymentProfileId||x.allowed_methods?.bank!==true)return [];
   const b=x.bank_account;
   if(!b?.accountNumber||!b?.bankName)return [];
   return [{enabled:true,type:'bank-transfer',bank:{bankName:b.bankName,branchName:b.branchName,
    accountName:b.accountName,accountNumber:b.accountNumber}}];
  },
  reportNativePayment:x=>dbRpc(env,'coser_report_native_transfer',{...m(x),p_req:x.requestId,p_last5:x.reference})
 });
}
