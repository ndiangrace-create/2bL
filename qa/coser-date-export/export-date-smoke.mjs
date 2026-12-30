import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import {createContext,SourceTextModule} from 'node:vm';
import {buildCoserFullWorkbook} from '../../coser-export.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
const T='tuibile',S='SES_46f5567c897d42a181d6',D1='2027-03-13',D2='2027-03-14',origin='https://douhmxipedgpfbvfynbq.supabase.co';
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const keyId='test-key',kb=crypto.getRandomValues(new Uint8Array(32)),expiry=Date.now()+600000;
const person=i=>({name:'QA-Person-'+i,alias:'QA'+i,birth:'2000-01-01',mobile:'0900000000',email:'qa'+i+'@example.invalid',work:'Work',character:'Character',publicAs:'alias',idNumber:'NO_PRIVATE_FIELD'});
const contact={name:'QA contact',nickname:'QA',phone:'0900000000',email:'contact@example.invalid'};
const row=(kind,i)=>({tenant:T,sessionId:S,receipt:id(i),ref:id(i+100),requestId:id(i+200),memberId:'synthetic-'+i,kind,status:'accepted',registeredAt:'2026-12-30T00:00:00Z',ruleVersion:'QA-rule',agreementVersion:'QA-agreement',summary:'QA team｜QA show',payloadAvailable:true,contestFeeTwd:kind==='solo'?200:kind==='duo'?400:null,availability:[D1,D2],assignedDate:kind==='photographer'?null:D2,memberContact:{tenant:T,memberId:'synthetic-'+i,verified:true,historical:true,contact}});
async function seal(r,v){
 const key=await crypto.subtle.importKey('raw',kb,'AES-GCM',false,['encrypt']),iv=crypto.getRandomValues(new Uint8Array(12));
 const aad=new TextEncoder().encode(JSON.stringify(r.kind==='duo'?['coser-team-once-1',T,S,r.memberId,r.requestId,r.ruleVersion,r.ref,expiry,keyId]:['2BL-solo-profile-v1',T,S,r.memberId,r.requestId,r.ruleVersion,keyId,expiry]));
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,new TextEncoder().encode(JSON.stringify(v)));
 return {keyId,expiry,iv:Buffer.from(iv).toString('hex'),cipher:Buffer.from(cipher).toString('base64')};
}
const duo={...row('duo',1),payload:{performance:'QA show',primary:1,nonRestricted:true,acceptDoor:true,externalPhotoUrl:'https://example.invalid/work'}};duo.envelope=await seal(duo,[person(1),person(2)]);
const solo={...row('solo',2),payload:{performance:'Solo'}};solo.envelope=await seal(solo,person(3));
const talent={...row('talent',3),payload:{character:'Role',title:'Talent'},availability:[D1],assignedDate:D1};
const debut={...row('debut',4),payload:{character:'Role'},availability:[D2],assignedDate:null};
const photographer={...row('photographer',5),payload:{availability:[D1,D2],experience:'Fixture',externalPhotoUrl:'https://example.invalid/portfolio'},assignedDate:null};
const legacy={...row('duo',6),payloadAvailable:false,payload:null,memberContact:null,availability:null,assignedDate:null,agreementVersion:null};
const rows=[duo,solo,talent,debut,photographer,legacy];
const owner={id:'QA_OWNER',tenant_id:T,email:'owner@example.invalid',role:'organizer_owner',scope_type:'all',is_active:true};
let role='organizer_owner',active=true,readCount=0,unexpected=0,revokeAfterRead=false,badDate=false,badPhoto=false,oldSql=false;
const env={COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,COSER_FULL_EXPORT_READY:'true',COSER_PROFILE_KEY_ID:keyId,COSER_PROFILE_KEY_HEX:Buffer.from(kb).toString('hex'),SUPABASE_URL:origin,SUPABASE_SERVICE_ROLE_KEY:'fixture-only',SUPABASE_KEY:'fixture-only',JWT_SECRET:'fixture-only',AUTH_SECRET:'fixture-only'};
async function fetch(raw,opts={}){
 const u=new URL(typeof raw==='string'?raw:raw.url),method=opts.method||'GET';
 if(u.origin!==origin||opts.headers?.Authorization!=='Bearer fixture-only'){unexpected++;throw Error('fixture network blocked');}
 const t=u.pathname.split('/').at(-1);
 if(t==='staff'&&method==='GET')return Response.json(active?[{...owner,role,normalized_role:role,scope_type:role==='organizer_owner'?'all':'session',limit_sessions:S}]:[]);
 if(t==='staff_session_permissions'&&method==='GET')return Response.json([]);
 if(t==='coser_full_export_snapshot'&&method==='POST'){
  assert.deepEqual(JSON.parse(opts.body),{p_t:T,p_s:S,p_kind:'all',p_actor:owner.id});readCount++;if(revokeAfterRead)active=false;
  const list=structuredClone(rows);if(badDate)list[0].assignedDate='2027-03-15';if(badPhoto)list[4].assignedDate=D1;if(oldSql)delete list[0].availability;
  return Response.json({tenant:T,sessionId:S,complete:true,total:list.length,rows:list});
 }
 unexpected++;throw Error('fixture request blocked');
}
function unzip(bytes){
 const v=Buffer.from(bytes),out={};let offset=0;
 while(v.readUInt32LE(offset)===0x04034b50){assert.equal(v.readUInt16LE(offset+8),0);const n=v.readUInt16LE(offset+26),extra=v.readUInt16LE(offset+28),size=v.readUInt32LE(offset+18),name=v.subarray(offset+30,offset+30+n).toString(),start=offset+30+n+extra;out[name]=v.subarray(start,start+size).toString();offset=start+size;}
 return out;
}
let step='INPUT';
try{
 const [,,path,expectedHash]=process.argv;assert.match(expectedHash||'',/^[a-f0-9]{64}$/);const src=readFileSync(path,'utf8');assert.equal(sha(src),expectedHash);
 step='IMPORT';const ctx=createContext({console:{log(){},error(){},warn(){},info(){}},crypto:webcrypto,fetch,Response,Request,Headers,URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,structuredClone,AbortController,AbortSignal});
 const m=new SourceTextModule(src+'\nexport {issueAdminToken as __fixtureToken};',{context:ctx,importModuleDynamically:()=>{throw Error('fixture import blocked');}});await m.link(()=>{throw Error('fixture import blocked');});await m.evaluate({timeout:5000});
 const worker=m.namespace.default,token=await m.namespace.__fixtureToken(owner,T,env);
 const call=(body={})=>worker.fetch(new Request('https://fixture.invalid/api?action=coserFullExport',{method:'POST',headers:{'content-type':'application/json',origin:'https://2b-love.com'},body:JSON.stringify({tenant:T,sessionId:S,email:owner.email,token,kind:'all',...body})}),env,{waitUntil(){}});
 step='OWNER_GATE';delete env.COSER_FULL_EXPORT_READY;assert.equal((await call()).status,503);env.COSER_FULL_EXPORT_READY='true';role='onsite_staff';assert.equal((await call()).status,403);role='organizer_owner';assert.equal((await call({sessionId:'other'})).status,403);assert.equal(readCount,0);
 step='FIVE_ROLE_DATES';const response=await call();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');const b=await response.json();assert.equal(b.total,6);assert.equal(b.complete,true);
 for(const original of rows){const e=b.entries.find(x=>x.receipt===original.receipt&&x.kind===original.kind);assert.ok(e);assert.deepEqual(e.availability,original.availability);assert.equal(e.assignedDate,original.assignedDate);assert.equal(e.contestFeeTwd,original.contestFeeTwd);}
 const pair=b.entries.find(x=>x.receipt===duo.receipt);assert.equal(pair.data.players.length,2);assert.equal(pair.data.players[0].name,'QA-Person-1');assert.equal(pair.data.players[1].name,'QA-Person-2');
 assert.equal(b.entries.find(x=>x.receipt===legacy.receipt).dataState,'legacy_partial');assert.ok(b.entries.find(x=>x.receipt===legacy.receipt).missing.some(x=>x.includes('可配合日期')));
 assert.ok(!JSON.stringify(b).includes('NO_PRIVATE_FIELD'));
 step='SEVEN_SHEETS';const z=unzip(buildCoserFullWorkbook(b));assert.equal(Object.keys(z).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).length,7);
 for(let i=2;i<=7;i++){const sheet=z['xl/worksheets/sheet'+i+'.xml'];assert.equal(sheet.split('可配合日期（報名意願）').length,2);assert.equal(sheet.split('主辦安排日期').length,2);}
 const dual=z['xl/worksheets/sheet4.xml'];assert.ok(dual.includes('選手1姓名')&&dual.includes('選手2姓名'));assert.ok(dual.includes('QA-Person-1')&&dual.includes('QA-Person-2'));assert.ok(dual.includes(D1+'、'+D2));assert.ok(dual.includes('<v>400</v>'));assert.ok(z['xl/worksheets/sheet7.xml'].includes('不適用（攝影師）'));
 step='MISMATCH_AND_REVOCATION';badDate=true;assert.equal((await call()).status,503);badDate=false;badPhoto=true;assert.equal((await call()).status,503);badPhoto=false;oldSql=true;assert.equal((await call()).status,503);oldSql=false;revokeAfterRead=true;assert.equal((await call()).status,403);assert.equal(unexpected,0);
 console.log('PASS exact full export: all five date preferences and explicit assignment, shared duo same row, legacy date blank/partial, seven worksheets, frozen 200/400, wrong role and revoked denied, stale SQL or inconsistent assignment fail closed');
}catch{console.error('EXPORT_DATE_SMOKE_REJECTED:'+step);process.exitCode=1;}
