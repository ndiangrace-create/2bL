// Private exact-active canonical Coser mock only. No data source/network/provider calls.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {webcrypto} from 'node:crypto';
import {sha256} from './active-bundle-anchor.mjs';import {composeCanonicalCoser} from './canonical-coser-submit-overlay.mjs';import {composeCanonicalPair} from './canonical-native-pair-composer.mjs';import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const T='tuibile', S='SES_46f5567c897d42a181d6',kinds=['solo','duo','talent','debut','photographer'];
const env={SUPABASE_URL:'https://douhmxipedgpfbvfynbq.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-only',JWT_SECRET:'fixture-only-jwt',AUTH_SECRET:'fixture-only-auth',COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,COSER_PROFILE_KEY_HEX:'a'.repeat(64),COSER_PROFILE_KEY_ID:'fixture-profile',COSER_PRIVATE_UNTIL:'2035-01-01T00:00:00Z',COSER_FIXTURE_HMAC_KEY:'b'.repeat(64),COSER_SOLO_READY:'true',COSER_PRICING_READY:'true',COSER_CONTEST_RELEASE_READY:'true',COSER_NATIVE_REGISTRATION_READY:'true',RESEND_KEY:'fixture-mail-provider-only'};
const member={id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',member_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',tenant_id:T,email:'coser-fixture@example.invalid',phone:'0900000000',name:'合成選手甲',brand_name:'合成品牌'};
const revision='99999999-8888-4777-8666-555555555555',ruleVersion='fixture-v1';
const settings={...Object.fromEntries(kinds.map(k=>[k,{open:true,limit:100,used:0,rule:'合成規則',version:ruleVersion,displayName:'合成項目',availableDates:['2027-03-13','2027-03-14']} ])),competitionPricing:{active:true,revision,solo:150,duo:300}};
const stats={blockedExternal:0,unknownFixtureEndpoint:0,photoReady:0,settingsRead:0,memberRead:0,memberReadMatch:0,memberReadTenantMatch:0,memberReadEmailMatch:0,staged:0,nativeReceipt:0,oldReceipt:0,mappingRejected:0,mappedMailPreview:0,syntheticProviderCalls:0,memberMappingRead:0,staffMappingRead:0,rosterPrivacy:false};let stage='pin',last=null,authProbe=null;const rpcCalls=[];
function response(x,status=200){return Response.json(x,{status});}
const decodeFixture=s=>{let x=String(s??'');for(let i=0;i<2;i++){try{x=decodeURIComponent(x);}catch{break;}}return x;};
const field=(u,k)=>decodeFixture(u.searchParams.get(k)||'').replace(/^(?:eq|ilike)\./,'').replace(/^\"|\"$/g,'');
const syntheticMemberQuery=(u,m)=>field(u,'email')===m.email||field(u,'member_id')===m.member_id||decodeFixture(u.search).includes(m.email);
async function run(source,reviewDir){
 assert.equal(sha256(source),KNOWN_ACTIVE_SHA256);stage='canonical-compose';const built=reviewDir?await composeCanonicalPair(source,reviewDir):composeCanonicalCoser(source);assert.ok(built.report.exactInverse);
 let badMapping=false,mappingReceipt=null;const stages=new Map(),mappedRows=new Map(),ledger=new Map();const staff={id:'fixture-staff',email:'staff-fixture@example.invalid',role:'organizer_owner',normalized_role:'organizer_owner',scope_type:'all',is_active:true};
 async function fakeFetch(raw,opt={}){
  const u=new URL(typeof raw==='string'?raw:raw.url),m=opt.method||'GET';
  // A configured host string is needed only for original release guard. All fetches stay inside mock.
  if(u.origin==='https://api.resend.com'&&u.pathname==='/emails'&&m==='POST'){const headers=opt.headers instanceof Headers?opt.headers:new Headers(opt.headers);assert.equal(headers.get('Authorization'),'Bearer '+env.RESEND_KEY);assert.match(headers.get('Idempotency-Key')??'',/^vendor-registration\/[a-f0-9-]{36}$/);const p=JSON.parse(opt.body);assert.deepEqual(p.to,[member.email]);assert.equal(p.subject,'合成補件');stats.syntheticProviderCalls++;return response({id:'fixture-provider-id'});}
  if(u.origin!==env.SUPABASE_URL){stats.blockedExternal++;throw Error('network denied');}
  if(u.pathname==='/rest/v1/staff'&&m==='GET')return response(field(u,'tenant_id')===T&&decodeFixture(u.search).includes(staff.email)?[staff]:[]);
  if(u.pathname==='/rest/v1/registrations'&&m==='GET'){const r=mappedRows.get(field(u,'id'));return response(r&&field(u,'tenant_id')===T&&field(u,'session_id')===S?[r]:[]);}
  if(u.pathname==='/rest/v1/tenants'&&m==='GET')return response([{id:T,name:'合成主辦',email_from:'Fixture <organizer@example.invalid>',email_reply_to:'reply@example.invalid'}]);
  if(u.pathname==='/rest/v1/vendor_registration_email_attempts'){const rid=field(u,'id');if(m==='POST'){const p=JSON.parse(opt.body);if(ledger.has(p.id))return response({code:'duplicate'},409);ledger.set(p.id,p);return response([p]);}const r=ledger.get(rid);if(m==='PATCH'){if(!r||r.status!=='pending')return response([]);Object.assign(r,JSON.parse(opt.body));return response([r]);}return response(r?[r]:[]);}
  if(u.pathname==='/rest/v1/members'&&m==='GET'){stats.memberRead++;const tm=field(u,'tenant_id')===T,em=syntheticMemberQuery(u,member);stats.memberReadTenantMatch+=Number(tm);stats.memberReadEmailMatch+=Number(em);stats.memberReadMatch+=Number(tm&&em);return response(tm&&em?[member]:[]);}
  if(u.pathname.startsWith('/rest/v1/rpc/')&&m==='POST'){
   const fn=u.pathname.split('/').at(-1),p=JSON.parse(opt.body??'{}'),scope=p.t??p.p_t;
   if(scope!==undefined)assert.equal(scope,T);
   const session=p.s??p.p_s;if(session!==undefined)assert.equal(session,S);
   if(fn==='coser_photo_link_ready'){stats.photoReady++;return response(true);}
   if(fn==='coser_pricing_read_public'){stats.settingsRead++;return response(settings);}
   if(['coser_wire_stage_show_link','coser_wire_team_once_stage','coser_stage_solo_protected'].includes(fn)){
    const ref=webcrypto.randomUUID();stats.staged++;stages.set(ref,{fn,kind:p.p_kind??p.k});return response(ref);
   }
   if(fn==='coser_register_native_event'||fn==='coser_priced_receive'||fn==='coser_wire_team_once_submit'){
    if(fn==='coser_register_native_event')stats.nativeReceipt++;else stats.oldReceipt++;
    const entries=p.p_entries;assert.ok(entries&&typeof entries==='object');const keys=Object.keys(entries);assert.ok(keys.every(k=>kinds.includes(k)));
    for(const k of keys){assert.equal(entries[k].rule_version,ruleVersion);assert.ok(stages.has(entries[k].protected_ref));}
    const paid=keys.includes('solo')||keys.includes('duo');if(fn==='coser_register_native_event')assert.equal(p.p_price_revision,paid?revision:null);
    const receipt=webcrypto.randomUUID(),contestTotal=(keys.includes('solo')?150:0)+(keys.includes('duo')?300:0);rpcCalls.push({fn,keys,priceCorrect:p.p_price_revision===(paid?revision:null),contestTotal});
    const registrations=badMapping?[]:keys.map(kind=>({kind,registrationId:'REG-COSER-'+receipt.replace(/-/g,'')+'-'+kind}));for(const r of registrations)mappedRows.set(r.registrationId,{id:r.registrationId,tenant_id:T,session_id:S,email:member.email,receipt,kind:r.kind});return response({ok:true,receipt,registrations,replayed:false,contestTotal});
   }
   if(fn==='coser_wire_read_mine'||fn==='coser_wire_staff_roster')return response({entries:[]});
   if(fn==='coser_native_read_mine'||fn==='coser_native_staff_roster'){if(fn==='coser_native_read_mine'){stats.memberMappingRead++;assert.equal(p.p_m,member.member_id);}else stats.staffMappingRead++;const list=[...mappedRows.values()].filter(x=>x.receipt===mappingReceipt).map(r=>({receipt:r.receipt,kind:r.kind,status:'accepted',summary:'合成摘要',displayName:'合成名稱',registeredAt:'2027-01-01T00:00:00.000Z',registrationId:r.id,email:member.email,phone:member.phone,privateSentinel:'fixture-must-not-leak'}));return response({entries:list});}
  }
  stats.unknownFixtureEndpoint++;throw Error('unknown fixture endpoint');
 }
 const sandbox={URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,AbortController,AbortSignal,Blob,FormData,crypto:webcrypto,atob,btoa,structuredClone,setTimeout,clearTimeout,console:{log(){},warn(){},error(){},debug(){}},fetch:fakeFetch};
 for(const k of ['Event','EventTarget','DOMException','File','ReadableStream','WritableStream','TransformStream','CompressionStream','DecompressionStream','performance','queueMicrotask','URLPattern'])if(globalThis[k]!==undefined)sandbox[k]=globalThis[k];
 const context=vm.createContext(sandbox,{codeGeneration:{strings:false,wasm:false}});vm.runInContext('self=globalThis',context);
 stage='canonical-vm-link';const m=new vm.SourceTextModule(built.candidate+'\nexport {issueMemberToken,issueAdminToken,verifyAdminJwt,verifyMemberIdentitySignature,verifyMemberSessionToken,memberIdentitySignature};',{context,importModuleDynamically:()=>{throw Error('imports denied')}});await m.link(()=>{throw Error('imports denied')});stage='canonical-vm-eval';await m.evaluate({timeout:2500});
 const {default:worker,issueMemberToken,issueAdminToken,verifyAdminJwt,verifyMemberIdentitySignature,verifyMemberSessionToken,memberIdentitySignature}=m.namespace;const token=await issueMemberToken(member,T,env);const payload=await verifyAdminJwt(token,env);const actualAuth=await verifyMemberSessionToken(env,T,token);authProbe={jwt:!!payload,tenant:payload?.tenant_id===T,memberType:payload?.type==='member',issuer:payload?.iss==='2BL-V8',identitySigMatch:payload?.identity_sig===await memberIdentitySignature(member,T,env),sigVerify:await verifyMemberIdentitySignature(payload?.identity_sig,member,T,env),actualAuth:actualAuth?.email===member.email};
 function clean(raw){const error=typeof raw?.error==='string'?raw.error:'';const known=[[/登入/,'auth'],[/暫未開放|尚未開放|報名尚未/,'closed'],[/雙人/,'duo-validation'],[/單人/,'solo-validation'],[/攝影/,'photo-validation'],[/核對|資料/,'validation'],[/規則|規範/,'rules'],[/收件|紀錄/,'receipt'],[/費用|金額/,'price']];return {ok:raw?.ok===true,errorCategory:known.find(([p])=>p.test(error))?.[1]??(error?'other':null),errorHash:error?sha256(error):null,code:['price-changed','invalid','scope','closed'].includes(raw?.code)?raw.code:null};}
 const call=async(action,p,e=env,method='POST')=>{const u=new URL('https://fixture.invalid/');u.searchParams.set('action',action);if(method==='GET'){u.searchParams.set('tenant',T);u.searchParams.set('sessionId',S);}
  const r=await worker.fetch(new Request(u,{method,headers:{origin:'https://2b-love.com','content-type':'application/json'},...(method==='POST'?{body:JSON.stringify({tenant:T,sessionId:S,...p})}:{})}),e,{waitUntil(){}});const raw=await r.json();last={action,status:r.status,...clean(raw)};return {status:r.status,raw};};
 stage='gate-off-new';assert.equal((await call('registerCoserEvent',{memberToken:token},{...env,COSER_NATIVE_REGISTRATION_READY:'false'})).status,503);assert.equal(stats.nativeReceipt,0);
 stage='gate-on-old';assert.equal((await call('coserSubmit',{memberToken:token})).status,410);assert.equal(stats.oldReceipt,0);
 stage='settings-readiness';const visible=await call('coserSettings',{},env,'GET');assert.equal(visible.raw.readiness?.nativeRegistration,true);
 stage='wrong-identity';assert.equal((await call('registerCoserEvent',{memberToken:'fixture-bad',entries:{talent:{}}})).status,401);assert.equal(stats.nativeReceipt,0);
 const player={name:'合成選手甲',alias:'fixture-a',birth:'2000-01-01',mobile:member.phone,email:member.email,work:'合成作品',character:'合成角色',publicAs:'alias'},partner={...player,name:'合成選手乙',alias:'fixture-b',birth:'2001-02-02',mobile:'0900000001',email:'coser-partner@example.invalid',character:'合成角色乙'};
 const photoUrl='https://fixture.invalid/photo',show={performer:'applicant',character:'合成角色',photoUrl,social:'@fixture_coser'},talent={...show,title:'合成才藝',description:'合成表演內容',duration:'60',needs:''};
 const all={duo:{team:'合成隊',primary:'1',workType:'game',performance:'合成雙人演出',intro:'合成簡介',props:'none',propsDetail:'',audio:'none',audioDetail:'',photoMode:'now',photoUrl,photoExpected:'',players:[player,partner],acceptDoor:true,nonRestricted:true,times:{setup:'10',show:'60',clear:'10'}},solo:{players:[player],photoUrl,performance:'合成單人演出',intro:'合成簡介'},talent,debut:show,photographer:{photoUrl,availability:['2027-03-13'],experience:'【攝影合作】無償互惠'}};
 const submit=(entries,priceRevision=revision)=>call('registerCoserEvent',{memberToken:token,requestId:webcrypto.randomUUID(),agreements:Object.fromEntries(Object.keys(entries).map(k=>[k,ruleVersion])),priceRevision,entries,contact:{name:member.name,nickname:'fixture-a',phone:member.phone,email:member.email}});
 stage='free-selected-native';const free=await submit({talent,debut:show,photographer:all.photographer});assert.equal(free.raw.ok,true);assert.equal(free.raw.registrations.length,3);assert.equal(stats.nativeReceipt,1);assert.equal(rpcCalls.at(-1).contestTotal,0);
 stage='all-five-native';const full=await submit(all);assert.equal(full.raw.ok,true);assert.equal(full.raw.registrations.length,5);assert.equal(full.raw.contestTotal,450);assert.equal(stats.nativeReceipt,2);assert.equal(stats.oldReceipt,0);
 mappingReceipt=full.raw.receipt;
 if(reviewDir){stage='native-member-mapping';const mine=await call('coserMine',{memberToken:token});assert.equal(mine.status,200);assert.equal(mine.raw.entries?.length,5);assert.ok(mine.raw.entries.every(x=>full.raw.registrations.some(r=>r.kind===x.kind&&r.registrationId===x.registrationId)));assert.ok(!JSON.stringify(mine.raw).includes(member.email)&&!JSON.stringify(mine.raw).includes('fixture-must-not-leak'));
 stage='native-staff-mapping';const st=await issueAdminToken(staff,T,env),roster=await call('coserAdminRoster',{email:staff.email,token:st,kind:'all'});assert.equal(roster.status,200);assert.equal(roster.raw.entries?.length,5);assert.ok(roster.raw.entries.every(x=>full.raw.registrations.some(r=>r.kind===x.kind&&r.registrationId===x.registrationId)));assert.ok(!JSON.stringify(roster.raw).includes(member.email)&&!JSON.stringify(roster.raw).includes('fixture-must-not-leak'));stats.rosterPrivacy=true;}
 stage='malformed-mapping';badMapping=true;const invalid=await submit({talent});assert.equal(invalid.raw.ok,false);assert.equal(stats.nativeReceipt,3);stats.mappingRejected++;
 // Verify the existing common native vendor mail endpoint against a mapped native Coser ID.
 // This uses only synthetic staff/recipient, a mock attempt ledger and mock provider.
 stage='native-generic-mail-preview';const staffToken=await issueAdminToken(staff,T,env),mapped=full.raw.registrations[0].registrationId;
 const generic=async(action,p)=>{const r=await worker.fetch(new Request('https://fixture.invalid/?_t=1',{method:'POST',headers:{origin:'https://2b-love.com','content-type':'application/json'},body:JSON.stringify({action,tenant:T,sessionId:S,regId:mapped,email:staff.email,token:staffToken,...p})}),env,{waitUntil(){}});const raw=await r.json();last={action,status:r.status,...clean(raw)};return {status:r.status,raw};};
 const preview=await generic('previewVendorRegistrationEmail',{subject:'合成補件',body:'合成測試內容'});assert.equal(preview.status,200);assert.equal(preview.raw.to,member.email);assert.ok(preview.raw.previewKey);assert.equal(stats.syntheticProviderCalls,0);stats.mappedMailPreview++;
 stage='native-generic-mail-confirm';const mail=await generic('sendVendorRegistrationEmail',{previewKey:preview.raw.previewKey});assert.equal(mail.raw.status,'accepted');assert.equal(stats.syntheticProviderCalls,1);assert.equal((await generic('sendVendorRegistrationEmail',{previewKey:preview.raw.previewKey})).raw.status,'accepted');assert.equal(stats.syntheticProviderCalls,1);
 return {passed:true,authProbe,candidateSha:built.report.afterSha,editCount:built.report.editCount,stats,receipts:rpcCalls,coverage:'actual-default-five-kind-mapped-generic-mail-mock'};
}
try{const r=await run(readFileSync(process.argv[2],'utf8'),process.argv[3]);console.log(JSON.stringify(r));}
catch(e){console.log(JSON.stringify({passed:false,stage,last,authProbe,stats,receipts:rpcCalls,errorType:['Error','AssertionError','ReferenceError','TypeError','SyntaxError'].includes(e?.name)?e.name:'Other'}));process.exitCode=2;}
