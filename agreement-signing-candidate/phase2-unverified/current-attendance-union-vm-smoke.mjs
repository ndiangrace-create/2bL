import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {webcrypto,createHash} from 'node:crypto';

const T='tuibile',S='SES_46f5567c897d42a181d6',D='2027-03-13',D2='2027-03-14';
const env={SUPABASE_URL:'https://douhmxipedgpfbvfynbq.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-only',JWT_SECRET:'fixture-only-jwt',AUTH_SECRET:'fixture-only-auth',COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,COSER_PROFILE_KEY_HEX:'a'.repeat(64),COSER_PROFILE_KEY_ID:'fixture-profile',COSER_PRIVATE_UNTIL:'2035-01-01T00:00:00Z',COSER_FIXTURE_HMAC_KEY:'b'.repeat(64),COSER_SOLO_READY:'true',COSER_PRICING_READY:'true',COSER_CONTEST_RELEASE_READY:'true',COSER_NATIVE_REGISTRATION_READY:'true',COSER_NATIVE_DATE_READY:'true',COSER_FULL_EXPORT_READY:'true',COSER_NATIVE_ATTENDANCE_READY:'true'};
const make=(role,n,scope='session')=>({id:'fixture-'+n,email:n+'@fixture.invalid',tenant_id:T,role,normalized_role:role,scope_type:scope,is_active:true});
const owner=make('organizer_owner','owner','all'),onsite=make('onsite_staff','onsite'),finance=make('finance_admin','finance'),revoked=make('onsite_staff','revoked'),outsider=make('onsite_staff','outsider'),coordinator=make('session_coordinator','coordinator');
const staff=[owner,onsite,finance,revoked,outsider,coordinator];let stage='compose',calls=0,external=0,unknown=0,last=null;
const R='11111111-1111-4111-8111-111111111111',P='22222222-2222-4222-8222-222222222222',reg='REG-COSER-'+R.replace(/-/g,'')+'-duo',photo='REG-COSER-'+P.replace(/-/g,'')+'-photographer';
const rev='33333333-3333-4333-8333-333333333333';const workrev='44444444-4444-4444-8444-444444444444';
const decode=s=>{let x=String(s??'');for(let i=0;i<2;i++){try{x=decodeURIComponent(x)}catch{break}}return x},field=(u,k)=>decode(u.searchParams.get(k)||'').replace(/^(?:eq|ilike)\./,'').replace(/^"|"$/g,'');
const resp=x=>Response.json(x);
async function fakeFetch(raw,opt={}){
 const u=new URL(typeof raw==='string'?raw:raw.url),m=opt.method||'GET';if(u.origin!==env.SUPABASE_URL){external++;throw Error('blocked network');}
 if(u.pathname==='/rest/v1/staff'&&m==='GET')return resp(staff.filter(x=>field(u,'tenant_id')===T&&decode(u.search).includes(x.email)));
 if(u.pathname==='/rest/v1/staff_session_permissions'&&m==='GET'){const x=staff.find(x=>decode(u.search).includes(x.email));return resp(x&&x!==outsider?[{session_id:S,is_active:true,can_review:true,can_checkin:true,can_onsite:true}]:[]);}
 if(u.pathname==='/rest/v1/sessions'&&m==='GET')return resp([{id:S,tenant_id:T,event_id:'fixture'}]);
 if(u.pathname.startsWith('/rest/v1/rpc/')&&m==='POST'){
  calls++;const fn=u.pathname.split('/').at(-1),p=JSON.parse(opt.body||'{}');assert.equal(p.p_t,T);assert.equal(p.p_s,S);
  if(fn==='coser_native_date_roster'){
   assert.deepEqual(Object.keys(p).sort(),['p_date','p_s','p_t']);assert.equal(p.p_date,D);
   return resp({ok:true,rows:['duo-1','duo-2'].map(role=>({registrationId:reg,receipt:R,kind:'duo',role,activityDate:D,checkedIn:false,attendanceRevision:null,identityVerified:false,onsiteSignatureVerified:false,overallCheckedIn:false,feeReady:true,privateSentinel:'must-not-leak'})),registrationCount:1,personCount:2,checkedInCount:0,unassignedRegistrationCount:1,unassignedPersonCount:1,privateSentinel:'must-not-leak'});
  }
  if(fn==='coser_native_mark_arrival'){
   assert.deepEqual(Object.keys(p).sort(),['p_actor','p_checked','p_date','p_expected','p_identity','p_onsite_signature','p_reg','p_role','p_s','p_t']);assert.equal(p.p_reg,reg);assert.equal(p.p_date,D);assert.ok(['fixture-owner','fixture-onsite','fixture-coordinator'].includes(p.p_actor));
   if(p.p_expected===rev)return resp({ok:false,code:'stale'});
   assert.equal(p.p_identity,true);assert.equal(p.p_onsite_signature,true);
   return resp({ok:true,checkedIn:p.p_checked,attendanceRevision:rev,overallCheckedIn:p.p_role==='duo-2'});
  }
  if(fn==='coser_native_photo_workdays'){assert.deepEqual(Object.keys(p).sort(),['p_actor','p_dates','p_expected','p_reg','p_s','p_t']);assert.equal(p.p_reg,photo);assert.equal(p.p_actor,'fixture-owner');assert.deepEqual(p.p_dates,[D,D2]);return resp({ok:true,workDates:p.p_dates,workRevision:workrev});}
  if(fn==='coser_native_assign_date'){return resp({ok:true,assignedDate:p.p_date});}
 }
 unknown++;throw Error('unknown fixture route');
}
try{
 const source=readFileSync(process.argv[2],'utf8'),expected=process.argv[3];assert.equal(createHash('sha256').update(source).digest('hex'),expected);const built={candidate:source};console.log('PASS attendance full union input pin');
 const sandbox={URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,AbortController,AbortSignal,Blob,FormData,crypto:webcrypto,atob,btoa,structuredClone,setTimeout,clearTimeout,console:{log(){},warn(){},error(){},debug(){}},fetch:fakeFetch};
 for(const k of ['Event','EventTarget','DOMException','File','ReadableStream','WritableStream','TransformStream','CompressionStream','DecompressionStream','performance','queueMicrotask','URLPattern'])if(globalThis[k]!==undefined)sandbox[k]=globalThis[k];
 const context=vm.createContext(sandbox,{codeGeneration:{strings:false,wasm:false}});vm.runInContext('self=globalThis',context);
 const mod=new vm.SourceTextModule(built.candidate+'\nexport {issueAdminToken,loadFreshAdminAuthorization,__blNativeCoserDateProjection};',{context,importModuleDynamically:()=>{throw Error('imports denied')}});
 const modules=new Map(),allowed=new Set(['coser-native-dates-signing.mjs','active-native-compat.mjs','native-integration.mjs','native-link.mjs','worker-adapter.mjs','service.mjs','privacy-canonical.mjs','reviewed-active-runtime.mjs','strict-active-overlay.mjs','active-provenance.mjs','active-roster-compat.mjs','coser-roster-name.mjs','invite.mjs','invite-outbox.mjs','coser-receive-hook.mjs','coser-link.mjs','roster.mjs','coser-date-ops.mjs']);await mod.link(async spec=>{if(!modules.has(spec)){let code;if(spec==='./reviewed-build.mjs')code='export const BL_REVIEWED_BUILD={beforeSha:"792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165",activeVersion:"e2293602-1619-4474-aca5-f400b784f615",candidateSha:'+JSON.stringify(expected)+',reviewedCandidateSha:'+JSON.stringify(expected)+',reviewedNativeOnly:true,policy:{}};';else if(spec.startsWith('./')&&allowed.has(spec.slice(2)))code=readFileSync(new URL(spec,import.meta.url),'utf8');else throw Error('imports denied');modules.set(spec,new vm.SourceTextModule(code,{context,identifier:spec,importModuleDynamically:()=>{throw Error('imports denied')}}));}return modules.get(spec)});await mod.evaluate({timeout:2500});const {default:worker,issueAdminToken,loadFreshAdminAuthorization,__blNativeCoserDateProjection}=mod.namespace;
 const tokens=new Map();for(const x of staff)tokens.set(x,await issueAdminToken(x,T,env));revoked.is_active=false;
 const call=async(action,x,p={},e=env,origin='https://2b-love.com')=>{const u=new URL('https://fixture.invalid/');u.searchParams.set('action',action);const r=await worker.fetch(new Request(u,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({tenant:T,sessionId:S,email:x.email,token:tokens.get(x),...p})}),e,{waitUntil(){}});const raw=await r.json();last={action,status:r.status,ok:raw?.ok===true,code:raw?.code??null};return {status:r.status,raw};};
 const base={activityDate:D},mark={...base,registrationId:reg,role:'duo-1',checked:true,expectedRevision:null,identityVerified:true,onsiteSignatureVerified:true};
 stage='auth-shapes';for(const x of staff){const a=await loadFreshAdminAuthorization(env,x.email,tokens.get(x),T);console.log('AUTH_FIXTURE '+JSON.stringify({role:x.role,fixture:x===outsider?'out-of-scope':x===revoked?'revoked':'regular',verified:!!a,review:a?.capabilities?.canManageRegistrations===true,onsite:a?.capabilities?.canManageOnsite===true,coordinatorOnsite:a?.coordinatorCanOnsite===true,coordinatorCheckin:a?.coordinatorCanCheckin===true,coordinatorReview:a?.coordinatorCanReview===true,scope:a?.allowedSessionIds===null||a?.allowedSessionIds?.includes(S)}));}
 stage='gate-off';assert.equal((await call('coserNativeDateRoster',owner,base,{...env,COSER_NATIVE_ATTENDANCE_READY:'false'})).status,503);assert.equal(calls,0);
 stage='owner-roster';let r=await call('coserNativeDateRoster',owner,base);assert.equal(r.status,200);assert.equal(r.raw.personCount,2);assert(!JSON.stringify(r.raw).includes('must-not-leak'));
 stage='onsite-roster';assert.equal((await call('coserNativeDateRoster',onsite,base)).status,200);
 stage='role-denials';let old=calls;for(const x of [finance,revoked,outsider,coordinator]){assert.equal((await call('coserNativeDateRoster',x,base)).status,403);assert.equal((await call('coserNativeMarkArrival',x,mark)).status,403);}
 assert.equal((await call('coserNativePhotoWorkdays',onsite,{registrationId:photo,workDates:[D],expectedRevision:null})).status,403);
 assert.equal((await call('coserNativeMarkArrival',owner,{...mark,role:'solo'})).status,400);assert.equal((await call('coserNativeMarkArrival',owner,{...mark,sessionId:'other'})).status,400);
 assert.equal((await call('coserNativeDateRoster',owner,base,env,'https://evil.invalid')).status,403);assert.equal(calls,old);
 stage='duo-partial';r=await call('coserNativeMarkArrival',onsite,mark);assert.equal(r.status,200);assert.equal(r.raw.overallCheckedIn,false);
 stage='duo-complete';r=await call('coserNativeMarkArrival',owner,{...mark,role:'duo-2'});assert.equal(r.status,200);assert.equal(r.raw.overallCheckedIn,true);
 stage='cas-stale';assert.equal((await call('coserNativeMarkArrival',onsite,{...mark,expectedRevision:rev})).status,409);
 stage='photo-workdates';r=await call('coserNativePhotoWorkdays',owner,{registrationId:photo,workDates:[D2,D],expectedRevision:null});assert.equal(r.status,200);assert.deepEqual(r.raw.workDates,[D,D2]);
 stage='photo-projection';const proj=__blNativeCoserDateProjection({registrationId:photo,receipt:P,kind:'photographer',availability:[D,D2],assignedDate:null,workDates:[D,D2],workRevision:workrev});assert.equal(JSON.stringify(proj.workDates),JSON.stringify([D,D2]));assert(!Object.hasOwn(proj,'assignedDate'));
 stage='old-assign';assert.equal((await call('coserAssignDate',owner,{receipt:R,kind:'duo',assignedDate:D,expectedAssignedDate:null})).status,200);
 assert.equal(external,0);assert.equal(unknown,0);console.log('PASS exact active attendance route gate, fresh scoped auth, roster privacy, duo, photo workdays, stale CAS, existing assignment unchanged; zero external fetch');
}catch(e){console.log('ATTENDANCE_SMOKE_FAIL '+JSON.stringify({stage,last,errorType:e?.name,external,unknown,calls}));process.exitCode=1;}
