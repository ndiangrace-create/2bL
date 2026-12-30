import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {patchWorker,patchFront,patchAdmin} from './fengle-food-safety-overlay.mjs';
const [worker,front,admin]=process.argv.slice(2).map(p=>fs.readFileSync(p,'utf8'));
const w=patchWorker(worker), f=patchFront(front), ad=patchAdmin(admin);
const a=w.indexOf("const FOOD_SAFETY_PROOF_BUCKET"),z=w.search(/\b(?:const|let|var)\s+STALL_DISPLAY_PHOTO_BUCKET\s*=/);
const save=w.slice(w.indexOf('async function saveRegistrationStallPhotos('),w.indexOf('async function prepareRegistration('));
const sid='SES_5c1f464a6844423b9bc3',tid='tuibile',id='REG_fixture';
const activation={id:sid,modules_json:{foodSafetyProof:true}};
const stub={
 __name:v=>v,Uint8Array,Set,atob,registrationFormJson:v=>v??{},safeJson:v=>v??[],
 jsonErr:(error,status)=>({error,status}),jsonOk:v=>v,
 stallDisplayStorage:()=>({base:'https://fixture.invalid/storage/v1',headers:{}}),
 verifyStaff:async()=>true,_authAllowsSession:(a,s)=>a.allowedSessionIds===null||a.allowedSessionIds.includes(s),
 loadFreshAdminAuthorization:async(...a)=>stub.auth,dbGet:async()=>stub.rows,
 fetch:async(url,opt)=>{stub.calls.push({url,method:opt.method});return {ok:!stub.fail,json:async()=>({signedURL:'/object/sign/registration-food-safety-proofs/'+tid+'/'+sid+'/'+id+'.pdf?token=fixture'})}},
 cleanupUnlinkedStallPhoto:async()=>{},saveStallDisplayPhoto:async()=>{},calls:[],rows:[],
};
vm.createContext(stub);
vm.runInContext(w.slice(a,z)+save,stub);
const proof=(label,bytes)=>'data:'+label+';base64,'+Buffer.from(bytes).toString('base64');
const pdf=proof('application/pdf','%PDF-1.7\nfixture\n%%EOF'),png=proof('image/png',[137,80,78,71,13,10,26,10,0,0,0,0]),jpg=proof('image/jpeg',[255,216,255,0,0,0,0,0,0,0,255,217]);
const collect=(declared,data,category='',ses=activation,tn=tid,ans=[])=>stub.collectFoodSafetyProof(ses,{foodSafetyProof:{declared,data}},tn,id,{value:category},{},ans);
for(const file of [pdf,png,jpg])assert.ok(collect('yes',file)?.bytes.length);
assert.match(collect('yes','').error,/請上傳/);
assert.match(collect('yes',proof('application/pdf','not a PDF here')).error,/請上傳/);
assert.match(collect('yes',proof('application/pdf','%PDF-'+'.'.repeat(2097152))).error,/請上傳/);
assert.match(collect('','').error,/是否販售/);
assert.match(collect('no','','餐車').error,/請上傳/);
assert.equal(collect('no','','二手'),null);
assert.equal(collect('no','','餐飲',{...activation,id:'SES_46f5567c897d42a181d6'}),null);
assert.equal(collect('no','','餐飲',activation,'other'),null);
assert.equal(collect('no','','餐飲',{...activation,modules_json:{}}),null);
const ans=[{key:'registrationFoodSafetyProof',kind:'private_food_safety_proof_v1',ext:'evil'}],att=collect('yes',pdf,'',activation,tid,ans);
assert.equal(ans.length,1);assert.equal(ans[0].ext,'pdf');assert.ok(!('path'in ans[0])&&!('bytes'in ans[0]));
const prep={id,stallDisplayPhoto:{foodSafetyProof:att}};
assert.equal(await stub.saveRegistrationStallPhotos({},tid,[prep]),'');
assert.equal(stub.calls.at(-1).method,'POST');
await stub.cleanupRejectedRegistrationPhotos({},tid,[prep],{ok:false,commitUncertain:true});
assert.equal(stub.calls.length,1);
await stub.cleanupRejectedRegistrationPhotos({},tid,[prep],{ok:false});
assert.equal(stub.calls.at(-1).method,'DELETE');
stub.fail=true;assert.ok(await stub.saveRegistrationStallPhotos({},tid,[prep]));stub.fail=false;
const body={_tenantId:tid,sessionId:sid,regId:id};
stub.rows=[{tenant_id:tid,session_id:sid,id,custom_fields_json:ans}];
assert.equal((await stub.hGetFoodSafetyProof({},body)).status,403);
stub.auth={role:'session_coordinator',coordinatorCanReview:false,allowedSessionIds:[sid]};
assert.equal((await stub.hGetFoodSafetyProof({},body)).status,403);
stub.auth={role:'session_coordinator',coordinatorCanReview:true,allowedSessionIds:['outside']};
assert.equal((await stub.hGetFoodSafetyProof({},body)).status,404);
stub.auth.allowedSessionIds=[sid];
assert.equal((await stub.hGetFoodSafetyProof({},{...body,sessionId:'outside'})).status,404);
assert.match((await stub.hGetFoodSafetyProof({},body)).fileUrl,/token=fixture&download=food-safety-proof\.pdf$/);
stub.auth={role:'tenant_admin',allowedSessionIds:null};
assert.ok((await stub.hGetFoodSafetyProof({},body)).fileUrl);
assert.equal((await stub.hGetFoodSafetyProof({},{...body,_tenantId:'other'})).status,403);
for (const name of ['foodSafetyFieldHtml','syncFoodSafetyField','foodSafetyRead'])assert.ok(f.includes(name));
assert.ok(ad.includes('getFoodSafetyProof')&&ad.includes('data-sid='));
assert.throws(()=>patchWorker(w),/Already/);
console.log('PASS: format/size/type checks, conditional requiredness, tenant & event isolation, private storage rollback, reviewer scope, no direct links in registration, UI insertion, duplicate patch prevention');
