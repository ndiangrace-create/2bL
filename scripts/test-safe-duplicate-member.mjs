import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const textcols=['email','member_id','tenant_id','member_email','staff_email','promoter_member_id','collection_owner_member_id','supplier_member_id'];
const sql=fs.readFileSync(new URL('../supabase/migrations/20261229154500_admin_safe_member_cleanup.sql',import.meta.url),'utf8');
await db.exec('create role anon;create role authenticated;create role service_role;');
const special={
members:'tenant_id text,email text,member_id text,phone text,name text,brand_name text,brand text,google_sub text,updated_at timestamp with time zone default now(),primary key(tenant_id,email)',
admin_retired_member_emails:'tenant_id text,email text,member_id text,primary key(tenant_id,email)'
};
for(const t of sql.match(/lock table (.*) in share row exclusive mode nowait/)[1].split(', ').map(x=>x.slice(7))){
 await db.exec('create table public.'+t+'('+ (special[t]||textcols.map(c=>c+' text').join(','))+');');
}
await db.exec('create table public.audit_logs(id text,tenant_id text,actor_email text,actor_role text,action text,target_table text,target_id text,before_json jsonb,after_json jsonb,meta_json jsonb,created_at timestamptz);');
await db.exec(sql);
for(const [role,expected] of [['anon',false],['authenticated',false],['service_role',true]]){
 const {rows}=await db.query("select has_function_privilege($1,'public.admin_safe_member_cleanup_v1(text,text,text,text,text,text,text)','EXECUTE') as perm",[role]);assert.equal(rows[0].perm,expected);
}
const d='drop@example.invalid',k='keep@example.invalid';
const reset=async()=>{
 await db.exec("truncate members,registrations,session_orders,member_credit_ledger,payments,admin_retired_member_emails,audit_logs;");
 await db.query("insert into members(tenant_id,email,member_id,phone,name,brand_name) values('tuibile',$1,'old-id','+886900000001','姓名','品牌'),('tuibile',$2,'keep-id','0900000001','姓名','品牌'),('other',$1,'cross-id','0900000001','姓名','品牌')",[d,k]);
 await db.query("insert into registrations(tenant_id,email,member_id) values('tuibile',$1,'keep-id'),('other',$2,'cross-id')",[k,d]);
};
const run=async(expected=null,confirmation=null,tenant='tuibile',target=d,keep=k)=>{
 const {rows}=await db.query("select admin_safe_member_cleanup_v1($1,$2,$3,$4,$5,$6,$7) as r",[tenant,target,keep,expected,confirmation,'actor@example.invalid','audit-1']);return rows[0].r;
};
const count=async(t,where='')=>(await db.query('select count(*)::int as n from '+t+' '+where)).rows[0].n;
await reset();
const p=await run();assert.equal(p.permitted,true);assert.deepEqual(p.keptRecords,['報名']);assert.equal(await count('members'),3);
assert.equal((await run(p.expected,k)).code,'invalid');
assert.equal((await run(p.expected,d,'other')).code,'invalid');
assert.equal((await run('stale',d)).code,'stale');
await db.query("insert into registrations(tenant_id,email,member_id) values('tuibile',$1,'old-id')",[k]);
assert.equal((await run(p.expected,d)).code,'blocked');assert.equal(await count('members'),3);
for (const [table,key,value,why] of [['session_orders','promoter_member_id','old-id','訂單'],['member_credit_ledger','member_email',d,'活動金'],['payments','email',d,'付款']]){
 await reset();const pre=await run();
 await db.query('insert into '+table+'(tenant_id,'+key+") values('tuibile',$1)",[value]);
 const m=await run(pre.expected,d);assert.equal(m.code,'blocked');assert(m.blocked.includes(why));assert.equal(await count('members'),3);
}
await reset();
await db.query("update members set name='Different' where tenant_id='tuibile' and email=$1",[d]);
assert((await run()).blocked.includes('手機、姓名或品牌不一致'));
await reset();const pre=await run();assert.equal((await run(pre.expected,d)).code,'ok');
assert.equal(await count('members'),2);assert.equal(await count('registrations'),2);
assert.equal(await count('admin_retired_member_emails'),1);assert.equal(await count('audit_logs'),1);
assert.equal((await run(pre.expected,d)).code,'stale');
console.log('ok: privileges, preview, protected dependencies, late writes, mistaken identity, exact confirmation, stale version, tenant isolation, one synthetic deletion, audit');
await db.close();
