// Isolated exact bundled Worker export route mock; no production requests, credentials, raw payload logs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import {SourceTextModule,createContext} from 'node:vm';
import {rows,readKey,now} from './test.mjs';
import {buildCoserFullWorkbook} from './workbook.mjs';
const T='tuibile',S='SES_46f5567c897d42a181d6',origin='https://douhmxipedgpfbvfynbq.supabase.co';
let step='INPUT';const at=x=>step=x;
const sha=s=>createHash('sha256').update(s).digest('hex');
const [,,candidatePath,expectedHash]=process.argv;
const snapshot={tenant:T,sessionId:S,complete:true,total:rows.length,rows:rows.map(r=>({...r,memberContact:r.payloadAvailable?{tenant:T,memberId:r.memberId,verified:true,historical:false,contact:{name:'QA contact',nickname:'QA',phone:'0900000000',email:'qa@example.invalid'}}:null}))};
let role='organizer_owner',roleActive=true,readCount=0,unexpected=0,revokeAfterRead=false,wrongScope=false;
const staffId='QA_EXPORT_OWNER',email='export-owner@example.invalid';
const owner={id:staffId,tenant_id:T,email,role:'organizer_owner',scope_type:'all',is_active:true};
const key=await readKey('test-key');
const env={COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,COSER_FULL_EXPORT_READY:'true',COSER_PROFILE_KEY_ID:'test-key',COSER_PROFILE_KEY_HEX:Buffer.from(key).toString('hex'),SUPABASE_URL:origin,SUPABASE_SERVICE_ROLE_KEY:'fixture-only',SUPABASE_KEY:'fixture-only',JWT_SECRET:'fixture-synthetic-only',AUTH_SECRET:'fixture-legacy-only'};
async function fetch(raw,opts={}){
 const u=new URL(typeof raw==='string'?raw:raw.url),method=opts.method||'GET';
 if(u.origin!==origin||opts.headers?.Authorization!=='Bearer fixture-only'){unexpected++;throw Error('fixture network blocked');}
 const t=u.pathname.split('/').at(-1);
 if(t==='staff'&&method==='GET'){
  if(!roleActive)return Response.json([]);
  return Response.json([{...owner,role,normalized_role:role,scope_type:role==='organizer_owner'?'all':'session',limit_sessions:wrongScope?'OTHER':S}]);
 }
 if(t==='staff_session_permissions'&&method==='GET')return Response.json([]);
 if(t==='coser_full_export_snapshot_v3'&&method==='POST'){
  const b=JSON.parse(opts.body);assert.equal(b.p_t,T);assert.equal(b.p_s,S);assert.equal(b.p_actor,staffId);assert.equal(b.p_kind,'all');
  readCount++;if(revokeAfterRead)roleActive=false;return Response.json(snapshot);
 }
 unexpected++;throw Error('fixture request blocked');
}
try{
 at('CANDIDATE_PIN');assert.match(expectedHash||'',/^[a-f0-9]{64}$/);const source=readFileSync(candidatePath,'utf8');assert.equal(sha(source),expectedHash);
 at('ISOLATED_IMPORT');const ctx=createContext({console:{log(){},error(){},warn(){},info(){}},crypto:webcrypto,fetch,Response,Request,Headers,URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,structuredClone,AbortController,AbortSignal});
 const m=new SourceTextModule(source+'\nexport {issueAdminToken as __fixtureToken};',{context:ctx,importModuleDynamically:()=>{throw Error('fixture import blocked');}});
 await m.link(()=>{throw Error('fixture import blocked');});await m.evaluate({timeout:5000});
 const worker=m.namespace.default,token=await m.namespace.__fixtureToken(owner,T,env);assert.equal(typeof worker.fetch,'function');assert.equal(typeof worker.scheduled,'function');
 const call=(body={},options={})=>worker.fetch(new Request(options.url||'https://fixture.invalid/api?action=coserFullExport',{method:options.method||'POST',headers:{'content-type':'application/json',origin:options.origin||'https://2b-love.com'},body:JSON.stringify({tenant:T,sessionId:S,email,token,kind:'all',...body})}),env,{waitUntil(){}});
 at('DEFAULT_DISABLED');delete env.COSER_FULL_EXPORT_READY;assert.equal((await call()).status,503);assert.equal(readCount,0);env.COSER_FULL_EXPORT_READY='true';
 at('SCOPE_AND_ROLE');assert.equal((await call({tenant:'other'})).status,403);assert.equal((await call({sessionId:'other'})).status,403);assert.equal((await call({},{origin:'https://bad.invalid'})).status,403);role='onsite_staff';assert.equal((await call()).status,403);assert.equal(readCount,0);role='organizer_owner';
 at('EXACT_OWNER_EXPORT');const r=await call();assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');const body=await r.json();assert.equal(body.complete,true);assert.equal(body.total,7);assert.equal(body.entries.find(x=>x.kind==='talent').submissionPending,true);assert.equal(body.entries.find(x=>x.kind==='solo').submissionPending,undefined);assert.equal(body.entries[0].data.players[1].name,'QA選手2');assert.equal(body.entries[5].data.players.length,0);assert.equal(body.entries[0].dataState,'legacy_partial');assert.ok(!JSON.stringify(body).includes('MUST-NOT-EXPORT'));assert.ok(!JSON.stringify(body).includes('cipher'));assert.ok(!JSON.stringify(body).includes('synthetic-'));
 const v3=body.entries.at(-1);assert.equal(v3.data.players.length,1);assert.equal(v3.data.teammate.phone,'0912345678');assert.equal(v3.data.teammate.email,'partner@example.invalid');assert.equal(v3.data.teammate.age,17);assert.equal(v3.duoRepresentativeConsent.version,'duo-representative-v3-20261231');assert.equal(v3.agreementVersion,'261231-1');const workbook=buildCoserFullWorkbook(body);assert.ok(workbook.byteLength>1000);
 at('REVOKED_BEFORE_DISCLOSURE');revokeAfterRead=true;assert.equal((await call()).status,403);assert.equal(readCount,2);assert.equal(unexpected,0);
 console.log('PASS exact active full export VM: owner only, fresh role revoked before disclosure, both duo participants same receipt, all five kinds incl expired partial, XLSX generated, no external network or private excluded fields');
}catch{console.error('FULL_EXPORT_SMOKE_REJECTED:'+step);process.exitCode=1;}
