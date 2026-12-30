import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const req=createRequire(import.meta.url);
const {PGlite}=req(process.env.PGLITE_PATH||'@electric-sql/pglite');
const sql=fs.readFileSync(new URL('./create-template-v2.sql',import.meta.url),'utf8');
const schema=(check='')=>`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE TABLE public.tenant_agreement_templates(id text PRIMARY KEY,tenant_id text NOT NULL,slot_no integer ${check},label text,title text,version text,content text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.session_agreement_snapshot(id text PRIMARY KEY,tenant_id text,version text,content text);
INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,label,title,version,content) VALUES('a1','demo',1,'one','title1','V1','original1'),('a2','demo',2,'sample cosplay','title2','V2','original2'),('a3','demo',3,'three','title3','V3','original3'),('other1','other',1,'other','other','V1','other-tenant');
INSERT INTO public.session_agreement_snapshot VALUES('sessionBefore','demo','V2','original2');
GRANT SELECT,INSERT ON public.tenant_agreement_templates TO service_role;`;
const db=new PGlite();
async function q(db,s,p=[]){return (await db.query(s,p)).rows}
try{
 await db.exec(schema());
 const original=await q(db,"SELECT * FROM public.tenant_agreement_templates ORDER BY id");
 const history=await q(db,"SELECT * FROM public.session_agreement_snapshot");
 await db.exec(sql);
 for(let i=4;i<=24;i++){
  const [r]=await q(db,"SELECT public.create_agreement_template_v2($1,$2,$3,$4,$5,$6) result",['demo','NEW'+i,'label'+i,'title'+i,'V'+i,'body'+i]);
  assert.deepEqual(r.result,{ok:true,slot_no:i});
 }
 assert.deepEqual(await q(db,"SELECT * FROM public.tenant_agreement_templates WHERE id IN ('a1','a2','a3','other1') ORDER BY id"),original);
 assert.deepEqual(await q(db,"SELECT * FROM public.session_agreement_snapshot"),history);
 assert.equal((await q(db,"SELECT count(*)::int n FROM public.tenant_agreement_templates WHERE tenant_id='demo'"))[0].n,24);
 const [same]=await q(db,"SELECT public.create_agreement_template_v2($1,$2,$3,$4,$5,$6) result",['demo','DIFFERENT-ID','label4','title4','V4','body4']);
 assert.deepEqual(same.result,{ok:true,slot_no:4});
 await assert.rejects(q(db,"SELECT public.create_agreement_template_v2($1,$2,$3,$4,$5,$6)",['demo','DUP','label','title','V2','overwrite']));
 await assert.rejects(q(db,"INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,version) VALUES('dup-slot','demo',4,'UNIQ')"));
 await assert.rejects(q(db,"INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,version) VALUES('dup-ver','demo',99,' V4 ')"));
 const [other]=await q(db,"SELECT public.create_agreement_template_v2($1,$2,$3,$4,$5,$6) result",['other','OTHERNEW','a','b','V4','c']);
 assert.equal(other.result.slot_no,4);
 const perms=await q(db,"SELECT has_function_privilege('anon','public.create_agreement_template_v2(text,text,text,text,text,text)','EXECUTE') anon, has_function_privilege('authenticated','public.create_agreement_template_v2(text,text,text,text,text,text)','EXECUTE') authenticated, has_function_privilege('service_role','public.create_agreement_template_v2(text,text,text,text,text,text)','EXECUTE') service");
 assert.deepEqual(perms,[{anon:false,authenticated:false,service:true}]);
 await db.exec(sql);
 assert.deepEqual(await q(db,"SELECT * FROM public.tenant_agreement_templates WHERE id IN ('a1','a2','a3','other1') ORDER BY id"),original);
 console.log('PASS PostgreSQL: slots 1–3 byte-identical fields, slots4–24 unique, retry idempotent, duplicate version/slot rejected, tenant isolation, no historic snapshot change, grants restricted, SQL repeat safe');
}finally{await db.close()}
for(const type of ['slot-check','duplicate-version','duplicate-slot']){
 const d=new PGlite();try{
 await d.exec(schema(type==='slot-check'?'CHECK(slot_no BETWEEN 1 AND 3)':''));
 if(type==='duplicate-version')await d.exec("INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,version) VALUES('dup','demo',8,'V2')");
 if(type==='duplicate-slot')await d.exec("INSERT INTO public.tenant_agreement_templates(id,tenant_id,slot_no,version) VALUES('dup','demo',2,'V8')");
 const before=await q(d,'SELECT * FROM public.tenant_agreement_templates ORDER BY id');
 await assert.rejects(d.exec(sql));
 await d.exec('ROLLBACK;');
 assert.deepEqual(await q(d,'SELECT * FROM public.tenant_agreement_templates ORDER BY id'),before);
 console.log('PASS migration refuses '+type+' without modifying original records');
 }finally{await d.close()}
}

