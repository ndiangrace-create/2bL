import assert from 'node:assert/strict';import {sha256,discoverScopedCallShapes,patchActiveBundle} from './active-bundle-anchor.mjs';import {nativeRecipe} from './signing-overlay-recipe.mjs';
const source=`const dbRpc=()=>{};let calls=[];
function registrationAtomicEntry(...args){return {row:{id:'synthetic'}};}
function commitRegistrationAtomic(...args){calls.push(['commit',args]);return {ok:true};}
function saveRegistrationStallPhotos(...args){calls.push(['photo',args]);}
function cleanupRejectedRegistrationPhotos(...args){calls.push(['cleanup',args]);}
function finalizeRegistrationSafely(...args){calls.push(['finalize',args]);}
function jsonOk(x){return x;}
async function __blDescriptors(_e,p,_db,r){if(!r.ok)throw Error();return [{registrationId:p[0].id}];}
async function hRegister(env,b){const prep2={id:'TEST'},TENANT2='test',entry2=await registrationAtomicEntry(env,b,prep2),__blPending={id:'TEST'},meta2={status:'ok',total:0};await saveRegistrationStallPhotos(env,TENANT2,[prep2]);const result2=await commitRegistrationAtomic(env,TENANT2,[entry2],[], "",b.email);if(!result2.ok)await cleanupRejectedRegistrationPhotos(env,TENANT2,[prep2],result2);await finalizeRegistrationSafely(env,TENANT2,b,{},'TEST',meta2,{});return jsonOk({success:true,ok:true,id:prep2.id,status:meta2.status,total:meta2.total});}
async function hRegisterBundle(env,b){const T2='test',entries2=[],merges2=[],groupId2='bundle',__blPendings=[{id:'B'}];const res2=await commitRegistrationAtomic(env,T2,entries2,merges2,groupId2,b.email);await finalizeRegistrationSafely(env,T2,b,{},'B',{},{});return res2;}
export {hRegister,hRegisterBundle,calls};const worker={};export default worker;`;
const beforeSha=sha256(source),report=discoverScopedCallShapes(source,{beforeSha,owners:['hRegister','hRegisterBundle'],callees:['commitRegistrationAtomic','jsonOk','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos','finalizeRegistrationSafely']});
const selected=[['native-commit-call','hRegister','commitRegistrationAtomic'],['bundle-commit-call','hRegisterBundle','commitRegistrationAtomic'],['native-descriptor','hRegister','jsonOk'],['native-food-stall-photo-write','hRegister','saveRegistrationStallPhotos'],['native-rejected-photo-compensation','hRegister','cleanupRejectedRegistrationPhotos'],['native-finalize','hRegister','finalizeRegistrationSafely'],['bundle-finalize','hRegisterBundle','finalizeRegistrationSafely']];
const nativeCallAnchors=Object.fromEntries(selected.map(([id,owner,call])=>[id,report.calls.find(c=>c.callee===call&&c.ownerChain[0].names[0]===owner).callSha256]));
const recipe=nativeRecipe(source,{beforeSha,fixturePreview:true,nativeCallAnchors});assert.throws(()=>nativeRecipe(source,{beforeSha,fixturePreview:true,nativeCallAnchors:{...nativeCallAnchors,'native-commit-call':'0'.repeat(64)}}),/hash mismatch/);
const ids=['native-commit-call','bundle-commit-call','native-descriptor'],keeps=selected.slice(3).map(x=>x[0]);
const result=patchActiveBundle(source,{beforeSha,replacements:recipe.replacements.filter(r=>ids.includes(r.id)),retainedAnchors:recipe.retainedAnchors.filter(r=>keeps.includes(r.id))});
assert.equal(result.report.replacementCount,3);assert.equal(result.report.retained.length,4);
const module=await import('data:text/javascript;base64,'+Buffer.from(result.candidateSource).toString('base64'));const b={email:'fixture@sample.invalid'};
const single=await module.hRegister({},b);assert.deepEqual(single.agreementSigning,{registrationId:'TEST'});await module.hRegisterBundle({},b);
const commitCalls=module.calls.filter(c=>c[0]==='commit');assert.equal(commitCalls.length,2);assert.equal(commitCalls[0][1].length,7);assert.deepEqual(commitCalls[0][1].slice(1,6),['test',[{row:{id:'synthetic'}}],[],'',b.email]);assert.deepEqual(commitCalls[0][1][6],[{id:'TEST'}]);assert.equal(commitCalls[1][1][5],b.email);assert.deepEqual(commitCalls[1][1][6],[{id:'B'}]);assert.equal(module.calls.filter(x=>x[0]==='photo').length,1);assert.equal(module.calls.filter(x=>x[0]==='finalize').length,2);
console.log('PASS exact approved native call hashes, original six args preserved, append one signing plan, compiler-local result alias descriptor, photo/cleanup/finalizer calls retained');
