import assert from 'node:assert/strict';import {sha256,discoverActiveAnchorOwners,inspectActiveBundle,patchActiveBundle} from './active-bundle-anchor.mjs';
const s=`function wireCoserStaging(){const recv=(x)=>dbRpc(env,'coser_wire_team_once_submit',x);return recv;}
function wireCoserStaging2(){const recv=(x)=>dbRpc(env,'coser_wire_team_once_submit',x);return recv;}
function makeCoserAdapter(){return {handle(){return deps.receiveTeamOnce('non-public-fixture-value');}};}
function hRegisterBundle(){return commitRegistrationAtomic(env,{},[]);}
const active={};export {active as default};`;
const beforeSha=sha256(s),d=discoverActiveAnchorOwners(s,{beforeSha,literals:['coser_wire_team_once_submit'],knownIdentifiers:['recv','handle','hRegisterBundle','makeCoserAdapter'],knownCalls:['dbRpc','receiveTeamOnce','commitRegistrationAtomic']});
assert.equal(d.literals[0].count,2);assert.deepEqual(d.literals[0].matches.map(x=>x.ownerChain.map(n=>n.names[0])),[['recv','wireCoserStaging'],['recv','wireCoserStaging2']]);
assert.equal(d.defaultExports[0].binding,'active');assert.ok(d.callSites.some(x=>x.callee==='commitRegistrationAtomic'));assert.ok(!JSON.stringify(d).includes('non-public-fixture-value'));
const base={id:'wire',owner:'recv',anchor:"dbRpc(env,'coser_wire_team_once_submit',x)"};
assert.equal(inspectActiveBundle(s,{beforeSha,anchors:[base]}).anchors[0].count,2);
const a={...base,ownerParents:['wireCoserStaging']},b={...base,id:'wire2',ownerParents:['wireCoserStaging2']};
assert.deepEqual(inspectActiveBundle(s,{beforeSha,anchors:[a,b]}).anchors.map(x=>x.count),[1,1]);
assert.throws(()=>patchActiveBundle(s,{beforeSha,replacements:[{...base,edit:{mode:'replace',text:'safe(x)'}}]}),/Anchor not unique/);
const changed=patchActiveBundle(s,{beforeSha,retainedAnchors:[b],replacements:[{...a,edit:{mode:'replace',text:'safe(x)'}}]});assert.equal(changed.report.replacementCount,1);assert.equal(changed.report.retained[0].count,1);
assert.throws(()=>patchActiveBundle(s,{beforeSha,retainedAnchors:[a,b],replacements:[{...a,edit:{mode:'replace',text:'safe(x)'}}]}),/Retained exact behavior anchor changed/);
console.log('PASS nested owner-chain discovery, duplicate recv disambiguation, default binding/call metadata only, unreviewed literal redacted, retained sibling exact');
