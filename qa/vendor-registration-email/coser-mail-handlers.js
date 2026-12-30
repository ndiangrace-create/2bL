// Isolated adapter draft. Not wired to production or ordinary registration email routes.
const COSER_CONTACT_SESSION='SES_46f5567c897d42a181d6';
const COSER_MAIL_KINDS=new Set(['solo','duo','talent','debut','photographer']);
const coserMailUuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const coserMailIdentifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const coserMailValidEmail=x=>typeof x==='string'&&x.trim()===x&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x)&&!x.includes('..');
const coserMailOne=x=>Array.isArray(x)&&x.length===1?x[0]:null;
async function resolveCoserReceiptContact(env,input,{authorizeStaff,dbGet}){
 const tenant=input?.tenant,session=input?.sessionId,receipt=input?.receipt,kind=input?.kind;
 if(tenant!=='tuibile'||session!==COSER_CONTACT_SESSION||!coserMailUuid(receipt)||!COSER_MAIL_KINDS.has(kind))return {error:'NO_SCOPE'};
 const staff=await authorizeStaff({email:input.email,token:input.token},{tenant,sessionId:session,permission:'review-registrations'});
 if(!staff?.actorId||staff.tenant!==tenant)return {error:'NO_SCOPE'};
 const r=receipt.toLowerCase();
 const base='tenant_id=eq.'+tenant+'&session_id=eq.'+session;
 const entry=coserMailOne(await dbGet(env,'coser_entry',base+'&receipt_id=eq.'+r+'&kind=eq.'+kind+'&select=tenant_id,session_id,receipt_id,kind,member_id&limit=2'));
 if(!entry||entry.tenant_id!==tenant||entry.session_id!==session||entry.receipt_id!==r||entry.kind!==kind||!coserMailIdentifier(entry.member_id))return {error:'MISSING_OR_AMBIGUOUS_ENTRY'};
 const owner=entry.member_id;
 const receiptRow=coserMailOne(await dbGet(env,'coser_receipt',base+'&coserMailIdentifier=eq.'+r+'&member_id=eq.'+encodeURIComponent(owner)+'&select=tenant_id,session_id,id,member_id&limit=2'));
 if(!receiptRow||receiptRow.tenant_id!==tenant||receiptRow.session_id!==session||receiptRow.id!==r||receiptRow.member_id!==owner)return {error:'MISSING_OR_AMBIGUOUS_RECEIPT'};
 const member=coserMailOne(await dbGet(env,'members','tenant_id=eq.'+tenant+'&member_id=eq.'+encodeURIComponent(owner)+'&select=tenant_id,member_id,email&limit=2'));
 if(!member||member.tenant_id!==tenant||member.member_id!==owner||!coserMailValidEmail(member.email))return {error:'MISSING_OR_AMBIGUOUS_CONTACT'};
 // Internal output only. Do not put owner member id in a roster or user-facing response.
 return {source:'coser_receipt',tenant,session,receipt:r,kind,memberId:owner,actorId:staff.actorId,to:member.email};
}

async function coserMailContext(env,b) {
 const actor=typeof b?.email==='string'?b.email.trim().toLowerCase():'';
 const resolved=await resolveCoserReceiptContact(env,{...b,tenant:b?._tenantId,email:actor},{
   authorizeStaff:async (identity,scope)=>{
    if(!actor)return null;
    const a=await loadFreshAdminAuthorization(env,identity.email,identity.token,scope.tenant);
    if(!a||a.tenantId!==scope.tenant||!a.staffId||!_authAllowsSession(a,scope.sessionId))return null;
    if(a.role==='session_coordinator'){
      if(!Array.isArray(a.allowedSessionIds)||!a.allowedSessionIds.includes(scope.sessionId)||a.coordinatorCanReview!==true)return null;
    }else if(a.capabilities?.canManageRegistrations!==true)return null;
    return {tenant:scope.tenant,actorId:String(a.staffId)};
   },dbGet
 });
 if(resolved.error)return {error:resolved.error==='NO_SCOPE'?'沒有這筆報名的寄信權限':'找不到可確認的報名聯絡人，未寄送',status:resolved.error==='NO_SCOPE'?403:404};
 // Bind member ID without disclosing it in a browser-decodable preview.
 const ownerMac=await crypto.subtle.sign('HMAC',await vendorEmailMacKey(env),VENDOR_EMAIL_UTF8.encode(JSON.stringify(['coser-receipt-owner-v1',resolved.tenant,resolved.session,resolved.receipt,resolved.kind,resolved.memberId,resolved.actorId])));
 const {tenant,session,receipt,kind,to,source}=resolved;
 return {tenant,session,receipt,kind,source,to,actor,reg:'coser:'+receipt+':'+kind,ownerBinding:vendorEmailB64(new Uint8Array(ownerMac))};
}
async function hPreviewCoserRegistrationEmail(env,b){
 try{
  const ctx=await coserMailContext(env,b);
  if(ctx.error)return vendorEmailError(ctx.error,ctx.status);
  const draft=vendorEmailDraft(b.subject,b.body);
  if(!draft)return vendorEmailError('請填寫主旨（140 字元內）與內文（4,000 字元內），主旨不可換行');
  const exp=Date.now()+VENDOR_EMAIL_PREVIEW_TTL_MS;
  const key=await vendorEmailIssue(env,{v:1,nonce:crypto.randomUUID(),exp,...ctx,...draft});
  return vendorEmailNoStore(jsonOk({to:ctx.to,...draft,recipientLabel:ctx.kind==='duo'?'雙人組報名聯絡人（代表）':'報名聯絡人',previewKey:key,expiresAt:new Date(exp).toISOString()}));
 }catch{return vendorEmailError('暫時無法預覽信件，沒有寄出',503);}
}
async function hSendCoserRegistrationEmail(env,b){
 let mayHaveSent=false;
 try{
  const p=await vendorEmailRead(env,b?.previewKey);
  if(!p||p.source!=='coser_receipt')return vendorEmailError('預覽已失效，請重新預覽後再寄出',409);
  if(p.tenant!==b?._tenantId||p.session!==b.sessionId||p.receipt!==String(b.receipt||'').toLowerCase()||p.kind!==b.kind||p.actor!==(typeof b.email==='string'?b.email.trim().toLowerCase():''))return vendorEmailError('此預覽不適用於目前的報名資料',403);
  const ctx=await coserMailContext(env,b);
  if(ctx.error)return vendorEmailError(ctx.error,ctx.status);
  if(p.ownerBinding!==ctx.ownerBinding||p.reg!==ctx.reg||p.to!==ctx.to)return vendorEmailError('這筆報名的聯絡人已變更，請重新預覽',409);
  const where=vendorEmailAttemptWhere(p);
  const old=await dbGet(env,VENDOR_EMAIL_LEDGER,where+'&select=status,provider_id,recipient,subject&limit=2');
  if(old.length===1)return vendorEmailAttemptResponse(old[0]);
  if(old.length!==0)return vendorEmailError('無法確認寄送紀錄，未重新寄送',503,'unknown');
  if(!env.RESEND_KEY)return vendorEmailError('寄信服務尚未設定，沒有寄出',503);
  const tc=await getTenantCtx(env,p.tenant);
  const from=(tc&&tc.emailFrom)||env.MAIL_FROM||FALLBACK_EMAIL_FROM;
  const replyTo=(tc&&tc.emailReplyTo)||env.MAIL_REPLY_TO||FALLBACK_EMAIL_REPLY;
  const html=emailWrap('<div style="white-space:pre-wrap;overflow-wrap:anywhere">'+vendorEmailEscape(p.body).replace(/\n/g,'<br>')+'</div>',tc);
  try{
   const claim=await dbInsert(env,VENDOR_EMAIL_LEDGER,{id:p.nonce,tenant_id:p.tenant,session_id:p.session,registration_id:p.reg,actor_email:p.actor,recipient:p.to,subject:p.subject,status:'pending'});
   if(claim?.id!==p.nonce)return vendorEmailError('無法確認寄送紀錄，沒有寄出',503);
  }catch{
   const rows=await dbGet(env,VENDOR_EMAIL_LEDGER,where+'&select=status,provider_id,recipient,subject&limit=2').catch(()=>[]);
   if(rows.length===1)return vendorEmailAttemptResponse(rows[0]);
   return vendorEmailError('無法確認寄送紀錄，沒有寄出',503);
  }
  mayHaveSent=true;
  const attempt=await vendorEmailSendProvider(env,p,html,from,replyTo);
  const record=await dbUpdateReturning(env,VENDOR_EMAIL_LEDGER,where+'&status=eq.pending',{...attempt,finished_at:new Date().toISOString()}).catch(()=>[]);
  if(record.length!==1)return vendorEmailError('無法確認寄信紀錄，請先核對，不要重複寄送',503,'unknown');
  return vendorEmailAttemptResponse({...attempt,recipient:p.to,subject:p.subject});
 }catch{return mayHaveSent?vendorEmailError('寄信結果不確定，請先核對，不要重複寄送',503,'unknown'):vendorEmailError('暫時無法處理寄送，沒有寄出',503);}
}
