import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stageSingleReminder,verifyProviderFixture} from './single-reminder-protected-stage.mjs';
const prev='00000000-1234-1234-1234-000000000001',next='00000000-1234-1234-1234-000000000002',dep='00000000-1234-1234-1234-000000000003';
const account='a'.repeat(32),commit='b'.repeat(40);
const digest=b=>createHash('sha256').update(b).digest('hex');
const mkmod=(name,type,contents)=>({name,content_type:type,content_base64:Buffer.from(contents).toString('base64')});
const original={
 id:prev,main_module:'worker.js',compatibility_date:'2026-06-25',compatibility_flags:['nodejs_compat'],
 bindings:[{name:'RESEND_KEY',type:'secret_text'},{name:'MAIL_FROM',type:'plain_text',text:'qa@example.invalid'}],
 modules:[mkmod('worker.js','application/javascript+module','live'),mkmod('asset.txt','text/plain','retain this')],
};
const candidate=Buffer.from('overlay');
const mailProof={providerAcceptedSyntheticTest:true,realRecipient:false,isolatedAuditAndNote:true};
function fixture({effect,proof=mailProof,candidateDigest=digest(candidate)}={}){
 const writes=[];
 const get=async p=>{
   if(p.endsWith('/deployments'))return {deployments:[{id:dep,versions:[{version_id:effect==='drift'?next:prev,percentage:100}]}]};
   if(p.endsWith('/subdomain'))return {enabled:true,previews_enabled:true};
   if(p.endsWith('/schedules'))return {schedules:[{cron:'0 2 * * *'}]};
   if(p.endsWith('/settings'))return {};
   if(p.endsWith('/workers/2bl-v7'))return {name:'2bl-v7',id:'worker-id'};
   if(p.includes('/versions/'+prev+'?'))return original;
   if(p.includes('/versions/'+next+'?')){
     return {...original,id:next,bindings:effect==='binding-loss'?[]:original.bindings,modules:[
       mkmod('worker.js','application/javascript+module',candidate),
       mkmod('asset.txt','text/plain',effect==='other-module'?'tampered':'retain this')
     ]};
   }
   throw Error('Unexpected get');
 };
 const create=async(p,b)=>{
   assert.equal(p,'/accounts/'+account+'/workers/workers/worker-id/versions');
   assert.equal(b.deploy,false);
   assert.deepEqual(b.bindings[0],{name:'RESEND_KEY',type:'inherit',version_id:prev});
   assert.equal(b.modules[1].content_base64,original.modules[1].content_base64);
   writes.push(p);
   return {id:next};
 };
 return {writes,run:()=>stageSingleReminder({get,create,account,commit,candidate,expectedVersion:prev,liveDigest:digest('live'),candidateDigest,mailProof:proof})};
}
let f=fixture();
assert.equal((await f.run()).stagedVersion,next);assert.equal(f.writes.length,1);
for(const kwargs of [{proof:{}},{candidateDigest:'incorrect'},{effect:'drift'}]){
 f=fixture(kwargs);await assert.rejects(f.run);assert.equal(f.writes.length,0);
}
for(const effect of ['binding-loss','other-module']){
 f=fixture({effect});await assert.rejects(f.run);assert.equal(f.writes.length,1);
}
console.log('PASS inactive-only write, proof/digest/active pins, binding inheritance, other module integrity; zero actual network calls.');

const env={REMINDER_QA_RESEND_KEY:'fake-do-not-use',REMINDER_QA_FROM:'test-sender@example.invalid'};
const nativeMailSource=`async function sendEmail(env,to,subject,html,tc,idem){
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_KEY,'Idempotency-Key':idem},
    body:JSON.stringify({to:[to],subject,html,from:tc.emailFrom,reply_to:tc.emailReplyTo})});
  return {ok:r.ok};
}`;
const handlerSource=`async function hSendPaymentReminder(env,b){
 const f='tenant_id=eq.TEST&session_id=eq.SES_TEST&id=eq.REG_TEST';
 const [r]=await dbGet(env,'registrations',f);
 const previewKey='a'.repeat(64);
 if(b.preview)return {to:r.email,amountText:'700',previewKey};
 if(r.admin_note.includes(previewKey))return {alreadySent:true};
 const t=await getEmailTemplateOrDefault(), tc=await getTenantCtx();
 const out=await sendEmail(env,r.email,t.subject,t.body+'700',tc,'payment-reminder/'+previewKey);
 if(!out.ok)return {};
 await logEmailDelivery(env,'TEST','payment_reminder',r.email,out);
 await dbUpdate(env,'registrations',f,{admin_note:r.admin_note+' '+previewKey});
 return {success:true,historySaved:true};
}`;
const fixtureArgs={env,nativeMailSource,handlerSource,deps:{},baseReg:{admin_note:'保留原備註'}};
let providerRequests=0;
const proof=await verifyProviderFixture({...fixtureArgs,fetcher:async(u,o)=>{
 assert.equal(o.redirect,'error');providerRequests++;return Response.json({id:'fake-provider-id'});
}});
assert.equal(proof.providerAcceptedSyntheticTest,true);
assert.equal(providerRequests,1);
await assert.rejects(verifyProviderFixture({...fixtureArgs,env:{},fetcher:()=>{throw Error('Unexpected network call');}}),/credential/);
await assert.rejects(verifyProviderFixture({...fixtureArgs,nativeMailSource:nativeMailSource.replace('to:[to]','to:[\"someone@example.invalid\"]'),fetcher:()=>{throw Error('Unexpected network call');}}),/Expected values/);
console.log('PASS one official isolated sink, no network during Preview, history and dedup, missing key and unexpected recipient fail closed.');
