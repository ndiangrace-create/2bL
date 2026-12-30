import assert from 'node:assert/strict';import {sha256,discoverCompositionPaths} from './active-bundle-anchor.mjs';
const src=`function unusedLegacy(){return makeCoserAdapter();}
function makeCoserAdapter(){return 'not-allowed-to-leak';}
function makeCoserAdapter2(){return nativeTeamOnceBindings2();}
function nativeTeamOnceBindings2(){return {sensitive:'private-value'};}
function wireCoserStaging2(){return makeCoserAdapter2();}
const previous={fetch(){return wireCoserStaging2();}};
function wrap(x){return x;}
const active=wrap(previous);export {active as default};`;
const beforeSha=sha256(src), opts={beforeSha,defaultBinding:'active',targets:['unusedLegacy','makeCoserAdapter','makeCoserAdapter2','nativeTeamOnceBindings2','wireCoserStaging2']};
const d=discoverCompositionPaths(src,opts);assert.equal(d.targets.find(x=>x.target==='makeCoserAdapter').staticReachable,false);
const actual=d.targets.find(x=>x.target==='nativeTeamOnceBindings2');assert.equal(actual.staticReachable,true);assert.deepEqual(actual.shortestReferencePath.map(x=>x.to),['previous','wireCoserStaging2','makeCoserAdapter2','nativeTeamOnceBindings2']);
assert.equal(d.method,'bounded-static-reference-candidates-not-runtime-proof');assert.ok(!JSON.stringify(d).includes('private-value'));assert.ok(!JSON.stringify(d).includes('not-allowed-to-leak'));
assert.throws(()=>discoverCompositionPaths(src,{...opts,defaultBinding:'previous'}),/default binding absent/);assert.throws(()=>discoverCompositionPaths(src,{...opts,beforeSha:'f'.repeat(64)}),/hash mismatch/);
console.log('PASS bounded composition graph follows actual default identifier, finds later adapter path, excludes unreachable legacy, no literal/code output, wrong source denied');
