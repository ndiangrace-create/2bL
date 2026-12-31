import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();const q=(s,p=[])=>db.query(s,p);
await db.exec("create role anon;create role authenticated;create role service_role;create schema bl_agreement_private;create table public.sessions(tenant_id text,id text,agreement_required boolean,agreement_title text,agreement_content text,agreement_version text);create table public.tenant_agreement_templates(tenant_id text,slot_no int,title text,content text,version text,created_at timestamptz default now());create table bl_agreement_private.signing_scopes(id text primary key,role text,tenant text,session_id text,document jsonb)");
await db.exec(readFileSync(new URL('./production-native-agreement-gate.sql',import.meta.url),'utf8'));
const A='合成市集合約',B='合成大賽合約',C='合成補充合約',a='合成市集條款',b='合成大賽條款',c='合成獨立補充條款',t='fixture';
await q('insert into tenant_agreement_templates(tenant_id,slot_no,title,content,version) values ($1,1,$2,$3,$4),($1,2,$5,$6,$7),($1,4,$8,$9,$10),($11,1,$5,$6,$7)',[t,A,a,'v1',B,b,'v2',C,c,'v4','foreign']);
for(const [id,title,version,body] of [['market',A,'v1',''],['coser',B,'v2',''],['supp',C,'v4',''],['legacy',null,null,''],['bad',A,'v2',''],['missing','無此合約','v3',''],['inline',B,'inline','獨立直接內容']])await q('insert into sessions values($1,$2,true,$3,$4,$5)',[t,id,title,body,version]);
let seq=0;const insert=(id,title,content,version,role='registrant',tenant=t)=>q('insert into bl_agreement_private.signing_scopes values($1,$2,$3,$4,$5::jsonb)',[String(++seq),role,tenant,id,JSON.stringify({title,content,version})]);
const denied=async(...a)=>{await assert.rejects(()=>insert(...a),e=>e.code==='23514')};
await insert('market',A,a,'v1');await insert('coser',B,b,'v2');await insert('supp',C,c,'v4');await insert('legacy',A,a,'v1');await insert('inline',B,'獨立直接內容','inline');await denied('market',B,b,'v2');await denied('coser',A,a,'v1');await denied('bad',A,a,'v1');await denied('missing',A,a,'v1');await denied('market',A,a,'v1','registrant','foreign');
await q('insert into tenant_agreement_templates(tenant_id,slot_no,title,content,version) values($1,3,$2,$3,$4)',[t,B,'第二個錯誤內容','v2']);await denied('coser',B,b,'v2');
await insert('coser',B,b,'v2','duo-1'); // independently canonical Coser team route unaffected.
const n=(await q('select count(*)::int n from bl_agreement_private.signing_scopes')).rows[0].n;assert.equal(n,6);await db.close();console.log('PASS selected-title/version slot1/2/4, legacy, mismatch, collision, tenant and Coser route preservation');