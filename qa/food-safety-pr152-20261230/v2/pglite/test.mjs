import assert from 'node:assert/strict';
import fs from 'node:fs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(bucket_id text REFERENCES storage.buckets(id),name text,data bytea,PRIMARY KEY(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY existing_broad_client_access ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon,authenticated,service_role;
CREATE TABLE registrations(id text primary key,tenant_id text not null,session_id text not null,custom_fields_json jsonb);
CREATE TABLE staff(email text primary key,row jsonb);
CREATE TABLE staff_session_permissions(email text,session_id text);
INSERT INTO storage.buckets VALUES ('prior-bucket','prior-bucket',true,123,ARRAY['image/png']);
INSERT INTO storage.objects VALUES('prior-bucket','prior-file',decode('aa','hex'));
`);
const migration=fs.readFileSync(new URL('./private-bucket.sql',import.meta.url),'utf8');
await db.exec(migration);await db.exec(migration);
assert.deepEqual((await db.query("select public,file_size_limit,allowed_mime_types from storage.buckets where id='registration-food-safety-proofs'")).rows,[{public:false,file_size_limit:2097152,allowed_mime_types:['image/jpeg','image/png','application/pdf']}]);
assert.equal((await db.query("select file_size_limit from storage.buckets where id='prior-bucket'")).rows[0].file_size_limit,123);
const query=(q,p=[])=>db.query(q,p);
const bucket='registration-food-safety-proofs';
const objectPath=key=>key.slice(bucket.length+1);
const objects={
 async has(key){return (await query('select 1 from storage.objects where bucket_id=$1 and name=$2',[bucket,objectPath(key)])).rows.length>0;},
 async set(key,v){return query('insert into storage.objects values ($1,$2,$3)',[bucket,objectPath(key),v]);},
 async get(key){const r=(await query('select data from storage.objects where bucket_id=$1 and name=$2',[bucket,objectPath(key)])).rows[0];return r&&Buffer.from(r.data);},
 async delete(key){return query('delete from storage.objects where bucket_id=$1 and name=$2',[bucket,objectPath(key)]);}
};
const rows={
 async set(id,r){return query('insert into registrations values($1,$2,$3,$4)',[id,r.tenant_id,r.session_id,r.custom_fields_json]);},
 async get(id){return (await query('select * from registrations where id=$1',[id])).rows[0];}
};
const users={
 async set(email,row){return query('insert into staff values($1,$2)',[email,row]);},
 async get(email){return (await query('select row from staff where email=$1',[email])).rows[0]?.row;}
};
const permissions={
 async set(email,ids){for(const i of ids) await query('insert into staff_session_permissions values($1,$2)',[email,i]);},
 async get(email){return (await query('select session_id from staff_session_permissions where email=$1',[email])).rows.map(x=>x.session_id);}
};

import worker,{issueAdminToken,collectFoodSafetyProof,foodSafetyType,saveRegistrationStallPhotos,cleanupRejectedRegistrationPhotos} from './worker.testable.mjs';
const sid='SES_5c1f464a6844423b9bc3',sid2='SES_2a3b25f33d1c4419a8c9',T='tuibile';
const session={id:sid,modules_json:JSON.stringify({foodSafetyProof:true})};
const env={SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service',AUTH_SECRET:'synthetic-auth-secret-not-production',JWT_SECRET:'synthetic-jwt-secret-not-production'};
const pdf=Buffer.from('%PDF-1.7\nsynthetic food certificate\n%%EOF'),data='data:application/pdf;base64,'+pdf.toString('base64');
const proof={declared:'yes',data};
let signCalls=0,deleteCalls=0,failDB=false,failStorage=false;
const reply=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
const field=(p,k)=>String(p.get(k)||'').replace(/^eq\./,'');
const path=s=>s.replace('/storage/v1/object/','');
// No network, including outbound email. All DB/storage objects below are synthetic.
globalThis.fetch=async (url,opt={})=>{const u=new URL(typeof url==='string'?url:url.url),m=opt.method||'GET';assert.equal(u.hostname,'fixture.invalid');
 if(u.pathname.endsWith('/rest/v1/staff'))return reply([await users.get(field(u.searchParams,'email'))].filter(Boolean));
 if(u.pathname.endsWith('/rest/v1/staff_session_permissions'))return reply((await permissions.get(field(u.searchParams,'staff_email'))||[]).map(session_id=>({session_id})));
 if(u.pathname.endsWith('/rest/v1/registrations')){if(failDB)return reply({error:'fixture DB failure'},503);const r=await rows.get(field(u.searchParams,'id'));return reply(r&&r.tenant_id===field(u.searchParams,'tenant_id')?[r]:[]);}
 if(u.pathname.includes('/object/sign/')){signCalls++;const object=u.pathname.split('/object/sign/')[1];if(!await objects.has(object))return reply({error:'not found'},404);assert.equal(JSON.parse(opt.body).expiresIn,60);return reply({signedURL:'/object/sign/'+object+'?token=fixture-only'});}
 if(u.pathname.startsWith('/storage/v1/object/')&&m==='POST'){
  const key=path(u.pathname);if(failStorage||await objects.has(key))return reply({error:'fixture fail or conflict'},409);assert.equal(opt.headers['x-upsert'],'false');await objects.set(key,Buffer.from(opt.body));return reply({Key:key});}
 if(u.pathname.endsWith('/object/registration-food-safety-proofs')&&m==='DELETE'){deleteCalls++;for(const key of JSON.parse(opt.body).prefixes)await objects.delete('registration-food-safety-proofs/'+key);return reply([]);}
 throw Error('Unexpected fixture fetch '+u.pathname+' '+m);
};
const prep=(id,category='餐車',b={foodSafetyProof:proof},sess=session,tenant=T)=>{const answers=[];const f=collectFoodSafetyProof(sess,b,tenant,id,{value:category},null,answers);return {id,stallDisplayPhoto:{foodSafetyProof:f,answers}}};
const key=p=>'registration-food-safety-proofs/'+p.stallDisplayPhoto.foodSafetyProof.path;
for(const sid of ['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d']){assert.ok(prep('missing','餐車',{}, {...session,id:sid}).stallDisplayPhoto.foodSafetyProof.error); assert.ok(prep('valid','餐車',{foodSafetyProof:proof},{...session,id:sid}).stallDisplayPhoto.foodSafetyProof.bytes);assert.equal(prep('nonfood','文創攤',{foodSafetyProof:{declared:'no'}},{...session,id:sid}).stallDisplayPhoto.foodSafetyProof,null);}
for(const category of ['餐車','餐飲桌攤','飲品'])assert.ok(prep('missing',category,{}).stallDisplayPhoto.foodSafetyProof.error);
assert.ok(prep('missing','文創攤',{}).stallDisplayPhoto.foodSafetyProof.error);
assert.equal(prep('non-food','文創攤',{foodSafetyProof:{declared:'no'}}).stallDisplayPhoto.foodSafetyProof,null);
assert.equal(prep('external','餐車',{}, {...session,id:'outside'}).stallDisplayPhoto.foodSafetyProof,null);
assert.equal(prep('external','餐車',{},session,'other').stallDisplayPhoto.foodSafetyProof,null);
assert.equal(foodSafetyType('data:application/pdf;base64,'+Buffer.from('not a pdf').toString('base64')),null);
assert.equal(foodSafetyType('data:image/jpeg;base64,'+pdf.toString('base64')),null);
assert.equal(foodSafetyType('data:application/pdf;base64,'+Buffer.concat([pdf,Buffer.alloc(2*1024*1024)]).toString('base64')),null);
const forged=[{key:'registrationFoodSafetyProof',kind:'private_food_safety_proof_v1',ext:'pdf'},{kind:'private_food_safety_proof_v1',key:'other'}];assert.equal(collectFoodSafetyProof(session,{foodSafetyProof:{declared:'no'}},T,'foo',{value:'文創攤'},null,forged),null);assert.equal(forged.length,0);
// Confirm successful attachment is kept, rejected registration gets only its own file removed.
const accepted=prep('QA-accepted'),rejected=prep('QA-rejected');assert.equal(await saveRegistrationStallPhotos(env,T,[accepted,rejected]),'');
await rows.set(accepted.id,{id:accepted.id,tenant_id:T,session_id:sid,custom_fields_json:accepted.stallDisplayPhoto.answers});
assert.deepEqual(await objects.get(key(accepted)),pdf);
assert.equal(JSON.stringify(accepted.stallDisplayPhoto.answers).includes(pdf.toString('base64')),false);
await cleanupRejectedRegistrationPhotos(env,T,[accepted,rejected],{ok:false});assert.equal(await objects.has(key(accepted)),true);assert.equal(await objects.has(key(rejected)),false);
const uncertain=prep('QA-uncertain');assert.equal(await saveRegistrationStallPhotos(env,T,[uncertain]),'');await cleanupRejectedRegistrationPhotos(env,T,[uncertain],{ok:false,commitUncertain:true});assert.equal(await objects.has(key(uncertain)),true);
failDB=true;await cleanupRejectedRegistrationPhotos(env,T,[uncertain],{ok:false});failDB=false;assert.equal(await objects.has(key(uncertain)),true);
// A racing/conflicting existing object must never be deleted by the failed upload attempt.
const conflict=prep('QA-conflict');await objects.set(key(conflict),Buffer.from('prior object'));assert.ok(await saveRegistrationStallPhotos(env,T,[conflict]));assert.equal((await objects.get(key(conflict))).toString(),'prior object');
// Partial multi-upload failure compensates only the new successful earlier object.
const partial=prep('QA-partial'),conflict2=prep('QA-conflict2');await objects.set(key(conflict2),Buffer.from('prior object 2'));assert.ok(await saveRegistrationStallPhotos(env,T,[partial,conflict2]));assert.equal(await objects.has(key(partial)),false);assert.equal((await objects.get(key(conflict2))).toString(),'prior object 2');
const who=async (role,scope,allowed=[])=>{const row={id:role,email:role+'@example.invalid',normalized_role:role,role,is_active:true,scope_type:scope};await users.set(row.email,row);await permissions.set(row.email,allowed);return row};
const owner=await who('organizer_owner','all'),reviewer=await who('session_admin','session',[sid]),onsite=await who('onsite_staff','session',[sid]),finance=await who('finance_admin','session',[sid]);
const call=async (user,tenant=T,regId=accepted.id,sessionId=sid)=>{const token=user?await issueAdminToken(user,T,env):'bad';const body={action:'getFoodSafetyProof',tenant,email:user?.email||'unknown@example.invalid',token,regId,sessionId};const res=await worker.fetch(new Request('https://fixture.invalid/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env,{});return await res.json()};
for(const user of [owner,reviewer]){const result=await call(user);assert.match(result.fileUrl||'',/token=fixture-only/);assert.match(result.fileUrl,/download=food-safety-proof.pdf/);}
const prior=signCalls;
for(const [user,tenant] of [[onsite,T],[finance,T],[null,T],[owner,'wrong-tenant']])assert.ok((await call(user,tenant)).error);
const outside=prep('QA-outside','餐車',{foodSafetyProof:proof},{...session,id:sid2});await rows.set(outside.id,{id:outside.id,tenant_id:T,session_id:sid2,custom_fields_json:outside.stallDisplayPhoto.answers});await objects.set(key(outside),pdf);assert.ok((await call(reviewer,T,outside.id,sid2)).error);assert.equal(signCalls,prior);
// Exercise actual PG RLS as client roles despite existing broad policy.
for (const role of ['anon','authenticated']) {
 await db.exec('SET ROLE '+role);
 assert.equal((await db.query("select name from storage.objects where bucket_id='registration-food-safety-proofs'")).rows.length,0);
 assert.equal((await db.query("select name from storage.objects where bucket_id='prior-bucket'")).rows.length,1);
 await assert.rejects(db.query("insert into storage.objects values ('registration-food-safety-proofs','forged',decode('aa','hex'))"),/row-level security/);
 assert.equal((await db.query("delete from storage.objects where bucket_id='registration-food-safety-proofs' returning name")).rows.length,0);
 assert.equal((await db.query("update storage.objects set name='modified' where bucket_id='registration-food-safety-proofs' returning name")).rows.length,0);
 await db.exec('RESET ROLE');
}
await db.exec('SET ROLE service_role');
assert.ok((await db.query("select name from storage.objects where bucket_id='registration-food-safety-proofs'")).rows.length>0);
await db.exec('RESET ROLE');
await db.exec("UPDATE storage.buckets SET public=true WHERE id='registration-food-safety-proofs'");
await assert.rejects(db.exec(migration),/Unexpected private proof bucket configuration/);
await db.exec('ROLLBACK');
assert.equal((await db.query("SELECT public FROM storage.buckets WHERE id='registration-food-safety-proofs'")).rows[0].public,true);
await db.exec("UPDATE storage.buckets SET public=false WHERE id='registration-food-safety-proofs'; DROP POLICY food_safety_proofs_exclude_client_access_v1 ON storage.objects; CREATE POLICY food_safety_proofs_exclude_client_access_v1 ON storage.objects FOR ALL TO anon USING(true) WITH CHECK(true)");
await assert.rejects(db.exec(migration),/Unexpected private proof policy configuration/);await db.exec('ROLLBACK');assert.equal((await db.query("select permissive from pg_policies where policyname='food_safety_proofs_exclude_client_access_v1'")).rows[0].permissive,'PERMISSIVE');
await db.close();
console.log('PASS PGlite real RLS/private-bucket idempotence/conflict rollback/non-target preservation and offline worker real JS: category enforcement, forged-field removal, MIME and size restrictions, commit reject/uncertain/DB outage compensation, collision safety, POST endpoint with signed role token and scoped review, no external network; synthetic DB/storage');
