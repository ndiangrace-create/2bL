import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SourceTextModule,createContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
const [, , file]=process.argv;
const source=readFileSync(file,'utf8');
assert.ok(source.includes('sendCoserNativeReviewNotice'));
const S='SES_46f5567c897d42a181d6',R='11111111-1111-4111-8111-111111111111',I='22222222-2222-4222-8222-222222222222',rev='33333333-3333-4333-8333-333333333333';
const DB='https://douhmxipedgpfbvfynbq.supabase.co', T='tuibile';
const env={JWT_SECRET:'fixture-only-secret',AUTH_SECRET:'fixture-only-secret',SUPABASE_URL:DB,SUPABASE_SERVICE_ROLE_KEY:'fixture-only',RESEND_KEY:'fixture-only',COSER_CONTEST_RELEASE_READY:'true',COSER_CONTEST_PAYMENT_READY:'true',COSER_SOLO_READY:'true',COSER_PRICING_READY:'true',COSER_NATIVE_REGISTRATION_READY:'true',COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,COSER_PROFILE_KEY_HEX:'3'.repeat(64),COSER_PROFILE_KEY_ID:'fixture',COSER_PRIVATE_UNTIL:'2099-01-01T00:00:00Z'};
let fixtureList='',phase='module',kind='duo',decision='accepted',review='待審核',noticeState='pending',paidState=false,provider=0,reportState='unreported',mode='accepted',active=true,role='organizer_owner',calls=[];
const rid=()=> 'REG-COSER-'+R.replace(/-/g,'')+'-'+kind;
const fee=()=>kind==='solo'?200:kind==='duo'?400:0;
const member={tenant_id:T,member_id:'MEM_fixture',email:'vendor@example.test',phone:'0912345678'};
const resp=(x,status=200)=>Response.json(x,{status});
process.on('uncaughtException',e=>{const safe=x=>typeof x==='number'||typeof x==='boolean'?String(x):'redacted';console.log('PASS diagnostic stop '+phase+' expected='+safe(e?.expected)+' actual='+safe(e?.actual));process.exit(1)});
async function fakeFetch(raw,opts={}){
 const u=new URL(typeof raw==='string'?raw:raw.url),path=u.pathname.split('/').filter(Boolean), t=path.at(-1),q=u.searchParams,method=opts.method||'GET';
 if(u.origin==='https://api.resend.com'){
  provider++;const body=JSON.parse(opts.body);assert.deepEqual(body.to,['vendor@example.test']);assert.match(body.subject,/2027 幻日祭/);
  assert.match(opts.headers['Idempotency-Key'],/^vendor-registration\/[a-f0-9-]{36}$/);
  if(decision==='accepted'&&fee()>0)assert.match(body.html,/應繳報名費/);else assert.doesNotMatch(body.html,/應繳報名費/);
  if(mode==='unknown')throw Error('fixture transport failure');return resp({id:'fixture-provider-id'});
 }
 if(u.origin!==DB)throw Error('network denied');
 assert.equal(opts.headers.apikey,'fixture-only');
 if(path.at(-2)==='rpc'){
  calls.push(t);
  const b=JSON.parse(opts.body||'{}');
  if(t==='coser_native_review'){
   assert.equal(b.p_t,T);assert.equal(b.p_s,S);assert.equal(b.p_r,R);assert.equal(b.p_k,kind);
   if(!active)return resp({ok:false,code:'scope'});
   if(decision==='accepted'&&fee()>0){assert.equal(b.p_profile_id,'P1');assert.equal(b.p_snapshot?.allowed_methods?.bank,true);}
   if(decision==='accepted'&&fee()===0)assert.equal(b.p_profile_id,null);
   review={accepted:'已錄取',rejected:'不錄取',supplement:'待補件'}[decision];return resp({ok:true,registrationId:rid(),notificationId:I});
  }
  if(t==='coser_read_owned_contest_fee')return resp({tenant:T,sessionId:S,receiptId:R,kind,memberId:member.member_id,status:'accepted',feeTwd:fee(),priceRevision:rev});
  if(t==='coser_native_read_charge'||t==='coser_read_native_charge')return resp({id:rid(),tenant:T,sessionId:S,receiptId:R,kind,memberId:member.member_id,amountTwd:fee(),settledTwd:0,paymentProfileId:'P1',revision:'fixture',reportStatus:reportState,paymentLineCardText:'fixture native payment card'});
  if(t==='coser_native_report_transfer'){assert.equal(b.p_r,R);assert.equal(b.p_m,member.member_id);assert.equal(b.p_last5,'12345');reportState='pending';return resp({ok:true,status:'reported',paymentLineCardText:'fixture native payment card'});}
  if(t==='coser_native_claim_notice'){if(noticeState!=='pending')return resp({ok:false,code:'not-pending'});noticeState='claimed';return resp({ok:true});}
  if(t==='coser_native_confirm_transfer'){if(paidState)return resp({ok:true,replayed:true});paidState=true;decision='paid';review='已錄取';noticeState='pending';return resp({ok:true,notificationId:I,receipt:R,kind});}
  if(t==='coser_confirm_native_transfer')return resp({ok:true});
  if(t==='coser_photo_link_ready')return resp(true);
  if(t==='coser_pricing_read_public'||t==='coser_wire_public_settings')return resp({competitionPricing:{active:true,revision:rev,solo:200,duo:400}});
  if(t==='coser_native_staff_roster'||t==='coser_native_read_mine')return resp({entries:[{receipt:R,kind,status:'accepted',summary:'fixture',registeredAt:'2026-12-31T00:00:00Z',registrationId:rid()}]});
  if(t==='coser_wire_read_mine')return resp({entries:[]});
  return resp({ok:true});
 }
 if(t==='staff')return resp(active?[{id:'staff1',email:'staff@example.test',role,normalized_role:role,scope_type:'all',is_active:true}]:[]);
 if(t==='platform_staff')return resp(active?[{id:'staff1',email:'staff@example.test',is_active:true}]:[]);
 if(t==='staff_session_permissions')return resp([{session_id:S}]);
 if(t==='sessions')return resp([{id:S,tenant_id:T,event_id:'fixture-event',name:'Fixture',payment_profile_id:'P1',deposit:500,dates_json:[{date:'2027-03-13'}]}]);
 if(t==='payment_profiles')return resp([{id:'P1',tenant_id:T,name:'Fixture',is_default:true,is_enabled:true,allowed_methods:{bank:true},bank_name:'Fixture bank',bank_account:'00000000',account_name:'Fixture'}]);
 if(t==='registrations'){
  const make=(k)=>{const r='11111111-1111-4111-8111-'+({solo:'111111111111',duo:'222222222222',talent:'333333333333',debut:'444444444444',photographer:'555555555555'})[k],amount=k==='solo'?200:k==='duo'?400:0;
   return {id:'REG-COSER-'+r.replace(/-/g,'')+'-'+k,tenant_id:T,session_id:S,coser_native_core_receipt_id:r,coser_native_core_kind:k,brand_name:k,email:member.email,phone:member.phone,name:'Fixture',total_amount:amount,amount,deposit:0,stall_count:0,review_status:'已錄取',payment_status:amount===0?'免費':fixtureList==='native-paid'||k==='solo'?'已繳費':'付款待確認',paid_amount:amount===0?0:fixtureList==='native-paid'||k==='solo'?amount:0,selected_dates_json:[],checkin_status:k==='photographer'?'已報到':'未報到'};};
  if(fixtureList==='native'||fixtureList==='native-paid')return resp(['solo','duo','talent','debut','photographer'].map(make));
  if(fixtureList==='market')return resp([{id:'REG-market-fixture',tenant_id:T,session_id:S,email:member.email,phone:member.phone,total_amount:1500,amount:1500,deposit:500,stall_count:2,review_status:'已錄取',payment_status:'已繳費',paid_amount:1500,selected_dates_json:['2027-03-13']}]);
  return resp([{id:rid(),tenant_id:T,session_id:S,coser_native_core_receipt_id:R,coser_native_core_kind:kind,email:member.email,phone:member.phone,total_amount:fee(),review_status:review,payment_status:paidState?'已繳費':'付款待確認',paid_amount:paidState?fee():0}]);
 }
 if(t==='members'){calls.push('members-read');return resp([member]);}
 if(t==='coser_entry')return resp([{tenant_id:T,session_id:S,receipt_id:R,kind,member_id:member.member_id,status:'pending'}]);
 if(t==='coser_receipt')return resp([{tenant_id:T,session_id:S,id:R,member_id:member.member_id}]);
 if(t==='coser_native_core_receipts')return resp([{receipt_id:R,member_id:member.member_id}]);
 if(t==='coser_native_review_outbox'){
  if(method==='PATCH'){const p=JSON.parse(opts.body);if(q.get('state')!=='eq.'+noticeState)return resp([]);noticeState=p.state;return resp([{id:I,state:noticeState}]);}
  return resp([{id:I,tenant_id:T,session_id:S,receipt_id:R,kind,registration_id:rid(),actor_id:'staff1',decision,state:noticeState}]);
 }
 if(t==='tenants')return resp([{id:T,name:'Fixture',email_from:'Fixture <owner@example.test>',email_reply_to:'reply@example.test'}]);
 if(t==='payments')return resp([{id:'fixture-payment',tenant_id:T,session_id:S,registration_id:rid(),amount:fee(),status:'待確認'}]);
 if(t==='events')return resp([{id:'fixture-event',tenant_id:T}]);
 return resp([]);
}
const ctx=createContext({URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,atob,btoa,crypto:webcrypto,fetch:fakeFetch,AbortSignal,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}}});
const m=new SourceTextModule(source+'\nexport {signAdminJwt,memberIdentitySignature};',{context:ctx});
await m.link(()=>{throw Error('imports denied')});await m.evaluate();
const w=m.namespace.default,token=await m.namespace.signAdminJwt({tenant_id:T,email:'staff@example.test',role,expires_at:Date.now()+60000},env);
const args={tenant:T,sessionId:S,email:'staff@example.test',token};
async function post(act,b){
 const req=new Request('https://2b-love.com/api?action='+act,{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://2b-love.com'},body:JSON.stringify({...args,...b})});
 const r=await w.fetch(req,env,{waitUntil(){}});return {status:r.status,body:await r.json().catch(()=>null)};
}
for(kind of ['solo','duo','talent','debut','photographer']){
 for(decision of ['accepted','rejected','supplement']){
   phase='review-'+kind+'-'+decision;noticeState='pending';review='待審核';const oldCount=provider;
   const r=await post('coserReview',{receipt:R,kind,expectedStatus:'pending',status:decision,note:'fixture'});
   assert.equal(r.status,200);assert.equal(r.body?.ok,true);assert.equal(r.body?.notification?.status,'accepted');assert.equal(provider,oldCount+1);
 }
}
console.log('PASS actual Worker five roles, 15 review transitions, automatic receipt-scoped notice and no fee on free acceptance');
phase='unknown-provider';kind='solo';decision='accepted';mode='unknown';noticeState='pending';review='待審核';
const uncertain=await post('coserReview',{receipt:R,kind,expectedStatus:'pending',status:decision,note:'fixture'});
assert.equal(uncertain.body?.ok,true);assert.equal(uncertain.body?.notification?.status,'unknown');
console.log('PASS review committed while uncertain provider result is reported separately');
phase='generic-review';kind='duo';mode='accepted';noticeState='pending';review='待審核';
const generic=await post('approveReg',{regId:rid(),status:'已錄取',approved:true});assert.equal(generic.body?.success,true);assert.equal(generic.body?.notification?.status,'accepted');
console.log('PASS original native approval uses same canonical transaction and notice');
phase='finance-confirm';const beforePaid=provider;const confirm=await post('confirmPayment',{regId:rid(),method:'匯款'});assert.equal(confirm.body?.success,true);assert.equal(confirm.body?.notification?.status,'accepted');assert.equal(provider,beforePaid+1);assert.ok(calls.includes('coser_native_confirm_transfer'));const replay=await post('confirmPayment',{regId:rid(),method:'匯款'});assert.equal(replay.body?.replayed,true);assert.equal(provider,beforePaid+1);
console.log('PASS original native finance confirmation first-settlement notice, no replay');
phase='staff-roster';const roster=await post('coserAdminRoster',{});assert.equal(roster.body?.entries?.[0]?.registrationId,rid());console.log('PASS verified native ID in original Coser staff projection');
phase='member-signed';paidState=false;decision='accepted';review='已錄取';
const memberToken=await m.namespace.signAdminJwt({iss:'2BL-V8',type:'member',tenant_id:T,member_id:member.member_id,email:member.email,identity_sig:await m.namespace.memberIdentitySignature(member,T,env),expires_at:Date.now()+60000},env);
phase='member-mine';const mine=await post('coserMine',{memberToken});assert.equal(mine.body?.entries?.[0]?.registrationId,rid());console.log('PASS verified native ID in owner Coser records projection');
phase='payment-read';const read=await post('coserPaymentRead',{receiptId:R,kind,memberToken});if(read.body?.ok!==true){const safe=['login-required','missing','scope','method-unavailable','unconfirmed'].includes(read.body?.code)?read.body.code:'redacted';console.log('PASS diagnostic payment status '+read.status+' code='+safe+' calls='+calls.filter(x=>/^(?:members-read|coser_[a-z_]+)$/.test(x)).slice(-12).join(','));}assert.equal(read.body?.ok,true);
phase='payment-report';const report=await post('coserPaymentReport',{receiptId:R,kind,memberToken,requestId:'44444444-4444-4444-8444-444444444444',reference:'12345',method:'bank-transfer'});assert.equal(report.body?.ok,true);console.log('PASS diagnostic payment report card='+Boolean(report.body?.paymentLineCardText)+' nativeReportRPC='+calls.includes('coser_native_report_transfer'));assert.equal(report.body?.paymentLineCardText==='fixture native payment card',true);
phase='payment-read-card';const reported=await post('coserPaymentRead',{receiptId:R,kind,memberToken});console.log('PASS diagnostic payment read card='+Boolean(reported.body?.paymentLineCardText)+' nativeReadRPC='+calls.includes('coser_native_read_charge'));assert.equal(reported.body?.paymentLineCardText==='fixture native payment card',true);
console.log('PASS native receipt owner payment report/read card and original confirmation');

async function get(action,params={}){
 const u=new URL('https://2b-love.com/api');u.searchParams.set('action',action);
 for(const [k,v] of Object.entries({...args,...params}))u.searchParams.set(k,v);
 const r=await w.fetch(new Request(u),env,{waitUntil(){}});return {status:r.status,body:await r.json().catch(()=>null)};
}
phase='native-dashboard';fixtureList='native';
const todo=await get('getTodos');assert.ok(Array.isArray(todo.body)&&todo.body.some(x=>x.kind==='paymentPending'&&/duo$/.test(x.id)&&x.stallCount===0&&x.deposit===0));
const downloaded=await get('downloadSession');assert.equal(downloaded.body?.registrations?.rows?.length,5);
assert.deepEqual(downloaded.body.registrations.rows.map(r=>[r[7],r[8],r[9]]),[[0,200,0],[0,400,0],[0,0,0],[0,0,0],[0,0,0]]);
const fin=new Map(downloaded.body.finance.rows);assert.equal(fin.get('應收總額（含押金）'),600);assert.equal(fin.get('已收總額（含押金）'),200);assert.equal(fin.get('已收押金'),0);
console.log('PASS original native payment todo without invented date, common download all five, native total 600 and zero stalls/deposits');
phase='native-roster';fixtureList='native-paid';
const onsite=await get('onsiteRegs',{activityDate:'2027-03-13'});assert.equal(onsite.body?.length,5);assert.ok(onsite.body.every(x=>x.stallCount===0&&x.deposit===0&&x.activityDate===''));assert.ok(onsite.body.some(x=>x.coserNativeKind==='photographer'&&x.checkin==='已報到'));
console.log('PASS original native onsite roster five kinds including photographer, protected global check-in, no invented date');
phase='ordinary-market';fixtureList='market';
const market=await get('downloadSession');assert.equal(market.body?.registrations?.rows?.length,1);assert.deepEqual(market.body.registrations.rows[0].slice(7,10),[2,1500,500]);
console.log('PASS ordinary market native download still uses original stalls and deposit');
