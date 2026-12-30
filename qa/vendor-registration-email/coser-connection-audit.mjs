import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {SourceTextModule,createContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import assert from 'node:assert/strict';
const [, , input]=process.argv;
const source=readFileSync(input,'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'),'0e88caab6f1885d4791e5084048d6d1bbdc4aff45a5f1f81a79d2c83acc63c9e');
const S='SES_46f5567c897d42a181d6', R='11111111-1111-4111-8111-111111111111', N='REG-COSER-'+R.replace(/-/g,'')+'-duo';
const origin='https://douhmxipedgpfbvfynbq.supabase.co';
const env={JWT_SECRET:'fixture-only-secret',AUTH_SECRET:'fixture-only-secret',SUPABASE_URL:origin,SUPABASE_SERVICE_ROLE_KEY:'fixture-only',RESEND_KEY:'fixture-only',COSER_CONTEST_RELEASE_READY:'true',COSER_CONTEST_PAYMENT_READY:'true',COSER_SOLO_READY:'true',COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,COSER_PROFILE_KEY_HEX:'3'.repeat(64),COSER_PROFILE_KEY_ID:'fixture',COSER_PRIVATE_UNTIL:'2099-01-01T00:00:00Z'};
for(const marker of ['coserPaymentRead','coserPaymentReport','coser_review_native_transfer','coser_confirm_native_transfer','coser_prepare_native_transfer','coser_report_native_transfer','coser_wire_team_once_submit'])console.log('AUDIT marker '+marker+' '+(source.includes(marker)?'present':'absent'));
const calls=[];let active=true, phase='init', role='organizer_owner';
const resp=(x,status=200)=>Response.json(x,{status});
const reg={id:N,tenant_id:'tuibile',session_id:S,email:'vendor@example.test',name:'Fixture',total_amount:300,amount:300,payment_status:'付款待確認',review_status:'已錄取',payment_method:'匯款',paid_amount:0,payment_last5:'12345'};
const allowedRpc=new Set(['coser_review','coser_review_native_transfer','coser_confirm_native_transfer','coser_report_native_transfer','coser_wire_mine','coser_payment_read','coser_payment_read_native_transfer','coser_wire_staff_roster','coser_wire_team_once_submit','coser_payment_state','coser_read_owned_contest_fee','coser_read_native_charge','coser_wire_read_mine']);
async function fakeFetch(raw,opts={}){
 const u=new URL(typeof raw==='string'?raw:raw.url),q=u.searchParams;
 if(u.origin==='https://api.resend.com'){
   calls.push('provider');return resp({id:'fixture-provider-id'});
 }
 if(u.origin!==origin){calls.push('denied-external');throw Error('external endpoint denied');}
 assert.equal(opts.headers.apikey,'fixture-only');
 const path=u.pathname.split('/').filter(Boolean), t=path.at(-1);
 if(path.at(-2)==='rpc'){
   calls.push(allowedRpc.has(t)?t:'other-rpc');
   if(t==='coser_wire_staff_roster')return resp({ok:true,entries:[]});
   return resp({ok:true,status:'reported'});
 }
 calls.push(['staff','platform_staff','staff_session_permissions','sessions','events','registrations','payments','members','tenants','coser_entry','coser_receipt','vendor_registration_email_attempts'].includes(t)?t:'other-db');
 if(t==='staff')return resp(active?[{id:'staff1',email:'staff@example.test',role,normalized_role:role,scope_type:'all',is_active:true}]:[]);
 if(t==='platform_staff')return resp(active?[{id:'staff1',email:'staff@example.test',role:'platform_super_admin',is_active:true}]:[]);
 if(t==='staff_session_permissions')return resp([{session_id:S}]);
 if(t==='sessions')return resp([{id:S,tenant_id:'tuibile',event_id:'fixture-event',name:'Fixture'}]);
 if(t==='events')return resp([{id:'fixture-event',tenant_id:'tuibile'}]);
 if(t==='registrations')return resp([reg]);
 if(t==='payments')return resp([{id:'fixturepay',tenant_id:'tuibile',session_id:S,registration_id:N,amount:300,status:'待確認'}]);
 if(t==='members')return resp([{tenant_id:'tuibile',member_id:'MEM_fixture',email:'vendor@example.test',phone:'0912345678'}]);
 if(t==='tenants')return resp([{id:'tuibile',name:'Fixture',email_from:'Fixture <owner@example.test>',email_reply_to:'reply@example.test'}]);
 if(t==='coser_entry')return resp([{tenant_id:'tuibile',session_id:S,receipt_id:R,kind:'duo',member_id:'MEM_fixture',status:'accepted',contest_native_reg_id:N,contest_fee_twd:300}]);
 if(t==='coser_receipt')return resp([{tenant_id:'tuibile',session_id:S,id:R,member_id:'MEM_fixture'}]);
 return resp([]);
}
const ctx=createContext({URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,atob,btoa,crypto:webcrypto,fetch:fakeFetch,AbortSignal,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}}});
const m=new SourceTextModule(source+'\nexport {signAdminJwt,memberIdentitySignature};',{context:ctx});
process.on('uncaughtException',()=>{console.log('AUDIT STOP '+phase);process.exit(1)});
await m.link(()=>{throw Error('no imports')});await m.evaluate();
const w=m.namespace.default, token=await m.namespace.signAdminJwt({tenant_id:'tuibile',email:'staff@example.test',role,expires_at:Date.now()+60000},env);
const base={tenant:'tuibile',sessionId:S,email:'staff@example.test',token};
async function post(action,body){
 calls.length=0;
 const req=new Request('https://2b-love.com/api?action='+action,{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://2b-love.com'},body:JSON.stringify({...base,...body})});
 const r=await w.fetch(req,env,{waitUntil(){}});const b=await r.json().catch(()=>null);
 const names=Array.from(new Set(calls));
 const provider=calls.filter(x=>x==='provider').length;
 console.log('AUDIT '+phase+' http='+r.status+' ok='+(b?.ok===true)+' provider='+provider+' calls='+names.join(','));
 return b;
}
for(const kind of ['solo','duo','talent','debut','photographer']){
 for(const status of ['accepted','rejected','supplement']){
  phase='review-'+kind+'-'+status;await post('coserReview',{receipt:R,kind,expectedStatus:'pending',status,note:'fixture'});
 }
}
phase='finance-confirm';await post('confirmPayment',{regId:N,method:'匯款'});
// A real signed member token uses current identity signature and exact member id.
phase='member-signature';
const member={tenant_id:'tuibile',member_id:'MEM_fixture',email:'vendor@example.test',phone:'0912345678'};
let identity_sig=await m.namespace.memberIdentitySignature(member,'tuibile',env);
const memberToken=await m.namespace.signAdminJwt({iss:'2BL-V8',type:'member',tenant_id:'tuibile',member_id:member.member_id,email:member.email,identity_sig,expires_at:Date.now()+60000},env);
phase='member-mine';await post('coserMine',{memberToken});
phase='payment-read';await post('coserPaymentRead',{receiptId:R,kind:'duo',memberToken});
phase='payment-report';await post('coserPaymentReport',{receiptId:R,kind:'duo',memberToken,requestId:'22222222-2222-4222-8222-222222222222',reference:'12345',method:'bank-transfer'});
console.log('AUDIT done no external requests');
