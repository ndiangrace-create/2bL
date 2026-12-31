// Exact active artifact smoke; execute only in isolated VM, no sockets, no production credentials or data.
import {readFile} from 'node:fs/promises';
import {createHash,webcrypto} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
let step='INPUT';
const at=x=>{step=x;};
const hash=s=>createHash('sha256').update(s).digest('hex');
const [livePath,candidatePath,expectedCandidateHash]=process.argv.slice(2);
const tenant='template-qa',sid='SES_TEMPLATE_QA',host='https://template-qa.invalid', dbOrigin='https://db-template-qa.invalid';
const owner={id:'QA_OWNER',tenant_id:tenant,email:'owner@example.invalid',role:'organizer_owner',scope_type:'all',is_active:true};
const low={id:'QA_LOW',tenant_id:tenant,email:'low@example.invalid',role:'onsite_staff',scope_type:'session',limit_sessions:sid,is_active:true};
const originals=[1,2,3].map(slot_no=>({id:'QA_'+slot_no,tenant_id:tenant,slot_no,label:'original '+slot_no,title:'title '+slot_no,version:'V'+slot_no,content:'original content '+slot_no}));
const other={...originals[0],id:'QA_OTHER',tenant_id:'other-qa',content:'private fixture'};
const originalSession={id:sid,tenant_id:tenant,name:'synthetic',event_id:'',type:'市集場次',region:'台中',venue:'fixture',status:'報名中',agreement_required:true,agreement_title:originals[1].title,agreement_version:originals[1].version,agreement_content:originals[1].content,agreement_updated_at:'2000-01-01T00:00:00.000Z',modules_json:'{}',feature_modules_json:'{}'};
const fields={label:'support',title:'supplement',version:'SUP1',content:'fixture supplement'};
const same=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
const quiet={log(){},warn(){},error(){},info(){},debug(){}};
function fixture(){
 const tables={staff:[owner,low],staff_session_permissions:[],platform_staff:[],events:[],sessions:[structuredClone(originalSession)],tenants:[{id:tenant,name:'fixture',status:'active',config_json:{}}],tenant_agreement_templates:structuredClone([...originals,other]),registrations:[],payments:[],payment_profiles:[],error_logs:[]};
 const traces=[];let deniedIO=0;
 const env={JWT_SECRET:'synthetic-fixture-secret-only',AUTH_SECRET:'synthetic-legacy-only',SUPABASE_URL:dbOrigin,SUPABASE_SERVICE_ROLE_KEY:'fixture-service-role',SUPABASE_KEY:'fixture-service-role',AGREEMENT_TEMPLATE_V2_ENABLED:'true'};
 const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
 const fetch=async(input,opts={})=>{
  const r=new Request(input,opts),u=new URL(r.url);
  if(u.origin!==dbOrigin||!u.pathname.startsWith('/rest/v1/')||r.headers.get('authorization')!=='Bearer fixture-service-role'){deniedIO++;throw Error('FIXTURE_IO_DENIED');}
  const table=u.pathname.slice('/rest/v1/'.length);
  traces.push([table,r.method]);
  if(table==='rpc/create_agreement_template_v2'&&r.method==='POST'){
   const b=await r.json();
   if(b.p_tenant!==tenant||tables.tenant_agreement_templates.some(x=>x.tenant_id===tenant&&x.version===b.p_version))return json({code:'fixture_conflict'},409);
   const rows=tables.tenant_agreement_templates.filter(x=>x.tenant_id===tenant),slot_no=Math.max(3,...rows.map(x=>x.slot_no))+1;
   tables.tenant_agreement_templates.push({id:b.p_id,tenant_id:tenant,slot_no,label:b.p_label,title:b.p_title,version:b.p_version,content:b.p_content});
   return json({ok:true,slot_no});
  }
  if(!Object.hasOwn(tables,table)){deniedIO++;throw Error('FIXTURE_UNKNOWN_TABLE');}
  const rows=tables[table].filter(x=>[...u.searchParams].every(([k,v])=>['select','order','limit','offset'].includes(k)||v.startsWith('eq.')&&String(x[k])===v.slice(3)));
  if(r.method==='GET')return json(rows);
  if(r.method==='PATCH'&&table==='sessions'&&u.searchParams.get('tenant_id')==='eq.'+tenant&&u.searchParams.get('id')==='eq.'+sid){
   assert.equal(rows.length,1);Object.assign(rows[0],await r.json());return json(rows);
  }
  if(r.method==='POST'&&table==='sessions'){
   const b=await r.json();assert.equal(b.tenant_id,tenant);assert.notEqual(b.id,sid);tables.sessions.push(b);return json([b]);
  }
  deniedIO++;throw Error('FIXTURE_WRITE_DENIED');
 };
 return {tables,traces,env,fetch,get deniedIO(){return deniedIO;}};
}
async function load(source,f){
 const sandbox=vm.createContext({console:quiet,fetch:f.fetch,crypto:webcrypto,TextEncoder,TextDecoder,URL,URLSearchParams,Request,Response,Headers,AbortController,AbortSignal,atob,btoa,setTimeout,clearTimeout,structuredClone});
 const m=new vm.SourceTextModule(source+'\nexport {issueAdminToken as __fixtureIssueToken};',{context:sandbox,identifier:'fixture-bundled-worker',importModuleDynamically:()=>{throw Error('FIXTURE_IMPORT_DENIED');}});
 await m.link(()=>{throw Error('FIXTURE_IMPORT_DENIED');});await m.evaluate({timeout:5000});
 const worker=m.namespace.default,issue=m.namespace.__fixtureIssueToken;assert.equal(typeof worker.fetch,'function');assert.equal(typeof issue,'function');
 const tok=await issue(owner,tenant,f.env),lowTok=await issue(low,tenant,f.env);
 const call=async(action,data={},method='POST')=>{
  const b={action,tenant,email:owner.email,token:tok,...data};
  const u=host+'/api'+(method==='GET'?'?'+new URLSearchParams(b):'');
  const r=await worker.fetch(new Request(u,{method,headers:{'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(b)}:{})}),f.env,{waitUntil:()=>{}});
  return {status:r.status,body:await r.json()};
 };
 return {call,low: {email:low.email,token:lowTok}};
}
function pass(x){console.log('PASS '+x);}
try{
 at('PIN');assert.ok(livePath&&candidatePath);const live=await readFile(livePath,'utf8'),candidate=await readFile(candidatePath,'utf8');
 assert.equal(hash(live),'792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165');assert.match(expectedCandidateHash||'',/^[a-f0-9]{64}$/);assert.equal(hash(candidate),expectedCandidateHash);pass(step);
 at('ISOLATED_IMPORT');const f=fixture(),baseline=fixture(),a=await load(candidate,f),old=await load(live,baseline);pass(step);
 at('OWNER_LIST_1_TO_3');const initial=await a.call('getAgreementTemplate',{},'GET');assert.equal(initial.body.length,3);same(initial.body.map(x=>x.version),['V1','V2','V3']);pass(step);
 at('FRESH_ROLE_DENIAL');const denied=await a.call('createAgreementTemplate',{...fields,...a.low});assert.ok(denied.body.error);
 f.tables.staff[0]={...owner,is_active:false};assert.ok((await a.call('createAgreementTemplate',fields)).body.error);f.tables.staff[0]=owner;
 assert.equal(f.tables.tenant_agreement_templates.length,4);pass(step);
 at('OFF_BY_DEFAULT');delete f.env.AGREEMENT_TEMPLATE_V2_ENABLED;assert.ok((await a.call('createAgreementTemplate',fields)).body.error);f.env.AGREEMENT_TEMPLATE_V2_ENABLED='true';pass(step);
 at('CREATE_AND_COPY');const v1=await a.call('createAgreementTemplate',fields);assert.equal(v1.body.ok,true);assert.equal(v1.body.slot_no,4);
 assert.ok((await a.call('createAgreementTemplate',fields)).body.error);const v2=await a.call('createAgreementTemplate',{...fields,version:'SUP2',content:'fixture second version'});assert.equal(v2.body.slot_no,5);
 const list=await a.call('getAgreementTemplate',{},'GET');same(list.body.map(x=>x.slot_no),[1,2,3,4,5]);same(f.tables.tenant_agreement_templates.slice(0,3),originals);pass(step);
 at('SNAPSHOT_UNCHANGED');let snap=await a.call('getSessionAgreement',{id:sid},'GET');assert.equal(snap.body.version,'V2');assert.equal(snap.body.content,originals[1].content);
 assert.ok((await a.call('saveAgreementTemplate',{...fields,slot_no:2})).body.error);
 assert.equal((await a.call('updateSession',{id:sid,sessionId:sid,agreementTemplateSlot:4,agreementVersion:'SUP1',agreementRequired:true})).body.success,true);
 snap=await a.call('getSessionAgreement',{id:sid},'GET');assert.equal(snap.body.version,'SUP1');assert.equal(snap.body.content,fields.content);
 assert.ok((await a.call('updateSession',{id:sid,sessionId:sid,agreementTemplateSlot:5,agreementVersion:'WRONG'})).body.error);
 assert.equal((await a.call('updateSession',{id:sid,sessionId:sid,agreementTitle:'untrusted',agreementVersion:'untrusted',agreementContent:'untrusted',agreementRequired:true})).body.success,true);
 snap=await a.call('getSessionAgreement',{id:sid},'GET');assert.equal(snap.body.version,'SUP1');assert.equal(snap.body.content,fields.content);
 assert.equal((await a.call('updateSession',{id:sid,sessionId:sid,agreementTemplateSlot:5,agreementVersion:'SUP2',agreementRequired:true})).body.success,true);
 assert.equal((await a.call('getSessionAgreement',{id:sid},'GET')).body.version,'SUP2');pass(step);
 at('EXPLICIT_FALLBACK');
 const chosen=(title,version)=>Object.assign(f.tables.sessions[0],{agreement_content:'',agreement_title:title,agreement_version:version});
 const readSelected=()=>a.call('getSessionAgreement',{id:sid},'GET');
 // Explicit empty session snapshot must resolve exact selected IDOL/Coser template, not first nonblank slot.
 chosen(originals[1].title,originals[1].version);
 let selected=await readSelected();assert.equal(selected.body.version,'V2');assert.equal(selected.body.content,originals[1].content);
 chosen(originals[0].title,originals[0].version);selected=await readSelected();assert.equal(selected.body.version,'V1');assert.equal(selected.body.content,originals[0].content);
 chosen(fields.title,'SUP2');selected=await readSelected();assert.equal(selected.body.version,'SUP2');assert.equal(selected.body.content,'fixture second version');
 chosen(originals[1].title,originals[0].version);selected=await readSelected();assert.ok(selected.body.error&&!selected.body.content);
 chosen(originals[1].title,originals[1].version);f.tables.tenant_agreement_templates.push({...originals[1],id:'QA_DUP',slot_no:99});selected=await readSelected();assert.ok(selected.body.error&&!selected.body.content);f.tables.tenant_agreement_templates.pop();
 chosen(originals[1].title,'');selected=await readSelected();assert.equal(selected.body.version,'V2');assert.equal(selected.body.content,originals[1].content);
 // Feature flag controls template management, not correctness of an explicitly selected contract.
 delete f.env.AGREEMENT_TEMPLATE_V2_ENABLED;chosen(originals[1].title,originals[1].version);selected=await readSelected();assert.equal(selected.body.version,'V2');f.env.AGREEMENT_TEMPLATE_V2_ENABLED='true';pass(step);
 at('DRAFT_FALLBACK');f.tables.sessions[0].agreement_title='';f.tables.sessions[0].agreement_content='';f.tables.sessions[0].agreement_version='';for(const r of f.tables.tenant_agreement_templates)if(r.tenant_id===tenant&&r.slot_no<=3)r.content='';
 assert.equal((await a.call('getSessionAgreement',{id:sid},'GET')).body.content,'');pass(step);
 at('RETAINED_ROUTES');for(const [action,method] of [['getFoodSafetyProof','GET'],['getStallDisplayPhoto','GET'],['adminPreviewSafeMemberCleanup','POST'],['adminRemoveSafeDuplicateMember','POST'],['confirmPayment','POST'],['sendPaymentReminder','POST'],['undoPaymentReport','POST'],['previewVendorRegistrationEmail','POST'],['sendVendorRegistrationEmail','POST']]){
  const invalid={email:'',token:'',regId:'QA_NONEXISTENT',sessionId:sid,id:'QA_NONEXISTENT'};
  const before=baseline.traces.length,after=f.traces.length;
  const x=await old.call(action,invalid,method),y=await a.call(action,invalid,method);same(x,y);same(baseline.traces.slice(before),f.traces.slice(after));assert.ok(x.body.error||x.status>=400);
 }pass(step);
 at('NO_EXTERNAL_IO');assert.equal(f.deniedIO,0);assert.equal(baseline.deniedIO,0);pass(step);
}catch{console.error('EXACT_SMOKE_REJECTED:'+step);process.exitCode=1;}
