import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [,,source,testFile]=process.argv;
writeFileSync(testFile,readFileSync(source,'utf8')+'\nexport {validateSoloEntry,normalizeShow2,compileTeamOnce2,prepareStagePhotoEntries,nativeTeamOnceBindings2,makeNativePhotoStorage2,makeCoserAdapter2};\n',{mode:0o600,flag:'wx'});
globalThis.fetch=async()=>{throw Error('network prohibited in synthetic test')};
const m=await import(pathToFileURL(testFile).href);
const photo='44444444-0000-4000-8000-000000000000',scope={tenant:'tuibile',sessionId:'SES_46f5567c897d42a181d6',memberId:'fixture-member',requestId:'11111111-0000-4000-8000-000000000000'};
const player={name:'合成選手',alias:'合成暱稱',birth:'2000-01-01',mobile:'0912345678',email:'fixture@example.test',work:'作品',character:'角色',publicAs:'alias'};
const solo={players:[player],performance:'演出',intro:'簡介',photoRef:photo};
const opts={photoLink:u=>typeof u==='string'&&u.startsWith('https://')?u:'',activityDate:'2027-03-13',stagePhotoUploadV1:true};
const a=m.validateSoloEntry(solo,opts);assert.equal(a.photoRef,photo);assert.equal(a.review.externalPhotoUrl,undefined);
assert.throws(()=>m.validateSoloEntry({...solo,photoRef:undefined,photoUrl:'https://fixture.invalid/photo'},opts));
const old=m.validateSoloEntry({...solo,photoRef:undefined,photoUrl:'https://fixture.invalid/photo'},{...opts,stagePhotoUploadV1:false});assert.equal(old.review.externalPhotoUrl,'https://fixture.invalid/photo');
for(const k of ['debut','talent']){
 const item={performer:'applicant',character:'角色',social:'@fixture',title:'舞台',description:'演出',duration:20,needs:'',photoRef:photo};
 const prepare=m.normalizeShow2(item,false,k,false);assert.equal(prepare.photoRef,photo);assert.equal(prepare.externalPhotoUrl,undefined);
 assert.equal(m.normalizeShow2({...item,photoRef:null},false,k,false),null);
 const {photoRef,...legacyItem}=item;assert.equal(m.normalizeShow2({...legacyItem,photoUrl:'https://fixture.invalid/photo'},false,k,true).externalPhotoUrl,'https://fixture.invalid/photo');
}
const duo={players:[player],team:'合成雙人',primary:'1',workType:'animation',nonRestricted:true,performance:'演出',intro:'簡介',times:{setup:0,show:60,clear:0},props:'none',audio:'none',photoMode:'now',photoRef:photo,acceptDoor:true};
const d=await m.compileTeamOnce2({scope,version:'fixture-v',body:duo,verifyPhoto:async ({ref})=>ref,day:'2027-03-13',linkMode:false,representativeOnly:true});
assert.ok(d.record);
console.log('PASS patched active solo, show and representative duo photo shape');
let saved=[];
const prepared=await m.prepareStagePhotoEntries({scope,entries:{duo:{photoRef:photo,photoMode:'now',supplementalPhotoUrl:'https://fixture.invalid/optional'},debut:{photoRef:photo}},enabled:true,verifyPhoto:async p=>p.photoRef,saveSupplementalLink:async p=>{saved.push(p);return true}});
assert.equal(prepared.duo.supplementalPhotoUrl,undefined);assert.equal(saved[0].supplementalPhotoUrl,'https://fixture.invalid/optional');assert.equal(saved[1].supplementalPhotoUrl,null);
await assert.rejects(m.prepareStagePhotoEntries({scope,entries:{duo:{photoRef:photo,photoMode:'now'}},enabled:true,verifyPhoto:async()=>null,saveSupplementalLink:async()=>true}));
console.log('PASS patched exact helper rejects unowned upload and preserves optional metadata');


// Test actual native bindings against a deterministic no-network storage/RPC fixture.
// A valid tiny byte buffer is accepted only by injected test image validator; SHA still computed and checked.
const env={COSER_NATIVE_MODE:'test',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-key',COSER_FIXTURE_HMAC_KEY:'x'.repeat(32),COSER_PRICING_READY:'true',COSER_SOLO_READY:'true'},retentionUntil=Date.now()+86400000;
const reservations=new Map(),objects=new Map(),staged=[],links=new Map();let enabled=false,n=0;
const makeRef=()=>('55555555-0000-4000-8000-'+String(++n).padStart(12,'0'));
const dbRpc=async (_env,name,p)=>{
 if(name==='coser_stage_photo_upload_ready')return enabled;
 if(name==='coser_photo_link_ready')return true;
 if(name==='bl_agreement_candidate_photographer_attendance_readiness')return {ready:true,tenant:'tuibile',sessionId:scope.sessionId,mode:'attendance-registration'};
 if(name==='coser_native_photo_reserve'){
   const key=p.p_kind+':'+p.p_sha;const match=reservations.get(key);if(match)return {ref:match.ref,state:match.state};const file={...p,ref:makeRef(),state:'pending'};reservations.set(key,file);return {ref:file.ref,state:'pending'};
 }
 if(name==='coser_native_photo_ready'||name==='coser_native_photo_verify'||name==='coser_wire_verify_photo'){
   const q=[...reservations.values()].find(x=>x.ref===p.p_ref&&x.p_t===p.p_t&&x.p_s===p.p_s&&x.p_m===p.p_m&&x.p_req===p.p_req&&x.p_kind===p.p_kind);
   if(!q)return null;
   if(name==='coser_native_photo_ready'){q.state='ready';return q.ref;}
   return q.state==='ready'?q.ref:null;
 }
 if(name==='coser_stage_photo_link_attach'){
   const q=[...reservations.values()].find(x=>x.ref===p.p&&x.p_m===p.m&&x.p_kind===p.k&&x.state==='ready');
   if(!q)return false;links.set(p.p,p.u);return true;
 }
 if(['coser_wire_stage_show','coser_stage_solo_protected_photo','coser_stage_solo_protected','coser_wire_stage_show_link','coser_wire_team_once_stage','bl_agreement_candidate_duo_rep_stage'].includes(name)){staged.push({name,p});return p.r||makeRef();}
 if(name==='coser_wire_team_once_submit'||name==='coser_priced_receive'){return {ok:true,receipt:makeRef()};}
 throw Error('Unexpected fixture RPC '+name);
};
const fetcher=async (url,init={})=>{
 const u=new URL(url);assert.equal(u.hostname,'fixture.supabase.co');const ref=u.pathname.split('/').pop();
 if(init.method==='POST'){objects.set(ref,new Uint8Array(init.body));return new Response('{}',{status:200});}
 if((init.method||'GET')==='GET'){const b=objects.get(ref);return b?new Response(b,{status:200,headers:{'Content-Length':String(b.byteLength),'Content-Type':'image/jpeg'}}):new Response('',{status:404});}
 throw Error('Unexpected fixture image method');
};
const options={dbRpc,sessionId:scope.sessionId,testProject:'fixture',validateImage:async(bytes,mediaType)=>({bytes,mediaType}),soloProfile:{sealPrivateProfile:async()=>({keyId:'fixture',expiry:retentionUntil,iv:'00',cipher:'fixture'})},soloActivityDate:'2027-03-13',evaluateExpiry:async()=>retentionUntil,keyBytes:new Uint8Array(32),keyId:'fixture',retentionUntil,linkMode:true,fetcher};
const off=await m.nativeTeamOnceBindings2(env,options);
assert.notEqual(off.readiness.stagePhotoUploadV1,true);assert.equal(off.readiness.photoLinks,true);
enabled=true;
const core=await m.nativeTeamOnceBindings2(env,options);
assert.equal(core.readiness.stagePhotoUploadV1,true);assert.equal(core.readiness.photoUploads,true);assert.equal(core.readiness.photoLinks,true);assert.equal(core.readiness.protectedProofs,true);
const bytes=new Uint8Array([255,216,255,224,0,1,2,3,255,217]);
const privateRefs={};
for(const kind of ['solo','duo','talent','debut']){
 const claim={...scope,kind,mediaType:'image/jpeg',bytes};
 const upload=await core.uploadPhoto(claim);assert.ok(upload?.photoRef);
 assert.equal((await core.verifyAssets({...scope,kind,refs:{photo:upload.photoRef}})).refs.photo,upload.photoRef);
 assert.equal((await core.verifyAssets({...scope,kind,memberId:'not-owner',refs:{photo:upload.photoRef}}))?.refs?.photo??null,null);
 privateRefs[kind]=upload.photoRef;
}
assert.equal(objects.size,4);
const stagedSolo=await core.compileSolo({scope,version:'fixture-v',body:{...solo,photoRef:privateRefs.solo}});
assert.equal(stagedSolo.photoRef,privateRefs.solo);
await core.stageProtected({...scope,kind:'solo',hmac:'a'.repeat(64),record:{...stagedSolo,ruleVersion:'fixture-v'}});
const stagedDuo=await core.compileTeamOnce({scope,version:'fixture-v',body:{...duo,photoRef:privateRefs.duo},representativeOnly:true});
assert.equal(stagedDuo.record.photo.attachment,privateRefs.duo);
await core.stageProtected({...scope,kind:'duo',hmac:'a'.repeat(64),record:stagedDuo.record});
for(const kind of ['talent','debut'])await core.stageProtected({...scope,kind,hmac:'a'.repeat(64),record:{photoRef:privateRefs[kind],performer:'applicant',character:'fixture',social:'@fixture'}});
assert.equal(staged.find(x=>x.name==='coser_stage_solo_protected_photo').p.p_photo,privateRefs.solo);
assert.equal(staged.find(x=>x.name==='coser_wire_team_once_stage').p.photo,privateRefs.duo);
assert.deepEqual(staged.filter(x=>x.name==='coser_wire_stage_show').map(x=>x.p.p_photo).sort(),[privateRefs.debut,privateRefs.talent].sort());
assert.equal(staged.some(x=>x.name==='coser_wire_stage_show_link'),false);
const prepared2=await m.prepareStagePhotoEntries({scope,entries:{solo:{photoRef:privateRefs.solo,supplementalPhotoUrl:'https://fixture.invalid/supplement'}},enabled:true,
verifyPhoto:async x=>(await core.verifyAssets({...x,refs:{photo:x.photoRef}})).refs.photo,saveSupplementalLink:core.stagePhotoSupplement});
assert.equal(prepared2.solo.photoRef,privateRefs.solo);assert.equal(links.get(privateRefs.solo),'https://fixture.invalid/supplement');
assert.equal((await core.receiveTeamOnce({...scope,hmac:'a'.repeat(64),entries:{solo:{rule_version:'fixture-v',protected_ref:makeRef()}}})).ok,true);
const storage=await m.makeNativePhotoStorage2(env,options);
const savedSolo=[...reservations.values()].find(x=>x.ref===privateRefs.solo);
const photoBytes=await storage.readForReviewer({ref:privateRefs.solo,checksum:savedSolo.p_sha,mime:'image/jpeg'});
assert.deepEqual(photoBytes.bytes,bytes);assert.equal(photoBytes.mime,'image/jpeg');
assert.equal(await storage.readForReviewer({ref:privateRefs.solo,checksum:'f'.repeat(64),mime:'image/jpeg'}).catch(()=>null),null);
console.log('PASS actual patched native core storage upload/verify/stage/receive/review; synthetic RPC and bucket; disabled preserves link mode');

const noop=async()=>null,received=[];
const versions={solo:'d9549da1-98b8-489b-97b2-1cd43dcc654c',debut:'f1030eb6-6d8d-4bc3-ab09-cb7bb225cc16',talent:'d40aa969-269f-4f20-8b51-63e25bbabe55'},priceRevision='33333333-0000-4000-8000-000000000000',receipt='77777777-0000-4000-8000-000000000000';
const agreements=Object.fromEntries(Object.entries(versions));
const oneDay=['2027-03-13'];
const adapter=m.makeCoserAdapter2({...core,applicant:async()=>({memberId:scope.memberId,tenant:scope.tenant}),authorizeStaff:noop,readPublicSettings:async()=>Object.fromEntries(Object.keys(versions).map(k=>[k,{open:true,rule:'fixture',version:versions[k]}])),readMine:noop,readRoster:noop,writeOptions:noop,review:noop,today:()=>oneDay[0],nativeRegistration:true,dateAvailability:true,readAvailability:async()=>({solo:oneDay,debut:oneDay,talent:oneDay}),blAgreementNativeDateReceive:async ({binding,reviewed})=>{received.push({binding,reviewed});return {ok:true,receipt,registrations:Object.keys(binding.entries).map(kind=>({kind,registrationId:'REG-COSER-'+receipt.replace(/-/g,'')+'-'+kind}))};}});
const payload={sessionId:scope.sessionId,requestId:scope.requestId,entries:{solo:{...solo,photoRef:privateRefs.solo,supplementalPhotoUrl:'https://fixture.invalid/supplement',availability:oneDay},debut:{performer:'applicant',character:'角色',social:'@fixture',photoRef:privateRefs.debut,availability:oneDay},talent:{performer:'applicant',character:'角色',social:'@fixture',title:'舞台',description:'演出',duration:20,photoRef:privateRefs.talent,availability:oneDay}},agreements,priceRevision,contact:{nickname:'fixture'}};
const result=await adapter('submit',{memberToken:'fixture'},payload);
assert.equal(result.status,200,JSON.stringify({status:result.status,error:result.body?.error,code:result.body?.code}));
assert.equal(received.length,1);assert.deepEqual(Object.keys(received[0].binding.entries).sort(),['debut','solo','talent']);assert.equal(received[0].binding.priceRevision,priceRevision);
const wrong={...payload,entries:{solo:{...payload.entries.solo,photoRef:privateRefs.debut}},agreements:{solo:versions.solo}};
assert.notEqual((await adapter('submit',{memberToken:'fixture'},wrong)).status,200);
assert.equal(received.length,1);
console.log('PASS actual isolated native adapter with solo + runway + talent, dates, pricing, storage references, wrong-kind rejection');
