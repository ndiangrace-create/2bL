// Isolated native Coser review/outbox helper. Exact scope; no external send unless a committed decision and atomic claim exist.
const COSER_NATIVE_NOTICE_SESSION='SES_46f5567c897d42a181d6';
const COSER_NATIVE_DECISIONS=new Set(['accepted','rejected','supplement','paid']);
const coserNativeUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const coserNativeKinds=new Set(['solo','duo','talent','debut','photographer']);
const coserNativeLabels={solo:'Coser 全國大賽｜單人組',duo:'Coser 全國大賽｜雙人組',talent:'Coser 達人秀',debut:'Coser 亮相秀',photographer:'官方攝影師'};
const coserNativeOne=a=>Array.isArray(a)&&a.length===1?a[0]:null;
async function sendCoserNativeReviewNotice(env,input){
 const tenant=input?.tenant,session=input?.sessionId,receipt=String(input?.receipt||'').toLowerCase(),kind=input?.kind,id=String(input?.notificationId||'').toLowerCase(),actorId=String(input?.actorId||'');
 if(tenant!=='tuibile'||session!==COSER_NATIVE_NOTICE_SESSION||!coserNativeUuid(receipt)||!coserNativeUuid(id)||!coserNativeKinds.has(kind)||!actorId)return {status:'not-applicable'};
 const regId='REG-COSER-'+receipt.replace(/-/g,'').toLowerCase()+'-'+kind;
 const where='id=eq.'+encodeURIComponent(id)+'&tenant_id=eq.'+tenant+'&session_id=eq.'+session+'&receipt_id=eq.'+encodeURIComponent(receipt)+'&kind=eq.'+kind+'&registration_id=eq.'+regId+'&actor_id=eq.'+encodeURIComponent(actorId);
 let claimed=false;
 try{
  const out=coserNativeOne(await dbGet(env,'coser_native_review_outbox',where+'&select=id,tenant_id,session_id,receipt_id,kind,registration_id,actor_id,decision,state,provider_id&limit=2'));
  if(!out||out.id!==id||out.tenant_id!==tenant||out.session_id!==session||out.kind!==kind||out.registration_id!==regId||out.actor_id!==actorId||out.receipt_id!==receipt||!COSER_NATIVE_DECISIONS.has(out.decision))return {status:'unknown'};
  if(out.state==='accepted'||out.state==='rejected'||out.state==='unknown')return {status:out.state};
  if(out.state==='superseded')return {status:'not-applicable'};
  if(out.state!=='pending')return {status:'unknown'}; // never resend ambiguous/claimed work
  const reg=coserNativeOne(await dbGet(env,'registrations','tenant_id=eq.'+tenant+'&session_id=eq.'+session+'&id=eq.'+regId+'&select=id,tenant_id,session_id,email,total_amount,review_status,payment_status,paid_amount&limit=2'));
  const entry=coserNativeOne(await dbGet(env,'coser_entry','tenant_id=eq.'+tenant+'&session_id=eq.'+session+'&receipt_id=eq.'+receipt+'&kind=eq.'+kind+'&select=tenant_id,session_id,receipt_id,kind,member_id&limit=2'));
  if(!reg||reg.id!==regId||reg.tenant_id!==tenant||reg.session_id!==session||!entry||entry.tenant_id!==tenant||entry.session_id!==session||entry.receipt_id!==receipt||entry.kind!==kind||!entry.member_id)return {status:'pending'};
  const member=coserNativeOne(await dbGet(env,'members','tenant_id=eq.'+tenant+'&member_id=eq.'+encodeURIComponent(entry.member_id)+'&select=tenant_id,member_id,email&limit=2'));
  const receiptRow=coserNativeOne(await dbGet(env,'coser_receipt','tenant_id=eq.'+tenant+'&session_id=eq.'+session+'&id=eq.'+receipt+'&member_id=eq.'+encodeURIComponent(entry.member_id)+'&select=tenant_id,session_id,id,member_id&limit=2'));
  const to=vendorEmailRecipient(reg.email);
  const expected={accepted:'已錄取',rejected:'不錄取',supplement:'待補件',paid:'已錄取'}[out.decision];
  if(!member||member.member_id!==entry.member_id||member.tenant_id!==tenant||!receiptRow||receiptRow.tenant_id!==tenant||receiptRow.session_id!==session||receiptRow.id!==receipt||receiptRow.member_id!==entry.member_id||!to||member.email!==reg.email||reg.review_status!==expected)return {status:'pending'};
  if(!env.RESEND_KEY)return {status:'pending'};
  const fee=Number(reg.total_amount);
  if(!Number.isInteger(fee)||fee<0||fee>1000000)return {status:'pending'};
  if(out.decision==='paid'&&(fee<=0||reg.payment_status!=='已繳費'||Number(reg.paid_amount)!==fee))return {status:'pending'};
  const tc=await getTenantCtx(env,tenant),label=coserNativeLabels[kind],stateText={accepted:'錄取',rejected:'未錄取',supplement:'補件',paid:'付款確認'}[out.decision];
  const subject='【2027 幻日祭】'+label+'｜'+stateText+'通知';
  let message='您好，感謝您報名 2027 幻日祭。<br>報名項目：'+vendorEmailEscape(label)+'<br>地點：台中捷運豐樂公園站站外廣場<br>';
  if(out.decision==='accepted'){
   message+='恭喜您已錄取！<br>';
   if(fee>0)message+='應繳報名費：NT$ '+fee+'<br>請登入兔彼樂報名系統「我的紀錄」查看付款方式並完成繳費回報。<br>';
   message+='活動及報到相關資訊請留意官方通知。';
  }else if(out.decision==='paid'){message+='您的付款已確認，實收金額：NT$ '+fee+'。<br>請登入兔彼樂報名系統「我的紀錄」查看最新付款狀態，並留意後續活動通知。';}
  else if(out.decision==='supplement'){message+='您的報名需要補充資料，請與兔彼樂官方聯繫，確認補件內容。';}
  else{message+='本次報名未錄取，謝謝您的參與，期待未來有機會再見。';}
  const body=emailWrap(message+'<br><a href="https://2b-love.com/">兔彼樂報名系統</a>',tc);
  const from=(tc&&tc.emailFrom)||env.MAIL_FROM||FALLBACK_EMAIL_FROM, replyTo=(tc&&tc.emailReplyTo)||env.MAIL_REPLY_TO||FALLBACK_EMAIL_REPLY;
  const claim=await dbRpc(env,'coser_native_claim_notice',{p_t:tenant,p_s:session,p_n:id,p_reg:regId,p_actor:actorId});
  if(claim?.ok!==true)return {status:claim?.code==='superseded'?'not-applicable':'unknown'};
  claimed=true;
  const attempt=await vendorEmailSendProvider(env,{nonce:id,to,subject},body,from,replyTo);
  const finish=await dbUpdateReturning(env,'coser_native_review_outbox',where+'&state=eq.claimed',{state:attempt.status,provider_id:attempt.provider_id,finished_at:new Date().toISOString()}).catch(()=>[]);
  return {status:finish.length===1?attempt.status:'unknown'};
 }catch{return {status:claimed?'unknown':'pending'};}
}
