import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {PGlite}=require(process.env.PGLITE_PATH||'/tmp/2bl-signing-invite-qa/node_modules/@electric-sql/pglite');
const read=n=>readFile(new URL('../dynamic_templates_isolated/'+n,import.meta.url),'utf8');
const toUrl=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
let admin=process.env.ADMIN_CANDIDATE?await readFile(process.env.ADMIN_CANDIDATE,'utf8'):await read('admin.template-candidate.html');
const workerSource=await read('worker.template-candidate.mjs');
const authSource=await read('admin-authorization.template-candidate.js');
assert.equal(workerSource.split('./lib/admin-authorization.js').length,2);
const {default:worker,issueAdminToken}=await import(toUrl(workerSource.replace('./lib/admin-authorization.js',toUrl(authSource))));
const db=new PGlite(), tenant='tuibile', sid='SES_5c1f464a6844423b9bc3', owner='fixture-owner@example.invalid', actor2='fixture-onsite@example.invalid';
const q=async(s,p=[])=> (await db.query(s,p)).rows;
const env={JWT_SECRET:'synthetic-local-test-context-only',AUTH_SECRET:'synthetic-legacy-unused',SUPABASE_SERVICE_ROLE_KEY:'fixture-service-role',AGREEMENT_TEMPLATE_V2_ENABLED:'true'};
let server,browser,base;
const originalFetch=globalThis.fetch;
globalThis.fetch=(u,o)=>{const url=new URL(typeof u==='string'?u:u.url??u.href);if(url.origin!==base)throw Error('Nonfixture fetch blocked: '+url.origin);return originalFetch(u,o)};
const trace=[], failures=[];
const output=(res,val,status=200)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(val));};
const q1=(t,id)=>q('SELECT doc FROM fixture_records WHERE tbl=$1 AND doc->>\'id\'=$2',[t,id]).then(r=>r[0]?.doc);
const originals=[1,2,3].map(i=>({id:'AGT_ORIG_'+i,tenant_id:tenant,slot_no:i,label:'原範本 '+i,title:'原標題 '+i,version:'V'+i,content:'原正文 '+i}));
const before={id:sid,tenant_id:tenant,name:'合成測試場次',type:'市集場次',region:'台中',venue:'隔離測試場地',status:'報名中',portals:'市集報名',fee:0,deposit:0,limit_count:0,need_review:true,modules_json:{agreement:true},dates_json:[{date:'2099-03-13',start:'14:00',end:'20:00'}],description:'保留場次說明',agreement_required:true,agreement_title:originals[1].title,agreement_version:originals[1].version,agreement_content:originals[1].content,agreement_updated_at:'2026-12-29T00:00:00.000Z'};
const ownerRow={id:'STAFF_FX1',tenant_id:tenant,email:owner,role:'organizer_owner',scope_type:'all',is_active:true};
const onsiteRow={id:'STAFF_FX2',tenant_id:tenant,email:actor2,role:'onsite_staff',scope_type:'session',limit_sessions:sid,is_active:true};
async function rest(req,res,u,body){
 assert.equal(req.headers.authorization,'Bearer fixture-service-role');
 let table=u.pathname.slice('/rest/v1/'.length);
 const mode=req.method, search=u.searchParams;
 if(table==='rpc/create_agreement_template_v2'&&mode==='POST'){
  const p=['p_tenant','p_id','p_label','p_title','p_version','p_content'].map(k=>body[k]);
  try{const [r]=await q('SELECT public.create_agreement_template_v2($1,$2,$3,$4,$5,$6) result',p);return output(res,r.result);}
  catch(e){return output(res,{code:e.code||'fixture_conflict'},409);}
 }
 const filters=[];
 for(const [k,v] of search){if(['select','order','limit','offset'].includes(k))continue;if(v.startsWith('eq.'))filters.push([k,v.slice(3)]);}
 if(table==='tenant_agreement_templates'){
  assert.equal(mode,'GET','legacy overwrite reached isolated adapter');
  const rows=await q('SELECT * FROM public.tenant_agreement_templates ORDER BY slot_no');
  return output(res,rows.filter(r=>filters.every(([k,v])=>String(r[k])===v)));
 }
 if(mode==='GET'){
  const rows=await q('SELECT doc FROM fixture_records WHERE tbl=$1',[table]);
  return output(res,rows.map(r=>r.doc).filter(r=>filters.every(([k,v])=>String(r[k])===v)));
 }
 if(table==='sessions'&&mode==='PATCH'){
  const id=search.get('id'),t=search.get('tenant_id');assert.equal(id,'eq.'+sid);assert.equal(t,'eq.'+tenant);
  const rows=await q("UPDATE fixture_records SET doc=doc||$1::jsonb WHERE tbl='sessions' AND doc->>'id'=$2 AND doc->>'tenant_id'=$3 RETURNING doc",[JSON.stringify(body),sid,tenant]);
  return output(res,rows.map(r=>r.doc));
 }
 throw Error('Unrecognized DB write '+mode+' '+table);
}
try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE TABLE public.tenant_agreement_templates(id text PRIMARY KEY,tenant_id text NOT NULL,slot_no integer,label text,title text,version text,content text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE fixture_records(tbl text NOT NULL,doc jsonb NOT NULL);CREATE TABLE history(version text,body text);`);
 for(const r of [...originals,{...originals[0],id:'OTHER',tenant_id:'unrelated-qa',content:'不得出現在第一租戶'}])await q('INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,label,title,version,content) VALUES ($1,$2,$3,$4,$5,$6,$7)',Object.values(r));
 for(const [tbl,doc] of [['staff',ownerRow],['staff',onsiteRow],['sessions',before],['tenants',{id:tenant,name:'合成租戶',config_json:{}}],['payment_profiles',{id:'QA_PAY',tenant_id:tenant,name:'合成收款設定（非真實帳戶）',mode:'tuibile_self',owner_name:'QA',allowed_methods:{bank:false,linepay:false,card:false},is_default:true,is_enabled:true}]])await q('INSERT INTO fixture_records(tbl,doc) VALUES ($1,$2::jsonb)',[tbl,JSON.stringify(doc)]);
 await q('INSERT INTO history VALUES ($1,$2)',[before.agreement_version,before.agreement_content]);
 await db.exec(await read('create-template-v2.sql'));
 const oldRows=await q('SELECT * FROM public.tenant_agreement_templates WHERE tenant_id=$1 ORDER BY slot_no',[tenant]);
 const history=await q('SELECT * FROM history');
 server=createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,base),method=req.method,data=[];
   for await(const c of req)data.push(c);
   const raw=Buffer.concat(data);let body={};if(raw.length)body=JSON.parse(raw.toString());
   if(u.pathname==='/admin.html'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(admin);return;}
   if(u.pathname.startsWith('/rest/v1/'))return await rest(req,res,u,body);
   if(!['/api','/api/admin/me'].includes(u.pathname)){res.writeHead(404);res.end();return;}
   const action=body.action||u.searchParams.get('action')||u.pathname;
   trace.push({method,action,slot:body.agreementTemplateSlot,version:body.agreementVersion});
   const response=await worker.fetch(new Request(u,{method,headers:req.headers,...(method==='POST'?{body:raw}:{})}),env,{waitUntil:()=>{}});
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch(e){failures.push(String(e));output(res,{error:'isolation failure'},500);}
 });
 await new Promise((r,j)=>server.once('error',j).listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 env.SUPABASE_URL=base;
 assert.equal(admin.split("'https://2bl-v7.ndiangrace.workers.dev'").length,2);admin=admin.replace("'https://2bl-v7.ndiangrace.workers.dev'",JSON.stringify(base+'/api'));
 const token=await issueAdminToken(ownerRow,tenant,env), low=await issueAdminToken(onsiteRow,tenant,env);
 const direct=(action,obj)=>fetch(base+'/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,tenant,email:owner,token,...obj})}).then(r=>r.json());
 const pub=()=>fetch(base+'/api?'+new URLSearchParams({action:'getSessionAgreement',tenant,id:sid})).then(r=>r.json());
 assert.equal((await pub()).version,'V2');
 const fields={label:'本場補充規範',title:'本場補充規範標題',version:'SUP-V1',content:'本場補充規範原文。'};
 assert.match((await direct('createAgreementTemplate',{...fields,email:actor2,token:low})).error,/權限/);
 assert.match((await direct('saveAgreementTemplate',{...fields,slot_no:2})).error,/覆寫/);
 assert.match((await direct('getAgreementTemplate',{email:'',token:''})).error,/權限/);
 env.AGREEMENT_TEMPLATE_V2_ENABLED='false';assert.match((await direct('createAgreementTemplate',fields)).error,/未啟用/);env.AGREEMENT_TEMPLATE_V2_ENABLED='true';
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/tmp/chromium',args:['--no-sandbox'],headless:true});
 const context=await browser.newContext({viewport:{width:Number(process.env.WIDTH||390),height:844},hasTouch:Number(process.env.WIDTH||390)===390});
 await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await context.addInitScript(s=>localStorage.setItem('tb_v3',JSON.stringify(s)),{email:owner,token,role:'organizer_owner',tenantId:tenant});
 const page=await context.newPage();page.on('pageerror',e=>failures.push(String(e)));
 try{
  const enter=async()=>{await page.goto(base+'/admin.html?tenant='+tenant);await page.locator('#tab-sessions').click();await page.getByText('合成測試場次',{exact:true}).first().waitFor({timeout:12000});};
  const openManage=async()=>{await page.locator('#tab-settings').click();await page.locator("#page-settings button[onclick='openAgreementSettings()']").click();await page.getByRole('heading',{name:'現有合約'}).waitFor();};
  const fill=async v=>{for(const [k,label] of [['label','合約名稱'],['title','合約標題'],['version','唯一版本'],['content','完整合約正文']])await page.getByRole('textbox',{name:label,exact:true}).fill(v[k]);};
  const save=async()=>{await page.getByRole('button',{name:'儲存為新合約'}).click();await page.getByText('新增成功。',{exact:false}).waitFor();};
  await enter();await openManage();assert.equal(await page.getByRole('button',{name:'編輯為新版本'}).count(),3);
  await page.getByRole('button',{name:'＋ 新增合約'}).click();await fill(fields);await save();assert.equal(await page.getByRole('button',{name:'編輯為新版本'}).count(),4);
  const chosen=async(n)=>{await enter();await page.getByRole('button',{name:'場次設定',exact:true}).first().click();await page.locator('#set_agreementTemplate').waitFor({state:'attached'});await page.locator('#set_agreementTemplate').selectOption('template:'+n);await page.locator('#set_food_safety_proof').check();const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.request().postDataJSON().action==='updateSession');await page.getByRole('button',{name:'儲存場次設定',exact:true}).click();assert.equal((await (await response).json()).success,true);};
  await chosen(4);const v1=await pub();assert.equal(v1.version,'SUP-V1');assert.equal(v1.content,fields.content);
  await enter();await openManage();await page.getByRole('article').filter({has:page.getByRole('heading',{name:fields.label,exact:true})}).getByRole('button',{name:'編輯為新版本'}).click();assert.equal(await page.getByRole('textbox',{name:'完整合約正文'}).inputValue(),fields.content);
  const newer={...fields,version:'SUP-V2',content:'另存的新版本。'};await fill(newer);await save();assert.equal((await pub()).version,'SUP-V1');
  await chosen(5);const v2=await pub();assert.equal(v2.version,'SUP-V2');assert.equal(v2.content,newer.content);
  const rows=await q('SELECT * FROM public.tenant_agreement_templates WHERE tenant_id=$1 ORDER BY slot_no',[tenant]);assert.deepEqual(rows.slice(0,3),oldRows);assert.deepEqual(rows.slice(3).map(x=>[x.slot_no,x.version,x.content]),[[4,fields.version,fields.content],[5,newer.version,newer.content]]);
  assert.deepEqual(await q('SELECT * FROM history'),history);
  // A draft must not be returned by the public fallback when only new-version rows exist.
  await q("UPDATE fixture_records SET doc=doc||$1::jsonb WHERE tbl='sessions' AND doc->>'id'=$2",[JSON.stringify({agreement_content:'',agreement_version:''}),sid]);
  await q("UPDATE public.tenant_agreement_templates SET content='' WHERE tenant_id=$1 AND slot_no<=3",[tenant]);
  const fallback=await pub();assert.equal(fallback.content,'');assert.notEqual(fallback.version,'SUP-V1');assert.notEqual(fallback.version,'SUP-V2');
  await q("UPDATE fixture_records SET doc=doc||$1::jsonb WHERE tbl='sessions' AND doc->>'id'=$2",[JSON.stringify({agreement_content:newer.content,agreement_version:newer.version}),sid]);
  for(const r of oldRows)await q('UPDATE public.tenant_agreement_templates SET content=$1 WHERE id=$2',[r.content,r.id]);
  assert.deepEqual(trace.filter(r=>r.action==='updateSession').map(r=>[r.slot,r.version]),[[4,fields.version],[5,newer.version]]);
  const after=await q1('sessions',sid);assert.equal(after.description,before.description); assert.equal((typeof after.modules_json==='string'?JSON.parse(after.modules_json):after.modules_json).foodSafetyProof,true);assert.equal(after.agreement_required,before.agreement_required);
  // A legacy client with no snapshot-preserve marker must not overwrite an applied version.
  const oldClient=await direct('updateSession',{id:sid,sessionId:sid,agreementTitle:'非法覆蓋',agreementVersion:'MODIFIED',agreementContent:'非法覆蓋'});assert.ok(!oldClient.error,JSON.stringify(oldClient));assert.equal((await pub()).version,'SUP-V2');
  assert.deepEqual(failures,[]);
  console.log('PASS real '+(process.env.WIDTH||390)+'px admin page -> isolated HTTP Worker -> PGlite: add slot 4, apply it, copy to slot 5, old selected snapshot unchanged until explicitly applying new version, original slots/history preserved, wrong role/disabled feature denied, old client cannot overwrite.');
 }catch(e){console.error('Fixture route trace (no credentials)',trace.slice(-40));console.error('Fixture errors',failures);throw e;}
}finally{
 if(browser)await browser.close();if(server)await new Promise(r=>{server.close(r);server.closeAllConnections()});await db.close();
}
