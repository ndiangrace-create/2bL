// GET-only active candidate smoke. Input is a private patched standalone module under
// RUNNER_TEMP. Never publish source/production data, never use process credentials.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
let step='init';
const check=(value,label)=>{if(!value){step=label;throw new Error('fixture check failed');}};
try {
 const root=await fs.realpath(process.env.RUNNER_TEMP||'');
 const sourcePath=await fs.realpath(process.argv[2]||'');
 check(sourcePath.startsWith(root+path.sep),'candidate-in-temp');
 const category=process.argv.includes('--category');
 const source=await fs.readFile(sourcePath,'utf8');
 const symbols=['issueAdminToken','collectFoodSafetyProof','collectStallCategoryDetails','collectStallDisplayPhoto','foodSafetyType','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos','hGetFoodSafetyProof','hGetStallDisplayPhoto',...(category?['littleBossFoodCategoryError']:[])];
 for(const name of symbols){
   step='named-symbol:'+name;
   check([...source.matchAll(new RegExp('\\bfunction\\s+'+name+'\\s*\\(','g'))].length===1,step);
   check(!source.includes('__qa_'+name),step);
 }
 check(!source.includes('__qa_active_smoke_fixture'),'private-source-marker');
 const fixturePath=path.join(root,'active-smoke-fixture-'+process.pid+'.mjs');
 await fs.writeFile(fixturePath,source+'\nexport {'+symbols.map(n=>n+' as __qa_'+n).join(',')+'};\n// __qa_active_smoke_fixture\n',{flag:'wx',mode:0o600});
 const T='tuibile',ids=['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d'];
 const rows=new Map(),objects=new Map(),staff=new Map(),perms=new Map();
 const foodBucket='registration-food-safety-proofs',photoBucket='registration-display-photos';
 const reply=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
 const field=(p,k)=>String(p.get(k)||'').replace(/^eq\./,'');
 let signCalls=0,blocked=0;
 globalThis.fetch=async(input,opt={})=>{
  const u=new URL(typeof input==='string'?input:input.url);if(u.hostname!=='fixture.invalid'){blocked++;throw new Error('nonfixture network');}
  const m=opt.method||'GET';
  if(u.pathname.endsWith('/rest/v1/staff'))return reply([staff.get(field(u.searchParams,'email'))].filter(Boolean));
  if(u.pathname.endsWith('/rest/v1/staff_session_permissions'))return reply((perms.get(field(u.searchParams,'staff_email'))||[]).map(session_id=>({session_id})));
  if(u.pathname.endsWith('/rest/v1/registrations')){const r=rows.get(field(u.searchParams,'id'));return reply(r&&r.tenant_id===field(u.searchParams,'tenant_id')?[r]:[]);}
  if(u.pathname.includes('/object/sign/')){
   signCalls++;const key=u.pathname.split('/object/sign/')[1];const expires=JSON.parse(opt.body).expiresIn;
   check(expires===60||expires===120,'private-link-expiry');
   return objects.has(key)?reply({signedURL:'/object/sign/'+key+'?token=fixture-only'}):reply({error:'not found'},404);
  }
  if(u.pathname.startsWith('/storage/v1/object/')&&m==='POST'){
   const key=u.pathname.slice('/storage/v1/object/'.length);check(opt.headers['x-upsert']==='false','no-upsert');
   if(objects.has(key))return reply({error:'conflict'},409);
   objects.set(key,Buffer.from(opt.body));return reply({Key:key});
  }
  if(u.pathname.startsWith('/storage/v1/object/')&&m==='DELETE'){
   const bucket=u.pathname.split('/').at(-1);check([foodBucket,photoBucket].includes(bucket),'fixture-private-bucket');
   for(const key of JSON.parse(opt.body).prefixes)objects.delete(bucket+'/'+key);return reply([]);
  }
  if(u.pathname.startsWith('/rest/v1/')&&m==='GET')return reply([]);
  throw new Error('unhandled fixture route');
 };
 step='import-candidate';
 const a=await import(pathToFileURL(fixturePath).href);
 check(typeof a.default?.fetch==='function','default-worker-fetch');
 for(const name of symbols)check(typeof a['__qa_'+name]==='function','runtime-symbol:'+name);
 const env={SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service',AUTH_SECRET:'synthetic-local-only',JWT_SECRET:'synthetic-local-only'};
 const sessions=ids.map(id=>({id,tenant_id:T,modules_json:JSON.stringify({foodSafetyProof:true,registrationStallCategory:{enabled:true,options:['小老闆','二手攤','文創攤','餐飲桌攤','餐車']}})}));
 const pdf=Buffer.from('%PDF-1.7\nfixture only\n%%EOF');
 const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxyiiiv3E8w//Z','base64');
 const food={declared:'yes',data:'data:application/pdf;base64,'+pdf.toString('base64')},photo={category:'cart',image:'data:image/jpeg;base64,'+jpeg.toString('base64')};
 const dims={fengleTruckLengthCm:'500',fengleTruckWidthCm:'200',fengleTruckOpenSpace:'展開600×300'};
 const body=(s,cat='餐車',f=food,p=photo,d=dims)=>({_tenantId:T,foodSafetyProof:f,stallDisplayPhoto:p,registrationStallCategories:{[s.id]:cat},registrationStallDetails:{[s.id]:d}});
 const detail=a.__qa_collectStallCategoryDetails,display=a.__qa_collectStallDisplayPhoto,proof=a.__qa_collectFoodSafetyProof;
 function prep(s,id,cat='餐車',f=food,p=photo,d=dims){
   const b=body(s,cat,f,p,d);const det=detail(s,b,null);if(det.error)return det;
   const dp=display(s,b,T,id,null);if(dp.error)return dp;
   const pr=proof(s,b,T,id,{value:cat},null,dp.answers);
   if(pr?.error)return pr;
   dp.answers.push(...det.answers);if(pr?.bytes)dp.foodSafetyProof=pr;
   return {id,stallDisplayPhoto:dp};
 }
 for(const s of sessions){
  step='scoped-truck-validation';
  check(!!prep(s,'missing-dims','餐車',food,photo,{}).error,step);
  check(!!prep(s,'bad-width','餐車',food,photo,{...dims,fengleTruckWidthCm:'-2'}).error,step);
  check(!!prep(s,'url-only','餐車',food,{link:'https://example.invalid/fixture'},dims).error,step);
  check(!!prep(s,'missing-food','餐車',{declared:'yes'},photo,dims).error,step);
  const good=prep(s,'QA-'+s.id);
  check(!good.error&&good.stallDisplayPhoto.truckProof===true,step);
  check(Buffer.from(good.stallDisplayPhoto.bytes).equals(jpeg),step);
  check(Buffer.from(good.stallDisplayPhoto.foodSafetyProof.bytes).equals(pdf),step);
  check(good.stallDisplayPhoto.answers.some(x=>x.key==='fengleTruckLengthCm'&&x.value==='500')&&good.stallDisplayPhoto.answers.some(x=>x.key==='fengleTruckWidthCm'&&x.value==='200'),step);
  check(!JSON.stringify(good.stallDisplayPhoto.answers).includes(food.data),step);
  step='private-object-upload';
  check(await a.__qa_saveRegistrationStallPhotos(env,T,[good])==='',step);
  rows.set(good.id,{id:good.id,tenant_id:T,session_id:s.id,custom_fields_json:good.stallDisplayPhoto.answers});
  check(objects.has(photoBucket+'/'+T+'/'+good.id+'.jpg')&&objects.has(foodBucket+'/'+T+'/'+s.id+'/'+good.id+'.pdf'),step);
  const non=prep(s,'no-food','文創攤',{declared:'no'},{},dims);
  check(!non.error&&!non.stallDisplayPhoto.answers.some(x=>x.kind==='fengle_truck_dimensions_v1'||x.kind==='private_food_safety_proof_v1'),step);
 }
 step='other-scope-unchanged';const outside={...sessions[0],id:'QA-OUTSIDE'};
 const other=prep(outside,'outside','餐車',{declared:'no'},{},{});check(!other.error&&!other.stallDisplayPhoto.truckProof,step);
 // Coordinated deployment gate off: original registration paths are kept.
 step='release-gate-off-original-behavior';
 for(const s of sessions){
   const off={...s,modules_json:JSON.stringify({foodSafetyProof:false,stallDisplayPhoto:'optional',registrationStallCategory:{enabled:true,options:['小老闆','二手攤','文創攤','餐飲桌攤','餐車']}})};
   const legacy=body(off,'餐車',undefined,{link:'https://example.invalid/old-photo'},{});delete legacy.foodSafetyProof;
   const d=detail(off,legacy,null);check(!d.error&&!d.answers.some(x=>x.kind==='fengle_truck_dimensions_v1'),step);
   const p=display(off,legacy,T,'legacy',null);check(!p.error&&!p.truckProof&&p.answers.some(x=>x.value==='已提供照片連結'),step);
   const f=proof(off,legacy,T,'legacy',{value:'餐車'},null,[]);check(f===null,step);
   const blank={...legacy,stallDisplayPhoto:{}};check(!display(off,blank,T,'legacy2',null).error,step);
   if(category){const yes=body(off,'小老闆');check(!a.__qa_littleBossFoodCategoryError(off,yes,T,{value:'小老闆'}),step);}
   const stale=body(s,'餐車',undefined,{link:'https://example.invalid/old-photo'},{});delete stale.foodSafetyProof;
   check(/重新整理/.test(detail(s,stale,null).error||''),'stale-client-dimensions-reload');
   check(/重新整理/.test(proof(s,stale,T,'stale',{value:'餐車'},null,[]).error||''),'stale-client-food-reload');
   const stalePhoto=body(s,'餐車',food,{link:'https://example.invalid/old-photo'},dims);
   check(/重新整理/.test(display(s,stalePhoto,T,'stale',null).error||''),'stale-client-photo-reload');
 }
  step='category-route';
 for(const cat of ['小老闆','二手攤','文創攤']){
   const b=body(sessions[0],cat);
   const result=proof(sessions[0],b,T,'cat-test',{value:cat},null,[]);
   check(category?!!result?.error:!!result?.bytes,step);
 }
 const later=proof(sessions[1],body(sessions[1],'文創攤'),T,'later',{value:'文創攤'},null,[]);
 check(!!later?.bytes,step);
 if(category){
   const b=body(sessions[0],'餐飲桌攤',{declared:'no'},{},{}),wrong=proof(sessions[0],b,T,'wrong-food',{value:'餐飲桌攤'},null,[]);
   check(!!wrong?.error,'explicit-matching-food-declaration');
 }
 step='upload-conflict-safe';
 const coll=prep(sessions[0],'collision'),existing=photoBucket+'/'+T+'/collision.jpg';objects.set(existing,Buffer.from('previous'));
 check(!!await a.__qa_saveRegistrationStallPhotos(env,T,[coll]),step);
 check(objects.get(existing).toString()==='previous',step);
 check(!objects.has(foodBucket+'/'+T+'/'+ids[0]+'/collision.pdf'),step);
 step='commit-reject-uncertain-cleanup';
 const reject=prep(sessions[0],'reject');check(await a.__qa_saveRegistrationStallPhotos(env,T,[reject])==='',step);
 await a.__qa_cleanupRejectedRegistrationPhotos(env,T,[reject],{ok:false});
 check(!objects.has(photoBucket+'/'+T+'/reject.jpg')&&!objects.has(foodBucket+'/'+T+'/'+ids[0]+'/reject.pdf'),step);
 const uncertain=prep(sessions[0],'uncertain');check(await a.__qa_saveRegistrationStallPhotos(env,T,[uncertain])==='',step);
 await a.__qa_cleanupRejectedRegistrationPhotos(env,T,[uncertain],{ok:false,commitUncertain:true});
 check(objects.has(photoBucket+'/'+T+'/uncertain.jpg')&&objects.has(foodBucket+'/'+T+'/'+ids[0]+'/uncertain.pdf'),step);
 function role(name,scope,allowed=[]){const r={id:name,email:name+'@example.invalid',normalized_role:name,role:name,is_active:true,scope_type:scope};staff.set(r.email,r);perms.set(r.email,allowed);return r;}
 const owner=role('organizer_owner','all'),reviewer=role('session_admin','session',[ids[0]]),finance=role('finance_admin','session',[ids[0]]),onsite=role('onsite_staff','session',[ids[0]]);
 async function read(action,u,regId='QA-'+ids[0],sessionId=ids[0],tenant=T){
   const token=u?await a.__qa_issueAdminToken(u,T,env):'bad';
   const result=await a.default.fetch(new Request('https://fixture.invalid/?action='+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,tenant,email:u?.email||'unknown@example.invalid',token,regId,sessionId})}),env,{});
   return result.json();
 }
 for(const action of ['getFoodSafetyProof','getStallDisplayPhoto']){
  step='authorized-private-link:'+action;
  for(const u of [owner,reviewer]){const r=await read(action,u);check(String(r.fileUrl||r.imageUrl||'').includes('token=fixture-only'),step);}
  const before=signCalls;step='denied-private-link:'+action;
  for(const u of [finance,onsite,null])check(!!(await read(action,u)).error,step);
  check(!!(await read(action,reviewer,'QA-'+ids[1],ids[1])).error,step);
  check(signCalls===before,step);
 }
 check(blocked===0,'no-live-network-attempts');
 await fs.unlink(fixturePath);
 console.log('PASS coordinated gate false/true and stale client: exact active compiled runtime smoke: named helper pins, scoped truck dimensions/JPEG and food PDF, category mode='+category+', collision/rejection cleanup, uncertain preservation, authorized scoped links and denied roles; synthetic fetch only.');
} catch {
 // Do not log actual source, request/credential payloads, exception stack or API details.
 console.error('FAIL exact active compiled runtime smoke at '+step);
 process.exitCode=1;
}
