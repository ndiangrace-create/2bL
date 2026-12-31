// Isolated draft only. Four public GETs, no authenticated sessions, no customer data, no actual writes.
// Run with reviewed create-template-v2.sql in synthetic PGlite; output only non-secret evidence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const sha=s=>createHash('sha256').update(s).digest('hex');
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const T='tuibile',V='261212',TITLE='兔彼樂共創活動｜市集攤商參與合約暨管理規範';
const CORE_SHA='59348cbef2c9636284567f63b9c59e3de548f77c7f86dcea4ec531679c5f04f0';
const SIDS=['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d'];
const VERSION='261231-FENGLE-FOOD-1',LABEL='豐樂好日子｜餐飲及餐車安全補充規範';
const NEW_TITLE=TITLE+'（豐樂好日子餐飲及餐車安全補充規範）';
const api='https://2bl-v7.ndiangrace.workers.dev',origin='https://2b-love.com';
const [,,migrationPath,outputPath]=process.argv;
let step='INPUT',db;
try{
 assert.ok(migrationPath);const migration=fs.readFileSync(migrationPath,'utf8');assert.equal(blob(migration),'920bb99e0eb03f7f83735597a008566b85311d5c');
 step='PUBLIC_GETS';let core=null;const names=new Set();
 for(const sid of SIDS){
  const u=new URL(api);u.searchParams.set('action','getSessionAgreement');u.searchParams.set('tenant',T);u.searchParams.set('id',sid);
  const r=await fetch(u,{method:'GET',headers:{origin},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
  assert.equal(r.status,200);const a=await r.json();
  assert.equal(a.sessionId,sid);assert.equal(a.version,V);assert.equal(a.title,TITLE);assert.equal(a.agreementRequired,true);assert.equal(typeof a.content,'string');assert.equal(sha(a.content),CORE_SHA);
  assert.ok(typeof a.sessionName==='string'&&a.sessionName.length);assert.ok(!names.has(a.sessionName));names.add(a.sessionName);
  if(core===null)core=a.content;else assert.equal(core,a.content);
 }
 console.log('PASS four public exact session IDs, distinct names, same original 261212 core SHA');
 step='DRAFT';const supplement=fs.readFileSync(new URL('./supplement.txt',import.meta.url),'utf8');
 assert.match(supplement,/主辦單位及場地方雙方審查明確同意/);assert.match(supplement,/申報或報名錄取不代表設備已獲核准/);assert.match(supplement,/禁止明火、暗火、瓦斯/);assert.match(supplement,/防污、防漏地墊/);assert.match(supplement,/滅火器/);assert.match(supplement,/不得設攤/);assert.match(supplement,/不適用 Coser 競賽報名或其他活動/);
 const content=core+'\n\n'+supplement;assert.equal(content.slice(0,core.length),core);assert.equal(sha(content.slice(0,core.length)),CORE_SHA);
 const draft={action:'createAgreementTemplate',tenant:T,label:LABEL,title:NEW_TITLE,version:VERSION,content};
 // No API POST. This output exists only if caller supplied a new local draft path.
 if(outputPath)fs.writeFileSync(outputPath,JSON.stringify(draft,null,2)+'\n',{flag:'wx',mode:0o600});
 step='FIXTURE_SQL';db=new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE TABLE public.tenant_agreement_templates(id text PRIMARY KEY,tenant_id text NOT NULL,title text NOT NULL,content text NOT NULL,version text NOT NULL,updated_at timestamptz,created_at timestamptz,slot_no int,label text);
 CREATE UNIQUE INDEX template_old_slot ON public.tenant_agreement_templates(tenant_id,slot_no);
 CREATE TABLE public.sessions(id text PRIMARY KEY,tenant_id text NOT NULL,name text NOT NULL,agreement_required boolean,agreement_title text,agreement_version text,agreement_content text,agreement_updated_at timestamptz,fee int,deposit int);
 CREATE TABLE public.immutable_consent_fixture(receipt text PRIMARY KEY,session_id text,agreement_title text,agreement_version text,agreement_content text,proof text);
 GRANT SELECT,INSERT ON public.tenant_agreement_templates TO service_role;`);
 const q=(s,p=[])=>db.query(s,p),oldRows=[];
 await q('INSERT INTO public.tenant_agreement_templates VALUES($1,$2,$3,$4,$5,now(),now(),1,$6)',['OLD1',T,TITLE,core,V,'原共用合約']);
 for(let n=2;n<=3;n++)await q('INSERT INTO public.tenant_agreement_templates VALUES($1,$2,$3,$4,$5,now(),now(),$6,$7)',['OLD'+n,T,'原其他合約'+n,'原文'+n,'OTHER'+n,n,'原範本'+n]);
 const other=['SES_OTHER_MARKET','SES_46f5567c897d42a181d6','SES_FOREIGN'];
 for(let i=0;i<[...SIDS,...other].length;i++){
  const id=[...SIDS,...other][i],tenant=id==='SES_FOREIGN'?'other':T;
  const title=id==='SES_46f5567c897d42a181d6'?'幻日祭活動規範合約':TITLE,ver=id==='SES_46f5567c897d42a181d6'?'261230-2':V;
  const body=id==='SES_46f5567c897d42a181d6'?'原 Coser 合約':i%2===0?'':core;
  await q('INSERT INTO public.sessions VALUES($1,$2,$3,true,$4,$5,$6,now(),750,500)',[id,tenant,'fixture '+i,title,ver,body]);
  await q('INSERT INTO public.immutable_consent_fixture VALUES($1,$2,$3,$4,$5,$6)',['PROOF'+i,id,title,ver,id==='SES_46f5567c897d42a181d6'?'原 Coser 合約':core,'immutable fixture proof']);
 }
 const originals=(await q('SELECT * FROM public.tenant_agreement_templates ORDER BY slot_no')).rows;
 const before=(await q('SELECT * FROM public.sessions ORDER BY id')).rows;
 const history=(await q('SELECT * FROM public.immutable_consent_fixture ORDER BY receipt')).rows;
 await db.exec(migration);
 step='CREATE_VERSION';const create=(text=content)=>q('SELECT public.create_agreement_template_v2($1,$2,$3,$4,$5,$6) result',[T,'AGT_QA_FENGLE',LABEL,NEW_TITLE,VERSION,text]);
 await db.exec('SET ROLE anon');await assert.rejects(create(),/permission denied/i);await db.exec('RESET ROLE; SET ROLE authenticated');await assert.rejects(create(),/permission denied/i);await db.exec('RESET ROLE; SET ROLE service_role');
 const added=(await create()).rows[0].result;assert.equal(added.ok,true);assert.ok(added.slot_no>3);
 assert.equal((await create()).rows[0].result.slot_no,added.slot_no);
 await assert.rejects(create(content+'\nchanged'),/version already exists/i);await db.exec('RESET ROLE');
 const templates=(await q('SELECT * FROM public.tenant_agreement_templates ORDER BY slot_no')).rows;assert.deepEqual(templates.slice(0,3),originals);assert.equal(templates[3].content,content);
 step='FOUR_ASSIGNMENTS';
 // Model the existing exact slot+version selection snapshot, with strict four-ID old-state CAS for this draft.
 // This SQL is only executed in the local synthetic PGlite, never a production migration.
 const assigned=(await q(`UPDATE public.sessions s SET agreement_title=t.title,agreement_version=t.version,agreement_content=t.content,agreement_updated_at=clock_timestamp()
 FROM public.tenant_agreement_templates t WHERE s.tenant_id=$1 AND s.id=ANY($2::text[]) AND s.agreement_version=$3 AND s.agreement_title=$4
 AND (coalesce(s.agreement_content,'')='' OR s.agreement_content=$5) AND t.tenant_id=s.tenant_id AND t.slot_no=$6 AND t.version=$7 RETURNING s.id`,
 [T,SIDS,V,TITLE,core,added.slot_no,VERSION])).rows;
 assert.deepEqual(assigned.map(x=>x.id).sort(),[...SIDS].sort());
 const after=(await q('SELECT * FROM public.sessions ORDER BY id')).rows;
 for(const b of before){const a=after.find(x=>x.id===b.id);if(SIDS.includes(b.id)){assert.equal(a.agreement_version,VERSION);assert.equal(a.agreement_title,NEW_TITLE);assert.equal(a.agreement_content,content);assert.equal(a.fee,b.fee);assert.equal(a.deposit,b.deposit);assert.equal(a.agreement_required,b.agreement_required);}else assert.deepEqual(a,b);}
 assert.deepEqual((await q('SELECT * FROM public.immutable_consent_fixture ORDER BY receipt')).rows,history);
 assert.deepEqual((await q('SELECT * FROM public.tenant_agreement_templates WHERE slot_no<=3 ORDER BY slot_no')).rows,originals);
 console.log('PASS isolated dynamic create new >3, same-version replay, changed content denied, exact four scoped selection, original 1–3 and consent/proof history and other sessions/fees unchanged');
 console.log(JSON.stringify({oldVersion:V,oldCoreSha256:CORE_SHA,oldCoreChars:core.length,newVersion:VERSION,newTitle:NEW_TITLE,newContentSha256:sha(content),newContentChars:content.length,verifiedSessionIds:SIDS,approvalClaimed:false,scope:'fixture only'}));
}catch{console.error('FENGLE_SUPPLEMENT_DRAFT_REJECTED:'+step);process.exitCode=1;}finally{if(db)await db.close();}
