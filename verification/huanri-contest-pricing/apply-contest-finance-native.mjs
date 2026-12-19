// Candidate transform on the original worker source, not a separate Worker.
const isMirror=`function isHuanriContestCharge(row){
 return row?.session_id==='SES_46f5567c897d42a181d6'&&/^REG-COSER-[0-9a-f]{32}-(?:solo|duo)$/i.test(String(row?.id||''));
}
`;
const isId=`function isHuanriContestChargeId(id){
 return /^REG-COSER-[0-9a-f]{32}-(?:solo|duo)$/i.test(String(id||''));
}
`;
const financeActions=['hSubmitPayment','hCancelReg','hAdminCancelReg','hCheckin','hRefundDeposit','hApplyRefund','hConfirmRefund','hAdminAssignSeat','hClaimPaidSeat','hUpdateRegStatus','hApproveReg','hUndoPaymentReport','hPartialDayRefund','hApplyForceRefundFM','hConfirmForceRefund'];
export function patchContestFinanceNative(source){
 if(typeof source!=='string')throw Error('expected original worker source');
 const before='async function hConfirmPayment(env, b) {';
 const pos=source.indexOf(before);
 if(pos<0||source.indexOf(before,pos+1)!==-1)throw Error('original finance hook missing');
 function inFunction(name,fn){
  const a=source.indexOf('async function '+name+'('), b=source.indexOf('\nasync function ',a+28);
  if(a<0)throw Error('missing '+name);
  const end=b<0?source.length:b;
  source=source.slice(0,a)+fn(source.slice(a,end))+source.slice(end);
 }
 for(const n of financeActions)inFunction(n,s=>{
  const a=s.indexOf('{');
  return s.slice(0,a+1)+`
  if(isHuanriContestChargeId(b?.regId))return jsonErr('幻日祭參賽費請在原活動報名或財務處理。');`+s.slice(a+1);
 });
 inFunction('hSubmitPaymentBatch',s=>{
  const a=s.indexOf('{');
  return s.slice(0,a+1)+`
  if(Array.isArray(b?.regIds)&&b.regIds.some(isHuanriContestChargeId))return jsonErr('幻日祭報名費不可和攤位合併繳費。');`+s.slice(a+1);
 });
 inFunction('hConfirmPayment',s=>{
  const marker='  const reg = rows[0];';
  if(s.split(marker).length!==2)throw Error('original payment lookup changed');
  return s.replace(marker,marker+`
  if(isHuanriContestCharge(reg)){
    if(TENANT!=='tuibile'||env.COSER_CONTEST_PAYMENT_READY!=='true'||!await verifyStaff(env,b.email,b.token,TENANT,'finance',reg.session_id))
      return jsonErr('目前無法確認這筆幻日祭款項');
    const result=await dbRpc(env,'coser_confirm_native_transfer',{p_t:TENANT,p_s:reg.session_id,p_reg:reg.id});
    return result?.ok===true?jsonOk({success:true}):jsonErr('這筆幻日祭款項沒有可核對的回報');
  }`);
 });
 return source.replace(before,isMirror+isId+before);
}

// Appended only to the isolated native Worker build. Uses the existing payment
// snapshot helper, does not create a default profile or update tenant settings.
export const originalTransferProfileExport=`
export async function coserOriginalTransferProfile(env,t,s){
 if(t!=='tuibile'||s!=='SES_46f5567c897d42a181d6'||env.COSER_CONTEST_PAYMENT_READY!=='true')return null;
 const row=await getSessionRow(env,s,t);
 if(!row||row.id!==s)return null;
 const p=String(row.payment_profile_id||row.paymentProfileId||'').trim();
 const select=p?'id=eq.'+encodeURIComponent(p):'is_default=eq.true';
 const profiles=await dbGet(env,'payment_profiles','tenant_id=eq.'+t+'&'+select+'&is_enabled=eq.true&select=*');
 if(profiles?.length!==1)return null;
 const x=_paymentSnapshotFromProfile(profiles[0]);
 return x?.allowed_methods?.bank===true&&x?.bank_account?.accountNumber&&x?.bank_account?.bankName?x:null;
}
`;
