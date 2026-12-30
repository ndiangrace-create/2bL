const {PGlite}=await import('@electric-sql/pglite');
import assert from 'node:assert/strict';import fs from 'node:fs';
import {rows,readKey,readContact,now} from '../coser_full_export_secure_candidate/test.mjs';
import {wrapCoserFullExport} from '../coser_full_export_secure_candidate/full-export.mjs';
import {bindCoserFullExport} from '../coser_full_export_secure_candidate/native-binding.mjs';
import {buildCoserFullWorkbook} from '../coser_signing_combined_candidate/coser-export.mjs';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role;
create table coser_native_settings(tenant_id text,session_id text,approved boolean,private_until timestamptz,primary key(tenant_id,session_id));
create table members(tenant_id text,member_id text,name text,display_name text,phone text,email text,unique(tenant_id,member_id));
create table coser_receipt(tenant_id text,session_id text,id uuid,member_id text,request_id uuid,created_at timestamptz,primary key(tenant_id,session_id,id));
create table coser_entry(tenant_id text,session_id text,receipt_id uuid,member_id text,kind text,rule_version text,protected_ref uuid,status text,safe_summary text,stage_order int,checked_in_at timestamptz,contest_fee_revision text,contest_fee_twd int,primary key(tenant_id,session_id,receipt_id,kind));
create table coser_wire_team_once(tenant_id text,session_id text,member_id text,request_id uuid,receipt_id uuid,ref uuid primary key,rule_version text,discard_at timestamptz,performance jsonb,private_profile jsonb);
create table coser_wire_staged_show(t text,s text,m text,request_id uuid,kind text,ref uuid primary key,expires timestamptz,payload jsonb,solo_private_profile jsonb);
`);
await db.exec(fs.readFileSync(new URL('../coser_full_export_secure_candidate/full-export.sql',import.meta.url),'utf8'));
const T='tuibile', S='SES_46f5567c897d42a181d6'; const id=x=>'00000000-0000-4000-8000-'+String(x).padStart(12,'0');
await db.query('insert into coser_native_settings values($1,$2,true,$3)',[T,S,'2099-01-01']);
for(const row of [...rows,{...rows[3],tenant:'foreign',receipt:id(900),requestId:id(901),ref:id(902),memberId:'foreign-only'}]){const t=row.tenant,kind=row.kind,m=row.memberId,r=row.receipt,req=row.requestId,ref=row.ref,deadline=row.payloadAvailable?'2099-01-01':'2000-01-01';await db.query('insert into members values($1,$2,$3,$4,$5,$6)',[t,m,'QA會員','QA暱稱','0900000000','qa@example.invalid']);await db.query('insert into coser_receipt values($1,$2,$3,$4,$5,now())',[t,S,r,m,req]);await db.query('insert into coser_entry values($1,$2,$3,$4,$5,$6,$7,$8,$9,null,null,$10,$11)',[t,S,r,m,kind,row.ruleVersion,ref,row.payloadAvailable?row.status:'cancelled',row.summary,'qa-fee',row.contestFeeTwd]);if(kind==='duo')await db.query('insert into coser_wire_team_once values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[t,S,m,req,r,ref,row.ruleVersion,deadline,JSON.stringify(row.payload),JSON.stringify(row.envelope)]);else await db.query('insert into coser_wire_staged_show values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[t,S,m,req,kind,ref,deadline,JSON.stringify(row.payload),kind==='solo'?JSON.stringify(row.envelope):null]);}

import http from 'node:http';
await db.exec('set role service_role');
const nativeEnv={COSER_FULL_EXPORT_READY:'true',COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:S,SUPABASE_URL:'https://douhmxipedgpfbvfynbq.supabase.co',COSER_PROFILE_KEY_ID:'test-key',COSER_PROFILE_KEY_HEX:Buffer.from(await readKey('test-key')).toString('hex')};
const counts={auth:0,rpc:0};
const native=bindCoserFullExport({fetch:()=>new Response('not found',{status:404})},{
 dbRpc:async(_env,name,p)=>{assert.equal(name,'coser_full_export_snapshot');counts.rpc++;return (await db.query('select coser_full_export_snapshot($1,$2,$3,$4) as result',[p.p_t,p.p_s,p.p_kind,p.p_actor])).rows[0].result},
 loadFreshAdminAuthorization:async(_env,email,token,tenant)=>{
  counts.auth++; if(tenant!==T||email!=='qa@example.invalid')return null;
  const roles={'qa.root.synthetic':'platform_super_admin','qa.owner.synthetic':'organizer_owner','qa.coordinator.synthetic':'session_coordinator'};
  const role=roles[token];if(!role)return null;return {tenantId:T,role,staffId:'qa-'+role,capabilities:{canManageRegistrations:true},allowedSessionIds:[S]};
 },
 _authAllowsSession:(a,s)=>a.allowedSessionIds.includes(s),clock:()=>now
});
const server=http.createServer(async(req,res)=>{
 try{
  if(req.url==='/__metrics'){res.setHeader('content-type','application/json');res.end(JSON.stringify(counts));return}
  const chunks=[];for await(const c of req)chunks.push(c);
  const body=Buffer.concat(chunks);
  const headers=new Headers();for(const k of ['origin','content-type'])if(req.headers[k])headers.set(k,req.headers[k]);
  const response=await native.fetch(new Request('https://2b-love.com'+req.url,{method:req.method,headers,...(req.method==='POST'?{body}:{})}),nativeEnv);
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){console.error(e);res.writeHead(500);res.end('isolated test failure')}
});
server.listen(0,'127.0.0.1',()=>{console.log('READY '+server.address().port);fs.writeFileSync(new URL('./port.txt',import.meta.url),String(server.address().port))});
process.on('SIGTERM',()=>server.close(async()=>{await db.close();process.exit(0)}));
