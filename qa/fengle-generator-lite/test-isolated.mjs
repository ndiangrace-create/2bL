import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {patchFront,patchAdmin,patchWorker,WORKER_PART} from './overlay.mjs';
import {PGlite} from '@electric-sql/pglite';
const source=fs.readFileSync(process.argv[2],'utf8'),admin=fs.readFileSync(process.argv[3],'utf8');
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
assert.equal(blob(source),'ec1d37aad7c6bd860c681be5860a36fce3f0a0e6');assert.equal(blob(admin),'e3269abaa776bab972e1cf23c71e622faa2aca26');
const front=patchFront(source),a=patchAdmin(admin);
fs.writeFileSync(process.argv[4],front);fs.writeFileSync(process.argv[5],a);
assert.ok(front.includes('silentGeneratorOptIn')&&front.includes('silentGeneratorConsent'));assert.ok(a.includes('getGeneratorPhoto'));
console.log('PASS exact baseline source overlays '+JSON.stringify({front:blob(front),admin:blob(a)}));
const nativeFixture=`var FOOD_SAFETY_PROOF_BUCKET='proof';
async function prepareRegistration(ses,b,TENANT,rowId,stallCategory,categoryRule,stallDisplayPhoto){
 var foodSafetyProof=collectFoodSafetyProof(ses,b,TENANT,rowId,stallCategory,categoryRule,stallDisplayPhoto.answers);
 if(foodSafetyProof?.error)return {error:foodSafetyProof.error};
 if(foodSafetyProof?.bytes)stallDisplayPhoto.foodSafetyProof=foodSafetyProof;
 return {stallDisplayPhoto};
}
async function saveRegistrationStallPhotos(env,T,preps){try {for(const prep of preps){if(prep.stallDisplayPhoto?.foodSafetyProof?.bytes)await saveFoodSafetyProof(env,prep.stallDisplayPhoto.foodSafetyProof);}}catch(e){await Promise.all(preps.map(prep=>cleanupFoodSafetyProof(env,T,prep)));throw e;}}
async function cleanupRejectedRegistrationPhotos(env,T,preps,result){if(result?.ok===false&&result?.commitUncertain!==true)await Promise.all(preps.map(prep=>cleanupFoodSafetyProof(env,T,prep)));}
async function hRegisterBundle(env,b,ctx){const preps=[],merges=[];if(!preps.length&&!merges.length)return jsonErr('none');return {};}
function route(action,env,b){switch(action){case 'getFoodSafetyProof': return hGetFoodSafetyProof(env,b);}}
`;
const wired=patchWorker(nativeFixture);new Function(wired);assert.match(wired,/collectGeneratorRequest\(ses,b,TENANT,rowId,stallCategory,stallDisplayPhoto\.answers\)/);assert.match(wired,/saveGeneratorRequest\(env,prep\.stallDisplayPhoto\.generatorRequest\)/);assert.match(wired,/commitUncertain!==true\)await Promise\.all\([^\n]+cleanupGeneratorRequest/);
assert.throws(()=>patchWorker(nativeFixture.replace('collectFoodSafetyProof(ses,b,TENANT,rowId,stallCategory','collectFoodSafetyProof(ses,b,TENANT,bad(),stallCategory')),/anchor|args/);console.log('PASS strict synthetic Worker anchors preserve actual registration id and uncertain cleanup gate; exact production compiled Worker not yet tested');
const S='SES_5c1f464a6844423b9bc3',other='SES_OTHER',T='tuibile',id='REG_fixture';
const calls=[],rows=[];let role='organizer_owner',scope=true,providerOK=true;
const env={};
function type(data){const m=/^data:(image\/jpeg|image\/png|application\/pdf);base64,(.+)$/.exec(data||'');if(!m)return null;const bytes=Buffer.from(m[2],'base64');if(bytes.length<12||bytes.length>2097152)return null;const ext={'image/jpeg':'jpg','image/png':'png','application/pdf':'pdf'}[m[1]];return {mime:m[1],ext,bytes};}
const deps={foodSafetyScoped:(t,s)=>t===T&&[S,'SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d'].includes(s),registrationFormJson:x=>x,foodSafetyType:type,stallDisplayStorage:()=>({base:'https://fixture.invalid/storage/v1',headers:{apikey:'fixture'}}),fetch:async(url,opts)=>{if(!url.startsWith('https://fixture.invalid/'))throw Error('blocked network');calls.push({url,opts});return new Response(JSON.stringify({signedURL:'/object/sign/registration-silent-generator-photos/'+T+'/'+S+'/'+id+'.jpg?token=fixture'}),{status:providerOK?200:503})},dbGet:async()=>rows,loadFreshAdminAuthorization:async()=>role==='guest'?null:{role,coordinatorCanReview:scope,allowedSessionIds:[S]},verifyStaff:async()=>scope,_authAllowsSession:()=>scope,safeJson:x=>x,jsonOk:x=>({ok:true,...x}),jsonErr:(error,status)=>({ok:false,error,status})};
const factory=new Function(...Object.keys(deps),WORKER_PART+'\nreturn {collectGeneratorRequest,saveGeneratorRequest,cleanupGeneratorRequest,hGetGeneratorPhoto,GENERATOR_REQUEST_VERSION,GENERATOR_REQUEST_TERMS};');
const kit=factory(...Object.values(deps)),{collectGeneratorRequest:collect,saveGeneratorRequest:save,cleanupGeneratorRequest:cleanup,hGetGeneratorPhoto:review}=kit;
const jpg='data:image/jpeg;base64,'+Buffer.from([255,216,255,...Array(12).fill(1),255,217]).toString('base64');
const req={sessionId:S,requested:true,accepted:true,version:kit.GENERATOR_REQUEST_VERSION,data:jpg};
const ses={id:S,agreement_version:'261231-FENGLE-FOOD-2',modules_json:{generatorRequest:true}},cat={value:'餐車'},answers=[{key:'registrationFoodSafetyProof',kind:'private_food_safety_proof_v1'},{key:'registrationSilentGeneratorPhoto',value:'forged'}];
assert.equal(collect(ses,{},T,id,cat,answers),null);assert.equal(answers.length,1);
const f=collect(ses,{generatorRequest:req},T,id,cat,answers);assert.ok(f.bytes);assert.equal(answers.length,2);assert.match(answers[1].value,/尚未核准|待主辦及場地方/);assert.equal(answers[1].consentVersion,kit.GENERATOR_REQUEST_VERSION);assert.ok(Number.isFinite(Date.parse(answers[1].consentAt)));assert.equal(answers[1].terms,kit.GENERATOR_REQUEST_TERMS);assert.equal(JSON.stringify(answers).includes('base64'),false);
for(const bad of [{accepted:false},{version:'old'},{data:'data:application/pdf;base64,'+Buffer.alloc(30).toString('base64')},{data:'https://fixture.invalid/file.jpg'}])assert.ok(collect(ses,{generatorRequest:{...req,...bad}},T,id,cat,[]).error);
assert.ok(collect({...ses,modules_json:{}},{generatorRequest:req},T,id,cat,[]).error);assert.ok(collect({...ses,agreement_version:'261212'},{generatorRequest:req},T,id,cat,[]).error);assert.ok(collect(ses,{generatorRequest:req},T,id,{value:'文創攤'},[]).error);
assert.ok(collect({id:other,modules_json:{generatorRequest:true}},{generatorRequest:req},T,id,cat,[]).error);
assert.equal(collect({id:'SES_2a3b25f33d1c4419a8c9',modules_json:{generatorRequest:true}},{action:'registerBundle',bundleId:'fixture',generatorRequest:req},T,id,cat,[]),null);
await save(env,f);assert.equal(calls[0].opts.headers['x-upsert'],'false');assert.equal(f.storedByThisAttempt,true);assert.match(calls[0].url,/registration-silent-generator-photos\/tuibile\//);
await cleanup(env,T,{id,stallDisplayPhoto:{generatorRequest:f}});assert.equal(calls.at(-1).opts.method,'DELETE');
calls.length=0;rows.push({id,tenant_id:T,session_id:S,custom_fields_json:answers});await cleanup(env,T,{id,stallDisplayPhoto:{generatorRequest:f}});assert.equal(calls.length,0);
assert.equal((await review(env,{_tenantId:'other',regId:id})).ok,false);role='guest';assert.equal((await review(env,{_tenantId:T,regId:id})).ok,false);role='organizer_owner';scope=false;assert.equal((await review(env,{_tenantId:T,regId:id})).ok,false);scope=true;role='session_coordinator';assert.equal((await review(env,{_tenantId:T,regId:id,sessionId:other})).ok,false);assert.equal((await review(env,{_tenantId:T,regId:id,sessionId:S})).ok,true);assert.equal(JSON.parse(calls.at(-1).opts.body).expiresIn,60);
console.log('PASS server opt-in, photo-only, version+timestamp, forged marker scrub, scope, private save/cleanup and reviewer signed download (synthetic dependencies)');
const db=new PGlite();await db.exec("CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA storage;CREATE TABLE storage.buckets(id text primary key,name text not null,public bool default false,file_size_limit bigint,allowed_mime_types text[]);CREATE TABLE storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;GRANT ALL ON storage.objects TO anon,authenticated,service_role;CREATE POLICY fixture_old_broad ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);");
await db.exec(fs.readFileSync(new URL('./private-photo-bucket.sql',import.meta.url),'utf8'));const q=(s)=>db.query(s);
await db.exec("SET ROLE service_role;INSERT INTO storage.objects(bucket_id,name) VALUES('registration-silent-generator-photos','fixture.jpg'),('ordinary','ordinary.jpg');RESET ROLE;");
for(const r of ['anon','authenticated']){await db.exec('SET ROLE '+r);const result=(await q('SELECT bucket_id FROM storage.objects')).rows;assert.deepEqual(result,[{bucket_id:'ordinary'}]);await assert.rejects(q("INSERT INTO storage.objects(bucket_id,name) VALUES('registration-silent-generator-photos','bad.jpg')"));await db.exec('RESET ROLE;');}
const buckets=(await q("SELECT public,file_size_limit,allowed_mime_types FROM storage.buckets WHERE id='registration-silent-generator-photos'")).rows[0];assert.equal(buckets.public,false);assert.equal(Number(buckets.file_size_limit),2097152);assert.deepEqual(buckets.allowed_mime_types,['image/jpeg','image/png']);await db.close();
console.log('PASS actual PGlite private bucket restrictive RLS prevents anon/authenticated despite permissive old policy; ordinary storage unchanged');
