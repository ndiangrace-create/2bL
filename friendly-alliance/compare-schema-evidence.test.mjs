import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compareEvidence} from './compare-schema-evidence.mjs';
const before=JSON.parse(readFileSync(process.argv[2],'utf8')),after=JSON.parse(readFileSync(process.argv[3],'utf8'));
assert.equal(compareEvidence(before,before).status,'no-observed-catalog-drift');
const upgrade=compareEvidence(before,after);
assert.equal(upgrade.status,'review-required');
assert.ok(upgrade.differences.some(d=>d.target==='friendly_alliance.market_event_inbox'&&d.field==='exists'&&d.kind==='extra'));
const change=structuredClone(after),r=change.relations.find(r=>r.schema==='friendly_alliance'&&r.table==='market_event_inbox');
r.rls=false;r.grants.anon.select=true;
const f=change.functions.find(f=>f.name==='friendly_market_stage');f.execute.anon=true;
const drift=compareEvidence(after,change);
assert.ok(drift.differences.some(d=>d.field==='rls'));
assert.ok(drift.differences.some(d=>d.field==='grant:anon:select'));
assert.ok(drift.differences.some(d=>d.field==='execute:anon'));
const extra=structuredClone(after);extra.relations.find(r=>r.exists).columns.push({name:'PRIVATE_OBSERVED_COLUMN',type:'text',not_null:false,has_default:false,identity:'',generated:''});
assert.doesNotMatch(JSON.stringify(compareEvidence(after,extra)),/PRIVATE_OBSERVED_COLUMN/);
for(const mutate of [x=>x.read_only=false,x=>x.relations.pop(),x=>x.relations[1]=x.relations[0],x=>delete x.functions[0].execute.anon]){const bad=structuredClone(after);mutate(bad);assert.throws(()=>compareEvidence(after,bad),/Invalid or incomplete/);}
// Two identically malformed inputs must fail even when their relation count matches.
for(const mutate of [x=>x.relations[0].table='not_a_2bl_catalog_target',x=>x.relations[0].schema=[x.relations[0].schema],x=>x.functions[0].name='unknown_rpc',x=>x.server_version_num=Number(x.server_version_num)]){
  const bad=structuredClone(after);mutate(bad);
  assert.throws(()=>compareEvidence(bad,bad),/Invalid or incomplete/);
}
console.log('Offline schema comparison: unchanged, upgrade drift, RLS/grants/RPC drift, redaction and invalid input verified.');
