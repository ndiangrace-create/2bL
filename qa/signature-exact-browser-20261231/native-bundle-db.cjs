const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const here=__dirname,fixtureDir=path.join(here,'nativefixture'),blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const pins={"active-native-compat.mjs":"9552c23cf3fec99c55e7542037743c457cdcf99e","active-native-compat.sql":"4e71674798467e185668e7a85c52e99fb0962f1e","adapter.sql":"4773832ae2e4efebcec3b32011976982dc7aacfb","market-fixture-shape.sql":"8f81e877769a477f4a44ddadec78a1cd62f167e8","mine.sql":"25b22b4621bd598d0a8a23e65ec505c5c5d38903","native-integration.mjs":"32f627b6b3e05dddaa881d2ce37ee38cc05bbe46","native-link.mjs":"4674184102481547150b4bc61dc308e5e7904d56","native-link.sql":"e08c6e84b9860f5cf70156d1f607e58def506bce","privacy-canonical.mjs":"e8187b8040bbe2def31ccbce53b4abf2538561fd","private-proof.sql":"ea2b14af6153ecb207dc8ba46988bb8d008debed","roster.mjs":"7185bafc701b6b9ecc29d9e3bc2c975d66122283","service.mjs":"ae9f88a12437df09d91f78262c21a603bcbf904c","worker-adapter.mjs":"a3a4f770192541d62d32f4b543248a32a0d2e6d0"};
for(const [name,sha] of Object.entries(pins))assert.equal(blob(fs.readFileSync(path.join(fixtureDir,name),'utf8')),sha,name);
exports.createBundleDb=async ({sessions,member,agreements,bundle})=>{
 const {PGlite}=await import('./nativefixture/node_modules/@electric-sql/pglite/dist/index.js');
 const {planAtomicNativeSigning,commitAtomicNativeSigning,atomicSigningDescriptors}=await import('./nativefixture/active-native-compat.mjs');
 const {wrapAgreementSigning}=await import('./nativefixture/worker-adapter.mjs');
 const {signingDisclosure}=await import('./nativefixture/privacy-canonical.mjs');
 const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args),t='tuibile',p1='fixture-token',codes=[],wrappedCalls=[];
 await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
 await db.exec(fs.readFileSync(path.join(fixtureDir,'market-fixture-shape.sql'),'utf8'));
 const sourceDir=process.env.ACTUAL_STRUCTURE_DIR||'/workspace/shared/2bl-live-structure-20261230';
 for(const [file,md5] of [['commit_market_registration.sql','bf356854e82b8c7b194febbb6febb191'],['create_bundle_registrations_atomic.sql','b7c817d05797b8b20c9dff8735fe634b']]){
  const ddl=fs.readFileSync(path.join(sourceDir,file),'utf8');assert.equal(createHash('md5').update(ddl).digest('hex'),md5);await db.exec(ddl);
 }
 await db.exec('grant select,insert,update,delete on all tables in schema public to service_role; grant execute on function public.commit_market_registration(text,jsonb,jsonb,text,text),public.create_bundle_registrations_atomic(text,text,jsonb,jsonb) to service_role');
 for(const f of ['private-proof.sql','adapter.sql','native-link.sql','active-native-compat.sql','mine.sql'])await db.exec(fs.readFileSync(path.join(fixtureDir,f),'utf8'));
 for(const s of sessions)await q("insert into sessions(id,tenant_id,status,type,current_count,limit_count,updated_at) values($1,$2,'報名中','市集場次',0,100,now())",[s.id,t]);
 const env={AGREEMENT_SIGNING_IDENTITY_KEY:'a'.repeat(64),AGREEMENT_SIGNING_OTP_KEY:'b'.repeat(64),AGREEMENT_SIGNING_MODE:'isolated-staging',AGREEMENT_SIGNING_TEST_ONLY:true,SUPABASE_URL:'https://fixture.invalid',AGREEMENT_SIGNING_STAGING_DB:'https://fixture.invalid'};
 const verifyMemberSessionToken=async(_e,tenant,token)=>tenant===t&&token===p1?{email:member.email,member:{...member,birth:'1990-01-01'}}:null;
 const dbRpc=async(_env,fn,args)=>{wrappedCalls.push(fn);const keys=Object.keys(args);await db.exec('set role service_role');try{return (await q('select public.'+fn+'('+keys.map((k,i)=>k+' => $'+(i+1)).join(',')+') as result',keys.map(k=>typeof args[k]==='object'&&args[k]!==null?JSON.stringify(args[k]):args[k]))).rows[0].result;}finally{await db.exec('reset role');}};
 const deps={verifyMemberSessionToken,hGetSessionAgreement:async(_e,p)=>Response.json(agreements[p.id]),disclosure:signingDisclosure};
 // Only native bundle request preparation is a synthetic fixture, not the protected compiled hRegisterBundle.
 // Exact backend planner, actual verified native SQL and signature Worker all execute unmodified.
 const feeAllocation=[100,100,50],ids=sessions.map(s=>'REG-'+s.id);
 async function register(p){
  assert.equal(p.memberToken,p1);assert.equal(p.email,member.email);assert.equal(p.bundleId,bundle.id);assert.equal(p.tenant,t);
  const rows=sessions.map((s,i)=>({id:ids[i],tenant_id:t,session_id:s.id,email:member.email,name:member.name,amount:feeAllocation[i],total_amount:feeAllocation[i],deposit:0,paid_amount:0,stall_count:1,review_status:'待審核',payment_status:'未繳費',bundle_id:bundle.id,bundle_group_id:'QA-GROUP',created_at:new Date().toISOString(),custom_fields_json:[],agreement_accepted:true,agreement_viewed:true}));
  const plan=await Promise.all(rows.map(r=>planAtomicNativeSigning(env,{...p,_tenantId:t,sessionId:r.session_id,agreementVersion:r.session_id===p.sessionId?p.agreementVersion:p.agreementVersions?.[r.session_id]}, {row:r},deps)));
  if(plan.some(x=>x.error))return {success:false,error:'合約已更新'};
  const result=await commitAtomicNativeSigning(env,{originalRpc:'create_bundle_registrations_atomic',args:{p_tenant_id:t,p_bundle_group_id:'QA-GROUP',p_rows:rows,p_merges:[]},pending:plan,dbRpc});
  assert.equal(result.ok,true);
  const desc=await atomicSigningDescriptors(env,plan,dbRpc,result);
  const count=(await q('select count(*)::int n from public.registrations')).rows[0].n;assert.equal(count,3);
  const fee=(await q('select sum(total_amount)::int n from public.registrations')).rows[0].n;assert.equal(fee,bundle.bundlePrice);
  const scope=(await q('select registration_id,document from bl_agreement_private.signing_scopes order by registration_id')).rows;
  assert.equal(scope.length,2);assert.equal(scope[0].document.version,agreements[sessions[0].id].version);assert.equal(scope[1].document.version,agreements[sessions[1].id].version);
  assert.equal(scope[0].document.content,agreements[sessions[0].id].content);assert.equal(scope[1].document.content,agreements[sessions[1].id].content);assert.ok(scope.every(x=>x.document.privacyDisclosure.content));
  assert.equal((await q('select count(*)::int n from bl_agreement_private.native_scope_queue')).rows[0].n,0);
  return {success:true,bundleGroupId:'QA-GROUP',registrations:rows.map((r,i)=>({id:r.id,sessionId:r.session_id,sessionName:sessions[i].name,status:'待審核',total:r.total_amount,agreementSigning:desc.find(d=>d.registrationId===r.id)})),agreementSigning:desc};
 }
 const worker=wrapAgreementSigning({fetch:async()=>Response.json({base:true})},{dbRpc,verifyMemberSessionToken,assertStagingDatabase:async()=>true,allowedOrigin:o=>o==='https://fixture.invalid',assertSession:async(_e,tt,s)=>tt===t&&sessions.some(x=>x.id===s),loadFreshAdminAuthorization:async()=>null,_authAllowsSession:()=>false,deliverCode:async(_e,email,code)=>{assert.equal(email,member.email);codes.push(code);return true;}});
 async function signCall(action,p){return worker.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify({action,...p})}),env,{});}
 return {db,q,register,signCall,codes,ids,wrappedCalls};
};
