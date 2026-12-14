import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {createHmac,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {buildSharedWorker} from './build-shared-worker.mjs';
import {taipeiDay} from './market-intel/event-contract.mjs';

// No production credentials or URL inputs. All network I/O is to the disposable runner.
const local='http://127.0.0.1:53000', dbContainer=process.env.TEST_DB_CONTAINER;
const dbSecret='isolated-postgrest-test-secret-not-production', adminSecret='isolated-admin-test-only';
const jwt=(payload,secret)=>{
 const part=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const input=part({alg:'HS256',typ:'JWT'})+'.'+part(payload);
 return input+'.'+createHmac('sha256',secret).update(input).digest('base64url');
};
const roleToken=role=>jwt({role,exp:Math.floor(Date.now()/1000)+600},dbSecret);
const sql=s=>execFileSync('docker',['exec','-i',dbContainer,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','alliance_isolated'],{input:s,encoding:'utf8'});
test('combined Worker and real PostgREST: named RPCs, owner revocation, public maps and private access',async t=>{
 assert.match(dbContainer??'',/^[a-f0-9]{12,64}$/);
 const realFetch=globalThis.fetch;
 const direct=(path,body,role)=>realFetch(local+path,{method:'POST',headers:{'Content-Type':'application/json',...(role?{Authorization:'Bearer '+roleToken(role)}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 const mapArgs={p_city:'',p_kind:'',p_category:'',p_query:'',p_slug:'',p_after:null,p_limit:2};
 let ready=false;
 for(let i=0;i<30;i++){
  try{const r=await direct('/rpc/friendly_map_page',mapArgs,'service_role');if(r.ok){assert.deepEqual(await r.json(),[]);ready=true;break;}}catch{}
  await delay(500);
 }
 assert.ok(ready,'PostgREST RPC schema cache did not become ready');
 for(const role of [null,'anon','authenticated']){
  const r=await direct('/rpc/friendly_map_page',mapArgs,role);
  assert.ok([401,403,404].includes(r.status),'public role must not access trusted map RPC: '+r.status);
 }
 sql("insert into friendly_alliance.stores(id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent,review_revision) values('11111111-1111-4111-8111-111111111111','tuibile','manual','Test Store','台中市','Test Address',24,120,'test-store','active',true,1); insert into friendly_alliance.contacts(store_id,internal_notes) values('11111111-1111-4111-8111-111111111111','PRIVATE STORE NOTE');");
 const mainRoot=new URL('../reviewed-main/',import.meta.url);
 const combined=await buildSharedWorker({mainSource:await readFile(new URL('worker.js',mainRoot),'utf8'),candidateSource:await readFile(new URL('../worker.js',import.meta.url),'utf8')});
 const file=new URL('.postgrest-test-'+randomUUID()+'.mjs',mainRoot);
 await writeFile(file,combined,{flag:'wx',mode:0o600});t.after(()=>unlink(file));
 const {default:worker}=await import(file.href);
 const dbToken=roleToken('service_role');
 const env={SUPABASE_URL:local,SUPABASE_SERVICE_ROLE_KEY:dbToken,JWT_SECRET:adminSecret,AUTH_SECRET:'isolated-legacy-only'};
 const seen=[];
 // Supabase prefixes PostgREST with /rest/v1. Translate only that path on loopback.
 // Response bodies, SQL, HTTP statuses and role enforcement remain real.
 globalThis.fetch=async(input,init)=>{
  const u=new URL(input);
  assert.equal(u.origin,local);assert.ok(u.pathname.startsWith('/rest/v1/'));
  assert.equal(init.headers.Authorization,'Bearer '+dbToken);
  seen.push(u.pathname);
  return realFetch(local+u.pathname.slice('/rest/v1'.length)+u.search,{...init,signal:AbortSignal.timeout(10000)});
 };
 t.after(()=>{globalThis.fetch=realFetch;});
 const base='https://2bl-v7.ndiangrace.workers.dev', origin='https://2b-love.com';
 const auth={_tenantId:'tuibile',email:'owner@example.invalid',token:jwt({email:'owner@example.invalid',tenant_id:'tuibile',role:'organizer_owner',expires_at:Date.now()+600000},adminSecret)};
 const req=async(path,body)=>{
  const response=await worker.fetch(new Request(base+path,body===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),env,{waitUntil:()=>{}});
  return {status:response.status,json:await response.json()};
 };
 const day=taipeiDay(new Date()),offset=n=>{const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const start=offset(4),end=offset(5),deadline=offset(2);
 const e={name:'Test Market',organizer:'Test Organizer',city:'台中市',address:'Test address',start_date:start,end_date:end,deadline,application_url:'https://example.invalid/apply',evidence:'PRIVATE SOURCE EVIDENCE',categories:['手作']};
 const source='https://www.facebook.com/groups/example/posts/123/';
 const stage={...auth,source_kind:'original',thread_month:start.slice(0,7),thread_url:source,source_text:e.evidence,events:[e]};
 const market='/market-intel/public?kind=custom&from='+day+'&to='+end;
 const map='/?action=getFriendlyMap&tenant=tuibile';
 const stores=await req(map);assert.equal(stores.status,200);assert.equal(stores.json.stores[0].name,'Test Store');assert.ok(!JSON.stringify(stores.json).includes('PRIVATE STORE NOTE'));
 assert.equal((await req('/market-intel/stage',{...stage,token:'invalid'})).status,403);
 const first=await req('/market-intel/stage',stage);assert.equal(first.status,200,JSON.stringify(first.json));const eventId=first.json.rows[0].id;
 assert.equal(first.json.rows[0].outcome,'staged');
 const repeat=await req('/market-intel/stage',stage);assert.equal(repeat.json.rows[0].id,eventId);assert.equal(repeat.json.rows[0].outcome,'duplicate');
 assert.deepEqual((await req(market)).json.rows,[]);
 const inbox=await req('/market-intel/inbox',{...auth,reviewStatus:'pending'});assert.equal(inbox.status,200);assert.equal(inbox.json.rows[0].record.evidence,e.evidence);
 const change={public_consent:true,source_verified:true,location_verified:true,application_verified_url:e.application_url,source_verified_url:source,verified_start_date:start,verified_end_date:end,verified_address:e.address,verified_city:e.city,latitude:24.1,longitude:120.6,recruitment_status:'open'};
 const review=(revision,action,change={})=>req('/market-intel/review',{...auth,eventId,revision,action,change});
 assert.equal((await review(0,'approve',change)).json.reviewStatus,'active');
 const published=await req(market+'&limit=1');assert.equal(published.status,200);assert.equal(published.json.rows[0].application_url,e.application_url);assert.equal(published.json.next,null);assert.ok(!JSON.stringify(published.json).includes(e.evidence));
 assert.equal((await review(0,'pause')).status,409);
 assert.equal((await review(1,'pause')).json.reviewStatus,'paused');
 assert.deepEqual((await req(market)).json.rows,[]);
 // SQLSTATE 22023 must survive the actual Worker's PostgREST error wrapper.
 assert.equal((await review(2,'correct',{deadline:offset(10)})).status,400);
 assert.equal((await review(2,'correct',{fee:'500'})).json.reviewStatus,'pending');
 assert.equal((await review(3,'approve',change)).json.reviewStatus,'active');
 assert.equal((await req(market)).json.rows[0].fee,'500');
 sql("update public.staff set is_active=false; update friendly_alliance.stores set status='paused';");
 assert.equal((await req('/market-intel/inbox',{...auth,reviewStatus:'active'})).status,403);
 assert.equal((await review(4,'pause')).status,403);
 assert.deepEqual((await req(map)).json.stores,[]);
 const denied=await direct('/rpc/friendly_market_inbox',{p_tenant:'tuibile',p_status:'active',p_after:null,p_limit:10},'authenticated');
 assert.ok([401,403,404].includes(denied.status));
 assert.ok(seen.includes('/rest/v1/staff')&&seen.includes('/rest/v1/rpc/friendly_market_review')&&seen.includes('/rest/v1/rpc/friendly_map_page'));
});
