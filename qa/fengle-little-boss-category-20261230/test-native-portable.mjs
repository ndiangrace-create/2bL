import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import pathmod from 'node:path';
import {createHash} from 'node:crypto';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text NOT NULL,public boolean DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,bucket_id text REFERENCES storage.buckets(id),name text,data bytea,UNIQUE(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY existing_broad_client_access ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon,authenticated,service_role;
CREATE TABLE staff(email text primary key,row jsonb);
CREATE TABLE staff_session_permissions(email text,session_id text);
INSERT INTO storage.buckets VALUES ('registration-display-photos','registration-display-photos',false,2097152,ARRAY['image/jpeg']);
INSERT INTO storage.buckets VALUES ('prior-bucket','prior-bucket',true,123,ARRAY['image/png']);
INSERT INTO storage.objects(bucket_id,name,data) VALUES('prior-bucket','prior-file',decode('aa','hex'));
`);
const ddl=fs.readFileSync(process.env.ACTUAL_MARKET_SQL||'/workspace/shared/2bl-live-structure-20261230/commit_market_registration.sql','utf8');
assert.equal(createHash('md5').update(ddl).digest('hex'),'bf356854e82b8c7b194febbb6febb191');
await db.exec(fs.readFileSync(new URL('./market-fixture-shape.sql',import.meta.url),'utf8'));
await db.exec(ddl);
const migration=fs.readFileSync(new URL('./private-bucket.sql',import.meta.url),'utf8');
await db.exec(migration);await db.exec(migration);
assert.deepEqual((await db.query("select public,file_size_limit,allowed_mime_types from storage.buckets where id='registration-food-safety-proofs'")).rows,[{public:false,file_size_limit:2097152,allowed_mime_types:['image/jpeg','image/png','application/pdf']}]);
assert.equal((await db.query("select file_size_limit from storage.buckets where id='prior-bucket'")).rows[0].file_size_limit,123);
const query=(q,p=[])=>db.query(q,p);
const bucket='registration-food-safety-proofs';
const objectPath=key=>key.slice(key.indexOf('/')+1);const bucketOf=key=>key.slice(0,key.indexOf('/'));
const objects={
 async has(key){return (await query('select 1 from storage.objects where bucket_id=$1 and name=$2',[bucketOf(key),objectPath(key)])).rows.length>0;},
 async set(key,v){return query('insert into storage.objects(bucket_id,name,data) values ($1,$2,$3)',[bucketOf(key),objectPath(key),v]);},
 async get(key){const r=(await query('select data from storage.objects where bucket_id=$1 and name=$2',[bucketOf(key),objectPath(key)])).rows[0];return r&&Buffer.from(r.data);},
 async delete(key){return query('delete from storage.objects where bucket_id=$1 and name=$2',[bucketOf(key),objectPath(key)]);}
};
const rows={
 async set(id,r){return query('insert into registrations(id,tenant_id,session_id,custom_fields_json) values($1,$2,$3,$4)',[id,r.tenant_id,r.session_id,r.custom_fields_json]);},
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

const {default:worker,issueAdminToken,collectFoodSafetyProof,foodSafetyType,saveRegistrationStallPhotos,cleanupRejectedRegistrationPhotos,hRegister}=await import(process.env.WORKER_FIXTURE?pathToFileURL(pathmod.resolve(process.env.WORKER_FIXTURE)).href:new URL('./worker.testable.mjs',import.meta.url).href);
const sid='SES_5c1f464a6844423b9bc3',sid2='SES_2a3b25f33d1c4419a8c9',T='tuibile';
const session={id:sid,modules_json:JSON.stringify({foodSafetyProof:true})};
const env={SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service',AUTH_SECRET:'synthetic-auth-secret-not-production',JWT_SECRET:'synthetic-jwt-secret-not-production'};
const pdf=Buffer.from('%PDF-1.7\nsynthetic food certificate\n%%EOF'),data='data:application/pdf;base64,'+pdf.toString('base64');
const proof={declared:'yes',data};
let signCalls=0,deleteCalls=0,failDB=false,failStorage=false,commitMode="ok",commitCalls=0; const committed=[];const pendingFinalizers=[];
const reply=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
const field=(p,k)=>String(p.get(k)||'').replace(/^eq\./,'');
const sessions=new Map();
const scopeIds=['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d','QA-OTHER'];
for(const sid of scopeIds){
 const x={id:sid,tenant_id:T,status:'報名中',type:'市集場次',name:'合成市集',agreement_required:false,need_review:true,fee:750,deposit:500,current_count:0,limit_count:100,dates_json:[],modules_json:{foodSafetyProof:true,registrationStallCategory:{enabled:true,options:['小老闆','二手攤','文創攤','餐飲桌攤','餐車'],rules:[{option:'小老闆',childAge:true}]}}};
 await query('insert into sessions select * from jsonb_populate_record(null::sessions,$1)',[x]);
}
const path=s=>s.replace('/storage/v1/object/','');
// No network, including outbound email. All DB/storage objects below are synthetic.
globalThis.fetch=async (url,opt={})=>{const u=new URL(typeof url==='string'?url:url.url),m=opt.method||'GET';assert.equal(u.hostname,'fixture.invalid');
 if(u.pathname.endsWith('/rest/v1/sessions'))return reply((await query('select * from sessions where id=$1 and tenant_id=$2',[field(u.searchParams,'id'),field(u.searchParams,'tenant_id')])).rows);
 if(u.pathname.endsWith('/rest/v1/members'))return reply((await query('select * from members where tenant_id=$1 and lower(email)=lower($2)',[field(u.searchParams,'tenant_id'),String(u.searchParams.get('email')||'').replace(/^ilike\./,'')])).rows);
 if(u.pathname.endsWith('/rest/v1/tenant_settings'))return reply([]);
 if(u.pathname.includes('/rest/v1/rpc/commit_market_registration')){
   const b=JSON.parse(opt.body);commitCalls++;committed.push(b);
   if(commitMode==='reject'){b.p_entries[0].finance.items[0].registration_id='QA-incorrect-item-owner';}
   
   const [x]=(await query('select public.commit_market_registration($1,$2,$3,$4,$5) result',[b.p_tenant_id,b.p_entries,b.p_merges,b.p_group_id,b.p_email])).rows;
   if(commitMode==='uncertain')return reply({error:'fixture lost response'},503);
   return reply(x.result);
 }
 if(u.pathname.includes('/rest/v1/')){if(u.pathname.endsWith('/rest/v1/registrations')||u.pathname.endsWith('/rest/v1/staff')||u.pathname.endsWith('/rest/v1/staff_session_permissions')){}else return reply([]);}

 if(u.pathname.endsWith('/rest/v1/staff'))return reply([await users.get(field(u.searchParams,'email'))].filter(Boolean));
 if(u.pathname.endsWith('/rest/v1/staff_session_permissions'))return reply((await permissions.get(field(u.searchParams,'staff_email'))||[]).map(session_id=>({session_id})));
 if(u.pathname.endsWith('/rest/v1/registrations')){if(failDB)return reply({error:'fixture DB failure'},503);if(!field(u.searchParams,'id'))return reply([]);const r=await rows.get(field(u.searchParams,'id'));return reply(r&&r.tenant_id===field(u.searchParams,'tenant_id')?[r]:[]);}
 if(u.pathname.includes('/object/sign/')){signCalls++;const object=u.pathname.split('/object/sign/')[1];if(!await objects.has(object))return reply({error:'not found'},404);assert.ok([60,120].includes(JSON.parse(opt.body).expiresIn));return reply({signedURL:'/object/sign/'+object+'?token=fixture-only'});}
 if(u.pathname.startsWith('/storage/v1/object/')&&m==='POST'){
  const key=path(u.pathname);if(failStorage||await objects.has(key))return reply({error:'fixture fail or conflict'},409);assert.equal(opt.headers['x-upsert'],'false');await objects.set(key,Buffer.from(opt.body));return reply({Key:key});}
 if((u.pathname.endsWith('/object/registration-food-safety-proofs')||u.pathname.endsWith('/object/registration-display-photos'))&&m==='DELETE'){deleteCalls++;for(const key of JSON.parse(opt.body).prefixes)await objects.delete(u.pathname.split('/').at(-1)+'/'+key);return reply([]);}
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
const forged=[{key:'registrationFoodSafetyProof',kind:'private_food_safety_proof_v1',ext:'pdf'},{kind:'private_food_safety_proof_v1',key:'other'}];assert.equal(collectFoodSafetyProof(session,{foodSafetyProof:{declared:'no'}},T,'foo',{value:'文創攤'},null,forged),null);assert.equal(forged.length,1);assert.equal(forged[0].kind,'little_boss_food_declaration_v1');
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
 await assert.rejects(db.query("insert into storage.objects(bucket_id,name,data) values ('registration-food-safety-proofs','forged',decode('aa','hex'))"),/row-level security/);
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
// Exercise complete retained hRegister including prepare, member/finance preparation,
 // storage upload before atomic RPC, compensation and finalization guarded by fixture.
 // NOTE fixture_commit_market_registration is synthetic; actual production function DDL must be tested separately.
 await db.exec("UPDATE storage.buckets SET public=false WHERE id='registration-food-safety-proofs'; DROP POLICY food_safety_proofs_exclude_client_access_v1 ON storage.objects");
 await db.exec(migration);
 const ctx={waitUntil(p){pendingFinalizers.push(p);}};
 const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxyiiiv3E8w//Z','base64');const photo={category:'cart',image:'data:image/jpeg;base64,'+jpeg.toString('base64')};
 const dimensions={fengleTruckLengthCm:'500',fengleTruckWidthCm:'200',fengleTruckOpenSpace:'展開600×300'};
 const req=(sid,cat,p,nonce)=>({sessionId:sid,_tenantId:T,email:'qa-'+nonce+'@example.invalid',phone:'0900000000',name:'測試',brand:'合成',registrationStallCategories:{[sid]:cat},registrationStallDetails:{[sid]:dimensions},stallDisplayPhoto:photo,...(p===undefined?{}:{foodSafetyProof:p})});
 const run=async b=>{const r=await hRegister(env,b,ctx);return r.json();};
 for(const sid of scopeIds.slice(0,4)){
  const before=commitCalls;const invalid=req(sid,'餐車',proof,sid+'badsize');invalid.registrationStallDetails={[sid]:{fengleTruckLengthCm:'-5',fengleTruckWidthCm:'200'}};assert.match((await run(invalid)).error,/車體長度/);const linkOnly=req(sid,'餐車',proof,sid+'linkOnly');linkOnly.stallDisplayPhoto={category:'cart',link:'https://example.invalid/truck.jpg'};assert.match((await run(linkOnly)).error,/餐車實際完整照片/);const blocked=await run(req(sid,'餐車',sid===scopeIds[0]?{declared:'yes'}:undefined,sid+'miss'));assert.match(blocked.error,/食品安全證明/);assert.equal(commitCalls,before);
  const accepted=await run(req(sid,'餐車',proof,sid+'yes'));assert.equal(accepted.ok,true,JSON.stringify(accepted));
  const r=await rows.get(accepted.id);assert.equal((await query('select count(*)::int n from registration_items where registration_id=$1',[accepted.id])).rows[0].n,2);const refs=r.custom_fields_json.filter(x=>x.key==='registrationFoodSafetyProof');assert.equal(refs.length,1);assert.equal(r.custom_fields_json.find(x=>x.key==='fengleTruckLengthCm').value,'500');assert.equal(r.custom_fields_json.find(x=>x.key==='fengleTruckWidthCm').value,'200');assert.equal(r.custom_fields_json.find(x=>x.key==='fengleTruckOpenSpace').value,'展開600×300');assert.equal(r.custom_fields_json.find(x=>x.key==='stallDisplayPhoto').label,'餐車實際照片');assert.deepEqual(await objects.get('registration-display-photos/'+T+'/'+accepted.id+'.jpg'),jpeg);const callPhoto=async user=>{const token=await issueAdminToken(user,T,env);const response=await worker.fetch(new Request('https://fixture.invalid/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'getStallDisplayPhoto',tenant:T,email:user.email,token,regId:accepted.id,sessionId:sid})}),env,{});return response.json();};assert.match((await callPhoto(owner)).imageUrl||'',/registration-display-photos/);assert.ok((await callPhoto(onsite)).error);assert.ok((await callPhoto(finance)).error);assert.deepEqual(await objects.get(bucket+'/'+T+'/'+sid+'/'+accepted.id+'.pdf'),pdf);assert.ok(!JSON.stringify(r).includes(data));
  const free=await run(req(sid,'文創攤',{declared:'no'},sid+'no'));assert.equal(free.ok,true,JSON.stringify(free));assert.ok(!(await rows.get(free.id)).custom_fields_json.some(x=>x.key==='registrationFoodSafetyProof'||x.kind==='fengle_truck_dimensions_v1'));
 }
 // Route only the first event's explicit category/food declaration.
 const target=scopeIds[0];
 for(const cat of ['小老闆','二手攤','文創攤']){
   const count=commitCalls;const bad=req(target,cat,proof,'wrong-'+cat);bad.registrationStallDetails={[target]:{...dimensions,childAge:'8'}};
   assert.match((await run(bad)).error,/請改選/);assert.equal(commitCalls,count);
 }
 const kid=req(target,'小老闆',{declared:'no'},'kid');kid.registrationStallDetails={[target]:{childAge:'8'}};
 const kidOk=await run(kid);assert.equal(kidOk.ok,true,JSON.stringify(kidOk));const kidRow=await rows.get(kidOk.id);
 assert.equal(kidRow.custom_fields_json.find(x=>x.kind==='little_boss_food_declaration_v1').value,'沒有');assert.equal(kidRow.custom_fields_json.find(x=>x.label==='孩子年齡（歲）').value,'8');
 const foodBad=await run(req(target,'餐飲桌攤',{declared:'no'},'food-no'));assert.match(foodBad.error,/確認本次有/);
 const foodOk=await run(req(target,'餐飲桌攤',proof,'food-ok'));assert.equal(foodOk.ok,true,JSON.stringify(foodOk));assert.equal((await rows.get(foodOk.id)).custom_fields_json.find(x=>x.kind==='little_boss_food_declaration_v1').value,'有');
 const second=req(scopeIds[1],'文創攤',proof,'kid');const secondOk=await run(second);assert.equal(secondOk.ok,true,JSON.stringify(secondOk));assert.ok(!(await rows.get(secondOk.id)).custom_fields_json.some(x=>x.kind==='little_boss_food_declaration_v1'));
 const other=await run(req(scopeIds[4],'餐車',undefined,'other'));assert.equal(other.ok,true,JSON.stringify(other));assert.ok(!(await rows.get(other.id)).custom_fields_json.some(x=>x.key==='registrationFoodSafetyProof'));
 commitMode='reject';const rejectedResponse=await run(req(scopeIds[0],'餐車',proof,'reject'));assert.ok(rejectedResponse.error);const rid=committed.at(-1).p_entries[0].row.id;assert.equal(await rows.get(rid),undefined);assert.equal((await query('select count(*)::int n from members where email=$1',['qa-reject@example.invalid'])).rows[0].n,0); assert.equal((await query('select count(*)::int n from registration_items where registration_id=$1',[rid])).rows[0].n,0);assert.equal(await objects.has(bucket+'/'+T+'/'+scopeIds[0]+'/'+rid+'.pdf'),false);assert.equal(await objects.has('registration-display-photos/'+T+'/'+rid+'.jpg'),false);
 commitMode='uncertain';const unresolved=await run(req(scopeIds[0],'餐車',proof,'uncertain'));assert.match(unresolved.error,/暫時無法確認/);const uid=committed.at(-1).p_entries[0].row.id;assert.equal(committed.at(-2).p_entries[0].row.id,uid);assert.equal(await objects.has(bucket+'/'+T+'/'+scopeIds[0]+'/'+uid+'.pdf'),true);assert.ok(await rows.get(uid));assert.ok(await objects.has('registration-display-photos/'+T+'/'+uid+'.jpg'));assert.equal((await query('select count(*)::int n from registrations where id=$1',[uid])).rows[0].n,1);assert.equal((await query('select count(*)::int n from registration_items where registration_id=$1',[uid])).rows[0].n,2);
 await Promise.allSettled(pendingFinalizers);
 await db.close();console.log('PASS first-session category-routing exact labels, legitimate little boss, food tab, declaration, same account next session; PASS truck dimensions + actual photo and food. PASS hRegister retained source through exact hash-pinned production routine DDL (synthetic schema/data), 4 scoped plus outside, file ref validated, atomic item-error rollback + rejection cleanup, committed-lost-response idempotence and attachment preservation.');
console.log('PASS PGlite real RLS/private-bucket idempotence/conflict rollback/non-target preservation and offline worker real JS: category enforcement, forged-field removal, MIME and size restrictions, commit reject/uncertain/DB outage compensation, collision safety, POST endpoint with signed role token and scoped review, no external network; synthetic DB/storage');
