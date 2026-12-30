import assert from 'node:assert/strict';
import {createNativeCoreDbFixture} from './native-core-db-fixture-v2.mjs';
import {randomUUID,createHash} from 'node:crypto';
const S='SES_46f5567c897d42a181d6',T='tuibile',V='44444444-4444-4444-8444-444444444444',M='MEM_one';
const kinds=['solo','duo','talent','debut','photographer'];
const labels={solo:'幻日祭 Coser 全國大賽｜單人組',duo:'幻日祭 Coser 全國大賽｜雙人組',talent:'幻日祭達人秀',debut:'幻日祭亮相秀',photographer:'幻日祭官方攝影師'};
const member={id:M,email:'one@example.test',phone:'0900000000',name:'合成帳戶',brand:'合成品牌'};
const admin={email:'staff@example.invalid',role:'organizer_owner'};
const session={id:S,type:'活動報名',name:'合成幻日祭',venue:'合成場地',description:'合成說明',status:'報名中',registrationOpen:true,limit:100,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:0}],fee:0,deposit:0};
const auth={role:admin.role,scopeType:'all',allowedSessionIds:null,capabilities:{canManageRegistrations:true,canManageTenantSettings:true,canManageOnsite:true,canManageFinance:true}};
const K='fixture-only-member-token',A='fixture.only.admin';
const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:true},competitionPricing:{active:true,revision:V,duo:400,solo:200}};
for(const k of kinds)cfg[k]={open:true,rule:'說明 '+k+'\n\n【幻日祭活動規範合約｜261230-2】\n合成共用合約',version:'rule-v1'};
cfg.photographer.availableDates=['2027-03-13','2027-03-14'];
export async function createCoserNativeFixture(){
 const backend=await createNativeCoreDbFixture(),db=backend.db;
 const q=async(s,a=[])=> (await db.query(s,a)).rows;
 const rpc=async(name,args)=>{assert.match(name,/^coser_[a-z_]+$/);return (await q('SELECT public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args))[0].r;};
 const rawPayload=new Map();
 const response=x=>Response.json(x);
 const profile=backend.bankSnapshot;
 const bank={bankName:'合成銀行',accountName:'合成收款人',accountNumber:'00000000'};
 const regRows=()=>q("SELECT r.*,e.kind,e.receipt_id FROM public.registrations r JOIN public.coser_entry e ON e.contest_native_reg_id=r.id");
 const rowsNative=async()=> (await regRows()).map(r=>({id:r.id,sessionId:S,sessionName:session.name,status:r.review_status,payStatus:r.payment_status,total:Number(r.total_amount),paid:Number(r.paid_amount),paymentLineCardText:r.payment_line_card_text,activityCreditBalance:0}));
 const todos=async()=> (await regRows()).filter(r=>r.review_status==='待審核'||r.payment_status==='付款待確認').map(r=>({id:r.id,sessionId:S,sessionName:session.name,brandName:r.brand_name,name:r.name,email:r.email,phone:r.phone,reviewStatus:r.review_status,paymentStatus:r.payment_status,kind:r.payment_status==='付款待確認'?'paymentPending':'pending',availableActions:r.payment_status==='付款待確認'?['confirmPayment']:[],amount:Number(r.total_amount),totalAmount:Number(r.total_amount)}));
 // SQL API loopback only: private actual functions + new candidate functions. Staging below is a synthetic
 // projection from the browser submission, not the exact Worker validation/encryption. Protected exact Worker
 // verification must be combined as a separate layer.
 async function call(req){
  assert.equal(new URL(req.url).hostname,'fixture.invalid');
  let b={};if(req.method==='POST')b=await req.json();
  const u=new URL(req.url),action=b.action||u.searchParams.get('action');
  if(u.pathname.endsWith('/admin/me'))return response({email:admin.email,display_name:'合成管理員',normalized_role:admin.role,tenant_id:T,authorization:auth});
  if(action==='frontBootstrap')return response({tenant:{name:'測試'},events:[],sessions:[session],announcements:[]});
  if(action==='getSession')return response(session);
  if(action==='getSessionAgreement')return response({agreementRequired:false});
  if(action==='getBundlesPublic'||action==='memberNotifications'||action==='getEventsAdmin')return response([]);
  if(action==='memberSession')return response({member});
  if(action==='coserSettings')return response(cfg);
  if(action==='getSessionDashboard')return response([session]);
  if(action==='getMyRegs')return response(await rowsNative());
  if(action==='getTodos')return response(await todos());
  if(action==='coserMine')return response(await rpc('coser_native_read_mine',[T,S,M]));
  if(action==='coserAdminRoster')return response({ok:true,...await rpc('coser_native_staff_roster',[T,S,false])});
  if(action==='registerCoserEvent'){
   assert.equal(b.memberToken,K);const entries={};
   const digest=createHash('sha256').update(JSON.stringify(b.entries)).digest('hex');
   assert.ok(Object.keys(b.entries).length>0);
   for(const [k,e] of Object.entries(b.entries)){
    assert.ok(kinds.includes(k));const ref=randomUUID();
    entries[k]={rule_version:b.agreements[k],summary:labels[k],protected_ref:ref};
    if(k==='duo'){
     assert.equal(e.players.length,2);entries[k].duo_pair_hmac=createHash('sha256').update(JSON.stringify(e.players.map(x=>x.email).sort())).digest('hex');
     await q("INSERT INTO public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) VALUES($1,'tuibile',$2,$3,$4,$5,'rule-v1',$6,$7,now()+interval '1 day')",[ref,S,M,b.requestId,digest,{photoMode:'now',externalPhotoUrl:'https://fixture.invalid/duo'},{synthetic:true,players:e.players}]);
    }else await q("INSERT INTO public.coser_wire_staged_show(t,s,m,request_id,kind,hash,ref,solo_private_profile,payload,expires) VALUES('tuibile',$1,$2,$3,$4,$5,$6,$7,$8,now()+interval '1 day')",[S,M,b.requestId,k,digest,ref,k==='solo'?{synthetic:true,players:e.players}:null,{...e,externalPhotoUrl:'https://fixture.invalid/'+k}]);
   }
   const r=await rpc('coser_register_native_event',[T,S,M,b.requestId,digest,entries,b.priceRevision||null]);if(r.ok)rawPayload.set(r.receipt,b.entries);return response(r);
  }
  if(action==='coserReview'){
   assert.equal(b.token,A);
   const r=await rpc('coser_native_review',[T,S,b.receipt,b.kind,b.expectedStatus,b.status,'staff_fixture',b.note||'','P1',profile]);
   return response({...r,notification:{status:'pending'}}); // committed real SQL outbox; provider sink validated separately
  }
  if(action==='coserPaymentRead'){
   assert.equal(b.memberToken,K);const r=await rpc('coser_native_read_charge',[T,S,b.receiptId,b.kind,M]);if(!r)return response({ok:false,code:'not-payable'});
   return response({...r,ok:true,state:r.settledTwd===r.amountTwd?'paid':r.reportStatus==='pending'?'reported':'due',dueTwd:r.amountTwd-r.settledTwd,canReport:r.reportStatus==='unreported',bank});
  }
  if(action==='coserPaymentReport'){assert.equal(b.memberToken,K);const r=await rpc('coser_native_report_transfer',[T,S,b.receiptId,b.kind,M,b.requestId,b.reference]);return response({...r,state:r.ok?'reported':''});}
  if(action==='confirmPayment'){assert.equal(b.token,A);const r=await rpc('coser_native_confirm_transfer',[T,S,b.regId,'staff_fixture']);return response({...r,success:r.ok,notification:{status:'pending'}});}
  if(action==='coserSubmit'||action==='coserTeamSubmit')throw Error('retired submit attempted');
  return response({});
 }
 async function inspect(){
  const rr=await regRows(), protectedTeam=(await q("SELECT r.id receipt,jsonb_array_length(t.private_profile->'players') n FROM public.coser_receipt r JOIN public.coser_wire_team_once t ON t.receipt_id=r.id")).map(x=>[x.receipt,Number(x.n)]);
  const duoCounts=new Map(protectedTeam);
  return {registrations:rr.map(r=>({id:r.id,kind:r.kind,receipt:r.receipt_id,reviewStatus:r.review_status,stallCount:r.stall_count,deposit:Number(r.deposit),participantCount:r.kind==='duo'?(duoCounts.get(r.receipt_id)||0):rawPayload.get(r.receipt_id)?.[r.kind]?.players?.length||1})),
   notificationCount:Number((await q('SELECT count(*) n FROM public.coser_native_review_outbox'))[0].n),
   paymentReports:(await q('SELECT * FROM public.payments')).map(r=>({status:r.status,amount:Number(r.amount)}))};
 }
 return {call,inspect,session,member,admin,memberToken:K,adminToken:A,close:()=>db.close()};
}
