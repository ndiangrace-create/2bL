
const VENDOR_EMAIL_LEDGER = 'vendor_registration_email_attempts';
const VENDOR_EMAIL_PREVIEW_TTL_MS = 10 * 60 * 1000;
const VENDOR_EMAIL_UTF8 = new TextEncoder();
function vendorEmailNoStore(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  return new Response(response.body, {status: response.status, headers});
}
function vendorEmailError(message, status = 400, deliveryStatus) {
  return vendorEmailNoStore(new Response(JSON.stringify({ok:false,error:message,...(deliveryStatus?{status:deliveryStatus}:{})}), {status,headers:corsHeaders()}));
}
function vendorEmailId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : '';
}
function vendorEmailRecipient(value) {
  const v = typeof value === 'string' ? value.trim() : '';
  return v.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v) && !v.includes('..') ? v : '';
}
function vendorEmailDraft(subject, body) {
  if (typeof subject !== 'string' || typeof body !== 'string' || /[\u0000-\u001f\u007f]/.test(subject) || /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/.test(body)) return null;
  const result = {subject:subject.trim(), body:body.replace(/\r\n?/g, '\n').trim()};
  if (!result.subject || !result.body || result.subject.length>140 || result.body.length>4000 || VENDOR_EMAIL_UTF8.encode(result.body).byteLength>12000) return null;
  return result;
}
function vendorEmailEscape(s) {
  return s.replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function vendorEmailB64(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
function vendorEmailUnB64(value) { return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), ch=>ch.charCodeAt(0)); }
async function vendorEmailMacKey(env) {
  if (typeof env.JWT_SECRET !== 'string' || !env.JWT_SECRET) throw Error('preview auth unavailable');
  return crypto.subtle.importKey('raw',VENDOR_EMAIL_UTF8.encode('2bl.vendor-email.preview.v1\0'+env.JWT_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
async function vendorEmailIssue(env, payload) {
  const data=vendorEmailB64(VENDOR_EMAIL_UTF8.encode(JSON.stringify(payload)));
  const mac=await crypto.subtle.sign('HMAC',await vendorEmailMacKey(env),VENDOR_EMAIL_UTF8.encode(data));
  return data+'.'+vendorEmailB64(new Uint8Array(mac));
}
async function vendorEmailRead(env, key) {
  if (typeof key!=='string'||key.length>34000||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(key)) return null;
  try {
    const [data,sig]=key.split('.');
    if(!await crypto.subtle.verify('HMAC',await vendorEmailMacKey(env),vendorEmailUnB64(sig),VENDOR_EMAIL_UTF8.encode(data)))return null;
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(vendorEmailUnB64(data)));
    const now=Date.now();
    if(value?.v!==1 || !Number.isSafeInteger(value.exp) || value.exp<=now || value.exp>now+VENDOR_EMAIL_PREVIEW_TTL_MS || !/^[0-9a-f-]{36}$/.test(value.nonce) || !vendorEmailDraft(value.subject,value.body)) return null;
    return value;
  } catch { return null; }
}
async function vendorEmailContext(env,b) {
  const tenant=vendorEmailId(b?._tenantId), session=vendorEmailId(b?.sessionId), reg=vendorEmailId(b?.regId);
  if(!tenant||!session||!reg)return {error:'缺少正確的場次及報名資料',status:400};
  const actor=typeof b.email==='string' ? b.email.trim().toLowerCase() : '';
  if(!actor||!await verifyStaff(env,actor,b.token,tenant,'review',session))return {error:'沒有這筆報名的寄信權限',status:403};
  const rows=await dbGet(env,'registrations','tenant_id=eq.'+encodeURIComponent(tenant)+'&session_id=eq.'+encodeURIComponent(session)+'&id=eq.'+encodeURIComponent(reg)+'&select=id,session_id,tenant_id,email&limit=2');
  if(rows.length!==1||String(rows[0].id)!==reg||String(rows[0].session_id)!==session||String(rows[0].tenant_id)!==tenant)return {error:'找不到此場次的報名資料',status:404};
  const to=vendorEmailRecipient(rows[0].email);
  if(!to)return {error:'這筆報名沒有可寄送的 Email',status:400};
  return {tenant,session,reg,actor,to};
}
async function hPreviewVendorRegistrationEmail(env,b) {
  try {
    const ctx=await vendorEmailContext(env,b);
    if(ctx.error)return vendorEmailError(ctx.error,ctx.status);
    const draft=vendorEmailDraft(b.subject,b.body);
    if(!draft)return vendorEmailError('請填寫主旨（140 字元內）與內文（4,000 字元內），主旨不可換行');
    const exp=Date.now()+VENDOR_EMAIL_PREVIEW_TTL_MS;
    const key=await vendorEmailIssue(env,{v:1,nonce:crypto.randomUUID(),exp,...ctx,...draft});
    return vendorEmailNoStore(jsonOk({to:ctx.to,...draft,previewKey:key,expiresAt:new Date(exp).toISOString()}));
  } catch { return vendorEmailError('暫時無法預覽信件，沒有寄出',503); }
}
function vendorEmailAttemptWhere(p) {
  return 'id=eq.'+encodeURIComponent(p.nonce)+'&tenant_id=eq.'+encodeURIComponent(p.tenant)+'&session_id=eq.'+encodeURIComponent(p.session)+'&registration_id=eq.'+encodeURIComponent(p.reg)+'&actor_email=eq.'+encodeURIComponent(p.actor);
}
function vendorEmailAttemptResponse(row) {
  if(row.status==='accepted')return vendorEmailNoStore(jsonOk({success:true,status:'accepted',providerId:row.provider_id||null,to:row.recipient,subject:row.subject}));
  if(row.status==='rejected')return vendorEmailError('寄信服務未接受這封信；請確認後再重新預覽寄送',502,'rejected');
  if(row.status==='unknown')return vendorEmailError('寄信結果不確定，請先核對，不要重複寄送',503,'unknown');
  return vendorEmailError('這封信已在處理中，請稍後用同一預覽確認結果，不要重新寄送',409,'pending');
}
async function vendorEmailSendProvider(env,p,html,from,replyTo) {
  let providerResponse;
  try {
    providerResponse=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:'Bearer '+env.RESEND_KEY,'Content-Type':'application/json','Idempotency-Key':'vendor-registration/'+p.nonce},
      body:JSON.stringify({from,to:[p.to],subject:p.subject,html,reply_to:replyTo}),signal:AbortSignal.timeout(8000)
    });
  } catch { return {status:'unknown',provider_id:null,provider_http_status:null}; }
  const code=providerResponse.status;
  if(!providerResponse.ok)return {status:code>=400&&code<500&&![408,409].includes(code)?'rejected':'unknown',provider_id:null,provider_http_status:code};
  const data=await providerResponse.json().catch(()=>null);
  const id=typeof data?.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(data.id)?data.id:null;
  return {status:id?'accepted':'unknown',provider_id:id,provider_http_status:code};
}
async function hSendVendorRegistrationEmail(env,b) {
  let mayHaveSent=false;
  try {
    const p=await vendorEmailRead(env,b?.previewKey);
    if(!p)return vendorEmailError('預覽已失效，請重新預覽後再寄出',409);
    if(p.tenant!==b?._tenantId||p.session!==b.sessionId||p.reg!==b.regId||p.actor!==(typeof b.email==='string'?b.email.trim().toLowerCase():''))return vendorEmailError('此預覽不適用於目前的報名資料',403);
    const ctx=await vendorEmailContext(env,b);
    if(ctx.error)return vendorEmailError(ctx.error,ctx.status);
    if(p.to!==ctx.to)return vendorEmailError('這筆報名的 Email 已變更，請重新預覽',409);
    const where=vendorEmailAttemptWhere(p);
    const old=await dbGet(env,VENDOR_EMAIL_LEDGER,where+'&select=status,provider_id,recipient,subject&limit=2');
    if(old.length===1)return vendorEmailAttemptResponse(old[0]);
    if(old.length!==0)return vendorEmailError('無法確認寄送紀錄，未重新寄送',503,'unknown');
    if(!env.RESEND_KEY)return vendorEmailError('寄信服務尚未設定，沒有寄出',503);
    const tc=await getTenantCtx(env,p.tenant);
    const from=(tc&&tc.emailFrom)||env.MAIL_FROM||FALLBACK_EMAIL_FROM;
    const replyTo=(tc&&tc.emailReplyTo)||env.MAIL_REPLY_TO||FALLBACK_EMAIL_REPLY;
    const html=emailWrap('<div style="white-space:pre-wrap;overflow-wrap:anywhere">'+vendorEmailEscape(p.body).replace(/\n/g,'<br>')+'</div>',tc);
    try {
      const claim=await dbInsert(env,VENDOR_EMAIL_LEDGER,{id:p.nonce,tenant_id:p.tenant,session_id:p.session,registration_id:p.reg,actor_email:p.actor,recipient:p.to,subject:p.subject,status:'pending'});
      if(claim?.id!==p.nonce)return vendorEmailError('無法確認寄送紀錄，沒有寄出',503);
    } catch {
      // Also covers a lost reply to successful INSERT: never send without a confirmed unique claim.
      const rows=await dbGet(env,VENDOR_EMAIL_LEDGER,where+'&select=status,provider_id,recipient,subject&limit=2').catch(()=>[]);
      if(rows.length===1)return vendorEmailAttemptResponse(rows[0]);
      return vendorEmailError('無法確認寄送紀錄，沒有寄出',503);
    }
    mayHaveSent=true;
    const attempt=await vendorEmailSendProvider(env,p,html,from,replyTo);
    const record=await dbUpdateReturning(env,VENDOR_EMAIL_LEDGER,where+'&status=eq.pending',{...attempt,finished_at:new Date().toISOString()}).catch(()=>[]);
    if(record.length!==1)return vendorEmailError('無法確認寄信紀錄，請先核對，不要重複寄送',503,'unknown');
    return vendorEmailAttemptResponse({...attempt,recipient:p.to,subject:p.subject});
  } catch { return mayHaveSent?vendorEmailError('寄信結果不確定，請先核對，不要重複寄送',503,'unknown'):vendorEmailError('暫時無法處理寄送，沒有寄出',503); }
}
