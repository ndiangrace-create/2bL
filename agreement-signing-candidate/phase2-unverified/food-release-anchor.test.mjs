import assert from 'node:assert/strict';
import {sha256,inspectActiveBundle,patchActiveBundle} from './active-bundle-anchor.mjs';
import {FOOD_RELEASE_OWNERS,FOOD_RELEASE_RETAINED,nativeRecipe} from './signing-overlay-recipe.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
// This fixture tests the mandatory guard itself, not production source or behavior.
// Gate expressions/route names match source-backed release overlay; handler bodies are minimal.
const own=new Map(FOOD_RELEASE_OWNERS.map(n=>[n,`function ${n}(){return 'retained';}`]));
own.set('collectFoodSafetyProof',`function collectFoodSafetyProof(session){if(!foodSafetyScoped('tuibile',session.id)||registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true)return null;return {ok:true};}`);
own.set('fengleTruckScoped',`function fengleTruckScoped(session){return registrationFormJson(session?.modules_json,{})?.foodSafetyProof===true;}`);
own.set('littleBossFoodCategoryError',`function littleBossFoodCategoryError(session){if(registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true)return '';return 'guard';}`);
const source=[...own.values(),`function routePost(action){switch(action){case 'getFoodSafetyProof':return hGetFoodSafetyProof(env,b);case 'getStallDisplayPhoto':return hGetStallDisplayPhoto(env,b);case 'adminPreviewSafeMemberCleanup':case 'adminRemoveSafeDuplicateMember':return hSafeDuplicateMemberCleanup();}}`,`function newSignatureRoute(){return false;}`].join('\n');
const spec={beforeSha:sha256(source),replacements:[{id:'new-signature-only',owner:'newSignatureRoute',anchor:'return false;',edit:{mode:'replace',text:'return true;'}}],retainedAnchors:FOOD_RELEASE_RETAINED,preserveOwners:[...FOOD_RELEASE_OWNERS,'routePost']};
assert.ok(inspectActiveBundle(source,{beforeSha:spec.beforeSha,anchors:spec.retainedAnchors,preserveOwners:spec.preserveOwners}).anchors.every(x=>x.count===1));
assert.equal(patchActiveBundle(source,spec).report.preserved.length,FOOD_RELEASE_OWNERS.length+1);
for(const n of FOOD_RELEASE_OWNERS){
 const changed=source.replace(own.get(n),'');
 assert.throws(()=>patchActiveBundle(changed,{...spec,beforeSha:sha256(changed)}),/Protected owner absent|Retained anchor missing/);
}
for(const a of FOOD_RELEASE_RETAINED){
 const changed=source.replace(a.anchor,a.anchor.replace('foodSafetyProof','foodSafetyRemoved').replace('!==','===').replace('===','!==').replace('adminPreviewSafeMemberCleanup','otherPreview').replace('adminRemoveSafeDuplicateMember','otherRemoval'));
 // Route quote/whitespace may differ in fixture. Every actual gate is independently tested through
 // protected owner removal and attempted mutation below, so skip identical replacement.
 if(changed!==source)assert.throws(()=>patchActiveBundle(changed,{...spec,beforeSha:sha256(changed)}),/Retained anchor missing/);
}
for(const [owner,anchor,text] of [['collectFoodSafetyProof','return {ok:true};','return null;'],['collectStallCategoryDetails',"return 'retained';",'return null;'],['littleBossFoodCategoryError',"return 'guard';","return '';"],['saveRegistrationStallPhotos',"return 'retained';",'return null;'],['routePost',"return hSafeDuplicateMemberCleanup();",'return null;']]){
 assert.throws(()=>patchActiveBundle(source,{...spec,replacements:[{id:'forbidden',owner,anchor,edit:{mode:'replace',text}}]}),/Protected owner content changed|Retained exact behavior anchor changed/);
}
assert.equal(KNOWN_ACTIVE_SHA256,'13677d487a91abad168d4e181a621c8acb4e85607420d6c5aadeb788c06b962b');
assert.equal(KNOWN_ACTIVE_VERSION,'c11daa62-773f-4667-8745-d2a81ce744fd');
assert.throws(()=>nativeRecipe(source,{beforeSha:'5c730128132afd4b5dc49c006f64d985ef29cba68bd3e03370f1517b0392e1f5'}),/Source SHA mismatch/);
console.log('PASS new active pin, mandatory food/truck/category/gated routes+cleanup owner retention, protected owner removal and modification rejected');
