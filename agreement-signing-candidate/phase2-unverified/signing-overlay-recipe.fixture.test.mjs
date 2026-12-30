import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';
import {sha256,inspectActiveBundle,patchActiveBundle} from './active-bundle-anchor.mjs';
import {nativeRecipe,inspectNativeRecipe,composeNativeFixturePreview,coserRecipe,fullActiveRecipe} from './signing-overlay-recipe.mjs';
const previous=process.env.PREVIOUS_MARKET_CANDIDATE||'/workspace/scratch/c655dfcfc8cf/food_safety_pr152_pglite/worker.testable.mjs';
const source=readFileSync(previous,'utf8'),beforeSha=sha256(source);
assert.equal(beforeSha,'ac85b3fdf8bf18e0a7843046395501d223ba25404a421bcb6213d167c7c7471b');
const spec=nativeRecipe(source,{beforeSha,fixturePreview:true});
const report=inspectNativeRecipe(source,{beforeSha,fixturePreview:true});
assert.ok(report.anchors.every(a=>a.count===1),JSON.stringify(report.anchors.map(a=>[a.id,a.count])));
const result=composeNativeFixturePreview(source,{beforeSha,fixturePreview:true});
assert.equal(result.report.replacementCount,12);
assert.throws(()=>composeNativeFixturePreview(source,{beforeSha}),/fixture preview/);
assert.throws(()=>nativeRecipe(source,{beforeSha}),/Active source pin/);
const full=fullActiveRecipe(source,{beforeSha,fixturePreview:true});
assert.throws(()=>patchActiveBundle(source,full),/Anchor not unique|Retained anchor missing/); // local candidate does not contain Coser, no partial live composition
writeFileSync('reviewed-build.mjs',"export const BL_REVIEWED_BUILD={fixturePreview:true,policy:{allowedOrigin:o=>o==='https://fixture.invalid'}};\n",{flag:'wx'});
writeFileSync('previous-market.signature-preview.mjs',result.candidateSource,{flag:'wx'});
let network=0;globalThis.fetch=async()=>{network++;throw Error('Network disabled for source composition smoke')};
const old=(await import(previous)).default;
const candidate=(await import(new URL('./previous-market.signature-preview.mjs',import.meta.url))).default;
const oldReq=new Request('https://fixture.invalid/?action=confirmPayment',{method:'OPTIONS'});
const original=await old.fetch(oldReq,{},{}),patched=await candidate.fetch(oldReq,{},{});assert.equal(patched.status,original.status);assert.deepEqual([...patched.headers],[...original.headers]);
const closed=await candidate.fetch(new Request('https://fixture.invalid/?action=agreementSigningRead',{method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},body:JSON.stringify({action:'agreementSigningRead',tenant:'fixture',registrationId:'REG_fixture',memberToken:'synthetic'})}),{},{});assert.equal(closed.status,503);assert.equal(network,0);
const files=process.env.PREVIOUS_COSER_DIR||'/workspace/shared/huanri-contest-pricing-20261219';
const coser=coserRecipe();
for(const [name,ids] of [['worker-adapter.solo.candidate.mjs',['coser-compiled-after-protected-stage','coser-original-priced-branch','coser-old-protected-branch','coser-generic-receive']],['native-bindings.contest-finance.candidate.mjs',['coser-verified-native-dependency']],['pricing-rpc-binding.mjs',['coser-paid-price-rpc']]]){
 const text=readFileSync(files+'/'+name,'utf8'),rs=coser.replacements.filter(a=>ids.includes(a.id)),ret=coser.retainedAnchors.filter(a=>ids.includes(a.id)),anchors=[...rs,...ret];
 const inspection=inspectActiveBundle(text,{beforeSha:sha256(text),anchors});assert.ok(inspection.anchors.every(a=>a.count===1),JSON.stringify(inspection.anchors.map(a=>[a.id,a.count])));
 if(rs.length)assert.equal(patchActiveBundle(text,{beforeSha:sha256(text),replacements:rs,retainedAnchors:ret}).report.replacementCount,rs.length);
}
// Wire owner anchor is in earlier protected candidate team-once-bindings; same exact RPC literal,
// actual full active owner still needs source verification.
console.log(JSON.stringify({previousMarketSha:beforeSha,candidateSha:result.report.afterSha,nativeReplacements:result.report.replacementCount,protectedOwners:result.report.preserved.map(x=>x.owner),activeFullComposition:'not-run-active-bytes-unavailable',networkCalls:network}));
console.log('PASS real previous market candidate composition + Worker feature-off smoke, unique Coser prior source anchors, full active cannot be guessed');
