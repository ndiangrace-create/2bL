import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const before=JSON.parse(readFileSync(process.argv[2],'utf8'));
const after=JSON.parse(readFileSync(process.argv[3],'utf8'));
function verifyShape(x){
 assert.equal(x.format,'2bl-shared-schema-evidence-v1');
 assert.equal(x.read_only,true);
 assert.deepEqual(x.roles,['anon','authenticated','service_role']);
 assert.equal(x.relations.length,31);
 assert.equal(new Set(x.relations.map(r=>r.schema+'.'+r.table)).size,31);
 for(const forbidden of ['owner@example.invalid','Fixture platform administrator','isolated-test-only','prosrc','pg_get_expr','service_role_key']){
   assert.ok(!JSON.stringify(x).includes(forbidden), 'Unexpected data or source field');
 }
 for(const r of x.relations){
  assert.deepEqual(Object.keys(r).sort(),['columns','exists','force_rls','grants','kind','rls','schema','table']);
  for(const c of r.columns)assert.deepEqual(Object.keys(c).sort(),['generated','has_default','identity','name','not_null','type']);
 }
 for(const f of x.functions)assert.deepEqual(Object.keys(f).sort(),['argument_names','argument_types','execute','name','return_type','returns_set','security_definer']);
}
verifyShape(before);verifyShape(after);
const find=(x,s,t)=>x.relations.find(r=>r.schema===s&&r.table===t);
for(const table of ['sessions','staff','platform_staff','social_posts','social_publish_attempts']){
 assert.equal(find(before,'public',table).exists,true);
}
assert.equal(find(before,'public','sessions').columns.find(c=>c.name==='dates_json').type,'text');
assert.equal(find(before,'friendly_alliance','contacts').columns.some(c=>c.name==='venue_photo_url'),true);
assert.equal(find(before,'friendly_alliance','market_event_inbox').exists,false);
assert.equal(find(after,'friendly_alliance','market_event_inbox').exists,true);
assert.equal(find(after,'friendly_alliance','market_event_inbox').rls,true);
assert.equal(find(after,'friendly_alliance','market_event_inbox').grants.anon.select,false);
assert.ok(after.functions.some(f=>f.name==='friendly_market_stage'&&f.execute.service_role&&!f.execute.anon&&!f.execute.authenticated));
assert.ok(!before.functions.some(f=>f.name==='friendly_market_stage'));
console.log('Schema-only evidence: pre/post upgrade shape, read-only transaction and grant checks passed (synthetic DB only).');
