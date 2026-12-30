// Isolated schema/ACL audit using read-only verified formal DDL; no real data and no raw DDL output.
import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
const db=new PGlite(),q=(sql,args=[])=>db.query(sql,args),read=f=>readFileSync(f,'utf8'),hash=s=>createHash('sha256').update(s).digest('hex');
await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
for(const f of ['market-fixture-shape.sql','five-kind-fixture.sql','active-coser-shape.sql'])await db.exec(read(f));
await db.exec(`alter table public.coser_entry add column door_a_verified boolean default false,add column door_b_verified boolean default false,add column solo_door_verified boolean default false;
 alter table public.coser_entry add constraint coser_duo_door_gate check(kind<>'duo' or checked_in_at is null or (door_a_verified and door_b_verified)),add constraint coser_solo_door_gate check(kind<>'solo' or checked_in_at is null or solo_door_verified);`);
const base=process.env.ACTUAL_STRUCTURE_DIR||'/workspace/shared/2bl-live-structure-20261230';
const formal=[
 ['commit_market_registration.sql','bf356854e82b8c7b194febbb6febb191'],['create_bundle_registrations_atomic.sql','b7c817d05797b8b20c9dff8735fe634b'],
 ['coser_receive.sql','e16c46bef3fc71fac1aa324edd8bd599'],['coser_team_once_submit_core.sql','61499536201d235b49ca57ff21f81ecd'],
 ['coser_wire_team_once_submit.sql','e98045617acae06c30f1a2f2ac8781fa'],['coser_priced_receive.sql','41031ddcc50a94a6d619590fedd5ba6a'],
 ['coser_wire_staff_roster.sql','59e03456f18aaa77c330d614deeef5a7'],['coser_wire_read_mine.sql','782e41ef72f5dced2a384e402bdc921e']
];
for(const [f,md5] of formal){const ddl=read(base+'/'+f);assert.equal(createHash('md5').update(ddl).digest('hex'),md5,'formal MD5 '+f);await db.exec(ddl);}
async function originalFunctions(){
 const rows=(await q(`select p.oid::regprocedure::text name,pg_get_functiondef(p.oid) body,
 has_function_privilege('anon',p.oid,'EXECUTE') an,has_function_privilege('authenticated',p.oid,'EXECUTE') au,
 has_function_privilege('service_role',p.oid,'EXECUTE') sr
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname not like 'bl_agreement_candidate_%' order by name`)).rows;
 return rows.map(({body,...r})=>({...r,sha:hash(body)}));
}
const originalTables=(await q("select tablename from pg_tables where schemaname='public' order by tablename")).rows.map(x=>x.tablename);
async function originalSchema(){
 const cols=(await q(`select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public' and table_name=any($1) order by table_name,ordinal_position`,[originalTables])).rows;
 const cons=(await q(`select c.relname,con.conname,pg_get_constraintdef(con.oid) def from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1) order by c.relname,con.conname`,[originalTables])).rows;
 const access=(await q(`select c.relname,c.relrowsecurity,has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') an,has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') au,has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE') sr from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1) order by c.relname`,[originalTables])).rows;
 return hash(JSON.stringify({cols,cons,access}));
}
const beforeFunctions=await originalFunctions(),beforeSchema=await originalSchema();
const triggerNames=async()=>(await q(`select c.relname table_name,t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal order by c.relname,t.tgname`)).rows;
const beforeTriggers=await triggerNames();
for(const f of ['private-proof.sql','adapter.sql','native-link.sql','coser-receive.sql','invite.sql','invite-outbox.sql','mine.sql','roster.sql','active-native-compat.sql','active-coser-compat.sql','active-coser-mail.sql','coser-date-ops.sql','active-only-grants.sql'])await db.exec(read(f));
assert.deepEqual(await originalFunctions(),beforeFunctions,'existing function defs and ACL changed');
assert.equal(await originalSchema(),beforeSchema,'existing public schema/constraint/ACL changed');
const after=await triggerNames(),added=after.filter(x=>!beforeTriggers.some(y=>y.table_name===x.table_name&&y.tgname===x.tgname));
assert.deepEqual(added,[{table_name:'coser_receipt',tgname:'bl_agreement_mark_current_coser_insert'},{table_name:'registrations',tgname:'bl_agreement_attach_scope'}]);
const privateTables=(await q(`select c.relname,c.relrowsecurity,
 has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') an,
 has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') au,
 has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE') sr
 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bl_agreement_private' and c.relkind='r' order by c.relname`)).rows;
assert.ok(privateTables.length>=12);assert.ok(privateTables.every(x=>x.relrowsecurity&&!x.an&&!x.au&&!x.sr),'private table access widened');
const newFns=(await q(`select p.proname name,p.prosecdef definer,p.proconfig config,
 has_function_privilege('anon',p.oid,'EXECUTE') an,has_function_privilege('authenticated',p.oid,'EXECUTE') au,
 has_function_privilege('service_role',p.oid,'EXECUTE') sr
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bl_agreement_candidate_%' order by name`)).rows;
assert.ok(newFns.length>=20);assert.ok(newFns.every(x=>x.definer&&!x.an&&!x.au&&x.config?.some(v=>v==='search_path=""')),'candidate RPC unsafe grant/search path');
const detached=['bl_agreement_candidate_stage_native','bl_agreement_candidate_issue_invite','bl_agreement_candidate_coser_receive','bl_agreement_candidate_coser_receive_with_mail','bl_agreement_candidate_coser_receive_active','bl_agreement_candidate_coser_priced_receive_active'];
assert.ok(detached.every(n=>newFns.find(x=>x.name===n)?.sr===false),'detached old path still callable');
for(const n of ['bl_agreement_candidate_commit_market','bl_agreement_candidate_commit_bundle','bl_agreement_candidate_coser_receive_active_with_mail','bl_agreement_candidate_coser_priced_receive_active_with_mail','bl_agreement_candidate_coser_date_assign','bl_agreement_candidate_coser_day_arrival','bl_agreement_candidate_roster_states','bl_agreement_candidate_mine'])assert.ok(newFns.find(x=>x.name===n)?.sr,'expected service-only RPC absent');
const privateFns=(await q(`select p.proname name,has_function_privilege('anon',p.oid,'EXECUTE') an,has_function_privilege('authenticated',p.oid,'EXECUTE') au,has_function_privilege('service_role',p.oid,'EXECUTE') sr from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bl_agreement_private'`)).rows;
assert.ok(privateFns.length>=6);assert.ok(privateFns.every(x=>!x.an&&!x.au&&!x.sr),'private helper callable');
// No raw DDL or records emitted, only aggregate evidence and existing schema hash.
console.log(JSON.stringify({exactFormalDefinitions:formal.length,originalFunctionsUnchanged:beforeFunctions.length,originalTableCount:originalTables.length,originalSchemaHash:beforeSchema,newPrivateRlsTables:privateTables.length,newPublicServiceRpcCount:newFns.filter(x=>x.sr).length,detachedPathsRevoked:detached.length,privateHelpers:privateFns.length,additiveTriggers:added.map(x=>x.tgname)}));
await db.close();console.log('PASS additive schema/access audit: original exact functions/ACL/columns/constraints unchanged, private RLS and service-only RPCs, detached stage/legacy paths revoked, only two new INSERT triggers');
