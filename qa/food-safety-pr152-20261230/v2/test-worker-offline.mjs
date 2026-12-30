import assert from 'node:assert/strict';
import worker,{issueAdminToken,collectFoodSafetyProof,foodSafetyType,saveRegistrationStallPhotos,cleanupRejectedRegistrationPhotos} from './worker.testable.mjs';
const sid='SES_5c1f464a6844423b9bc3',sid2='SES_2a3b25f33d1c4419a8c9',T='tuibile';
const session={id:sid,modules_json:JSON.stringify({foodSafetyProof:true})};
const env={SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service',AUTH_SECRET:'synthetic-auth-secret-not-production',JWT_SECRET:'synthetic-jwt-secret-not-production'};
const pdf=Buffer.from('%PDF-1.7\nsynthetic food certificate\n%%EOF'),data='data:application/pdf;base64,'+pdf.toString('base64');
const proof={declared:'yes',data};
const rows=new Map(),objects=new Map(),users=new Map(),permissions=new Map();let signCalls=0,deleteCalls=0,failDB=false,failStorage=false;
const reply=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
const field=(p,k)=>String(p.get(k)||'').replace(/^eq\./,'');
const path=s=>s.replace('/storage/v1/object/','');
// No network, including outbound email. All DB/storage objects below are synthetic.
globalThis.fetch=async (url,opt={})=>{const u=new URL(typeof url==='string'?url:url.url),m=opt.method||'GET';assert.equal(u.hostname,'fixture.invalid');
 if(u.pathname.endsWith('/rest/v1/staff'))return reply([users.get(field(u.searchParams,'email'))].filter(Boolean));
 if(u.pathname.endsWith('/rest/v1/staff_session_permissions'))return reply((permissions.get(field(u.searchParams,'staff_email'))||[]).map(session_id=>({session_id})));
 if(u.pathname.endsWith('/rest/v1/registrations')){if(failDB)return reply({error:'fixture DB failure'},503);const r=rows.get(field(u.searchParams,'id'));return reply(r&&r.tenant_id===field(u.searchParams,'tenant_id')?[r]:[]);}
 if(u.pathname.includes('/object/sign/')){signCalls++;const object=u.pathname.split('/object/sign/')[1];if(!objects.has(object))return reply({error:'not found'},404);assert.equal(JSON.parse(opt.body).expiresIn,60);return reply({signedURL:'/object/sign/'+object+'?token=fixture-only'});}
 if(u.pathname.startsWith('/storage/v1/object/')&&m==='POST'){
  const key=path(u.pathname);if(failStorage||objects.has(key))return reply({error:'fixture fail or conflict'},409);assert.equal(opt.headers['x-upsert'],'false');objects.set(key,Buffer.from(opt.body));return reply({Key:key});}
 if(u.pathname.endsWith('/object/registration-food-safety-proofs')&&m==='DELETE'){deleteCalls++;for(const key of JSON.parse(opt.body).prefixes)objects.delete('registration-food-safety-proofs/'+key);return reply([]);}
 throw Error('Unexpected fixture fetch '+u.pathname+' '+m);
};
const prep=(id,category='餐車',b={foodSafetyProof:proof},sess=session,tenant=T)=>{const answers=[];const f=collectFoodSafetyProof(sess,b,tenant,id,{value:category},null,answers);return {id,stallDisplayPhoto:{foodSafetyProof:f,answers}}};
const key=p=>'registration-food-safety-proofs/'+p.stallDisplayPhoto.foodSafetyProof.path;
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
rows.set(accepted.id,{id:accepted.id,tenant_id:T,session_id:sid,custom_fields_json:accepted.stallDisplayPhoto.answers});
assert.deepEqual(objects.get(key(accepted)),pdf);
assert.equal(JSON.stringify(accepted.stallDisplayPhoto.answers).includes(pdf.toString('base64')),false);
await cleanupRejectedRegistrationPhotos(env,T,[accepted,rejected],{ok:false});assert.equal(objects.has(key(accepted)),true);assert.equal(objects.has(key(rejected)),false);
const uncertain=prep('QA-uncertain');assert.equal(await saveRegistrationStallPhotos(env,T,[uncertain]),'');await cleanupRejectedRegistrationPhotos(env,T,[uncertain],{ok:false,commitUncertain:true});assert.equal(objects.has(key(uncertain)),true);
failDB=true;await cleanupRejectedRegistrationPhotos(env,T,[uncertain],{ok:false});failDB=false;assert.equal(objects.has(key(uncertain)),true);
// A racing/conflicting existing object must never be deleted by the failed upload attempt.
const conflict=prep('QA-conflict');objects.set(key(conflict),Buffer.from('prior object'));assert.ok(await saveRegistrationStallPhotos(env,T,[conflict]));assert.equal(objects.get(key(conflict)).toString(),'prior object');
// Partial multi-upload failure compensates only the new successful earlier object.
const partial=prep('QA-partial'),conflict2=prep('QA-conflict2');objects.set(key(conflict2),Buffer.from('prior object 2'));assert.ok(await saveRegistrationStallPhotos(env,T,[partial,conflict2]));assert.equal(objects.has(key(partial)),false);assert.equal(objects.get(key(conflict2)).toString(),'prior object 2');
const who=(role,scope,allowed=[])=>{const row={id:role,email:role+'@example.invalid',normalized_role:role,role,is_active:true,scope_type:scope};users.set(row.email,row);permissions.set(row.email,allowed);return row};
const owner=who('organizer_owner','all'),reviewer=who('session_admin','session',[sid]),onsite=who('onsite_staff','session',[sid]),finance=who('finance_admin','session',[sid]);
const call=async (user,tenant=T,regId=accepted.id,sessionId=sid)=>{const token=user?await issueAdminToken(user,T,env):'bad';const body={action:'getFoodSafetyProof',tenant,email:user?.email||'unknown@example.invalid',token,regId,sessionId};const res=await worker.fetch(new Request('https://fixture.invalid/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env,{});return await res.json()};
for(const user of [owner,reviewer]){const result=await call(user);assert.match(result.fileUrl||'',/token=fixture-only/);assert.match(result.fileUrl,/download=food-safety-proof.pdf/);}
const prior=signCalls;
for(const [user,tenant] of [[onsite,T],[finance,T],[null,T],[owner,'wrong-tenant']])assert.ok((await call(user,tenant)).error);
const outside=prep('QA-outside','餐車',{foodSafetyProof:proof},{...session,id:sid2});rows.set(outside.id,{id:outside.id,tenant_id:T,session_id:sid2,custom_fields_json:outside.stallDisplayPhoto.answers});objects.set(key(outside),pdf);assert.ok((await call(reviewer,T,outside.id,sid2)).error);assert.equal(signCalls,prior);
console.log('PASS offline worker real JS: category enforcement, forged-field removal, MIME and size restrictions, commit reject/uncertain/DB outage compensation, collision safety, POST endpoint with signed role token and scoped review, no external network; synthetic DB/storage');
