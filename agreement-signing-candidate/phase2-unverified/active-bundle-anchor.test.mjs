import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {sha256,inspectActiveBundle,patchActiveBundle,discoverActiveAnchorOwners,KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-bundle-anchor.mjs';
const common=`
function verifyMemberSessionToken(env,token){return token==='SYNTHETIC_SECRET' ? 'member':null}
const loadFreshAdminAuthorization = async (env,email,token)=>({email,role:'staff'})
var _authAllowsSession=function(auth,session){return auth.role==='staff'&&session!==''}
const safeDuplicateMemberCleanup=async(env,p)=>{return dbRpc(env,"safe_duplicate_member_cleanup",p)}
function oldRoute(env,p){switch(p.action){case 'safeCleanup':return safeDuplicateMemberCleanup(env,p);case 'register':return hRegister(env,p);default:return null}}
function legacyShadow(env,p){return dbRpc(env,'commit_market_registration',p)}
// dbRpc(env,'commit_market_registration',p)
const fakeText="dbRpc(env,'commit_market_registration',p)";
`;
const variants=[
 common+"\nasync function hRegister(env,p){return dbRpc(env,'commit_market_registration',p);}\n",
 common+'\nconst hRegister=async (env,p)=>{ /* compiled */ return dbRpc (env, "commit_market_registration", p)};\n',
 common+'\nvar hRegister=async function(env,p){return dbRpc(env, "commit_market_registration",p)};\n'
];
const protectedOwners=['verifyMemberSessionToken','loadFreshAdminAuthorization','_authAllowsSession','safeDuplicateMemberCleanup'];
const retained=[{id:'existing-cleanup-route',anchor:"case 'safeCleanup':return safeDuplicateMemberCleanup(env,p)",owner:'oldRoute',expectedCount:1},
 {id:'existing-register-dispatch',anchor:"case 'register':return hRegister(env,p)",owner:'oldRoute',expectedCount:1},
 {id:'legacy-shadow',anchor:"dbRpc(env,'commit_market_registration',p)",owner:'legacyShadow',expectedCount:1}];
const registration={id:'market-rpc',anchor:"dbRpc(env,'commit_market_registration',p)",owner:'hRegister',edit:{mode:'replace',text:"commitAtomicNativeSigning(env,{originalRpc:'commit_market_registration',args:p,pending:plans,dbRpc})"}};
for(const source of variants){
 const beforeSha=sha256(source);
 const inspection=inspectActiveBundle(source,{beforeSha,anchors:[registration,...retained],preserveOwners:protectedOwners});
 assert.equal(inspection.anchors[0].count,1);assert.equal(inspection.preserved.length,4);
 assert.ok(!JSON.stringify(inspection).includes('SYNTHETIC_SECRET'));assert.ok(!JSON.stringify(inspection).includes('return dbRpc'));
 const result=patchActiveBundle(source,{beforeSha,replacements:[registration],retainedAnchors:retained,preserveOwners:protectedOwners});
 assert.equal(result.report.replacementCount,1);assert.equal(result.report.preserved.length,4);
 assert.ok(result.candidateSource.includes("originalRpc:'commit_market_registration'"));
 assert.equal(result.candidateSource.split('SYNTHETIC_SECRET').length,source.split('SYNTHETIC_SECRET').length);
 assert.ok(result.candidateSource.includes("legacyShadow(env,p){return dbRpc(env,'commit_market_registration',p)}"));
 const rerun=patchActiveBundle(source,{beforeSha,afterSha:result.report.afterSha,requireReviewedOutput:true,replacements:[registration],retainedAnchors:retained,preserveOwners:protectedOwners});
 assert.equal(rerun.candidateSource,result.candidateSource);
 assert.throws(()=>patchActiveBundle(source,{beforeSha,requireReviewedOutput:true,replacements:[registration]}),/Reviewed output SHA/);
 assert.throws(()=>patchActiveBundle(source,{beforeSha,afterSha:'a'.repeat(64),replacements:[registration]}),/output hash/);
 assert.throws(()=>patchActiveBundle(source+'\n',{beforeSha,replacements:[registration]}),/source hash mismatch/);
 assert.throws(()=>patchActiveBundle(source,{beforeSha,replacements:[{...registration,owner:'other'}]}),/not unique/);
 assert.throws(()=>patchActiveBundle(source,{beforeSha,replacements:[{...registration,edit:{mode:'replace',text:'return throw'}}]}),/Unexpected/);
}
const duplicate=common+"\nfunction hRegister(env,p){dbRpc(env,'commit_market_registration',p);return dbRpc(env,'commit_market_registration',p)}";
assert.equal(inspectActiveBundle(duplicate,{beforeSha:sha256(duplicate),anchors:[registration]}).anchors[0].count,2);
assert.throws(()=>patchActiveBundle(duplicate,{beforeSha:sha256(duplicate),replacements:[registration]}),/not unique.*2/);
const renamed=common.replace("hRegister(env,p)","hRegister2(env,p)")+"\nvar hRegister2=async(e,b)=>dbRpc(e,'commit_market_registration',b)";
const reviewedAlias={...registration,anchor:"dbRpc(e,'commit_market_registration',b)",owner:['hRegister','hRegister2'],edit:{mode:'replace',text:'commitAtomicNativeSigning(e,b)'}};
assert.equal(patchActiveBundle(renamed,{beforeSha:sha256(renamed),replacements:[reviewedAlias]}).report.replacementCount,1);
// Reviewed compiler helper wrapper can locate a renamed variable's explicitly preserved name.
const wrapped=common+"\nvar h2=__name(async(e,b)=>dbRpc(e,\"commit_market_registration\",b),\"hRegister\");";
const wrappedAnchor={...reviewedAlias,owner:'hRegister'};
assert.throws(()=>patchActiveBundle(wrapped,{beforeSha:sha256(wrapped),replacements:[wrappedAnchor]}),/not unique/);
assert.equal(patchActiveBundle(wrapped,{beforeSha:sha256(wrapped),ownerWrapperCallees:['__name'],replacements:[wrappedAnchor]}).report.replacementCount,1);
// Declaration normalization only locates insertions; never replaces declaration/changes hoisting.
for(const kind of ['const','let','var']){
 const src=kind+' marker = 7; function h(){return marker}';
 const a={id:'decl-locate',anchor:'const marker = 7;',owner:'<module>',ignoreDeclarationKind:true,edit:{mode:'insert-after',text:' /* reviewed insertion */'}};
 const out=patchActiveBundle(src,{beforeSha:sha256(src),replacements:[a]});
 assert.ok(out.candidateSource.startsWith(kind+' marker = 7;'));
 assert.throws(()=>patchActiveBundle(src,{beforeSha:sha256(src),replacements:[{...a,edit:{mode:'replace',text:'const marker = 9;'}}]}),/location-only/);
}
const src=variants[0];
const discovered=discoverActiveAnchorOwners(src,{beforeSha:sha256(src),literals:['commit_market_registration'],ownerWords:['duplicate','member']});assert.equal(discovered.literals[0].count,2);assert.ok(discovered.ownerCandidates.some(x=>x.names.includes('safeDuplicateMemberCleanup')));assert.ok(!JSON.stringify(discovered).includes('SYNTHETIC_SECRET'));
assert.throws(()=>patchActiveBundle(src,{beforeSha:sha256(src),preserveOwners:protectedOwners,replacements:[{id:'unsafe-binding',anchor:'const loadFreshAdminAuthorization',owner:'<module>',edit:{mode:'replace',text:'let loadFreshAdminAuthorization'}}]}),/Protected owner content changed/);
assert.throws(()=>patchActiveBundle(src,{beforeSha:sha256(src),preserveOwners:protectedOwners,replacements:[{id:'unsafe-auth',anchor:"token==='SYNTHETIC_SECRET'",owner:'verifyMemberSessionToken',edit:{mode:'replace',text:'true'}}]}),/Protected owner content changed/);
assert.throws(()=>patchActiveBundle(src,{beforeSha:sha256(src),retainedAnchors:retained,replacements:[{id:'unsafe-cleanup-route',anchor:"case 'safeCleanup':return safeDuplicateMemberCleanup(env,p)",owner:'oldRoute',edit:{mode:'replace',text:"case 'safeCleanup':return true"}}]}),/Retained exact behavior/);
assert.throws(()=>patchActiveBundle(src,{beforeSha:sha256(src),replacements:[registration,{id:'overlap',anchor:"'commit_market_registration'",owner:'hRegister',edit:{mode:'replace',text:"'changed'"}}]}),/Overlapping/);
// Operators with same Acorn label must remain semantically distinct.
const op="function h(x){return x-1===3}";
assert.equal(inspectActiveBundle(op,{beforeSha:sha256(op),anchors:[{id:'plus',anchor:'x+1===3',owner:'h'},{id:'eq',anchor:'x-1!==3',owner:'h'}]}).anchors.every(x=>x.count===0),true);
assert.equal(KNOWN_ACTIVE_SHA256.length,64);assert.match(KNOWN_ACTIVE_VERSION,/^bfa85f5b/);
// Real esbuild whitespace/compiler transform on synthetic source (no active bundle).
const compiler=process.env.ESBUILD_BIN||'./esbuild-bin/bin/esbuild';
const compilerInput=common+"\nexport {oldRoute,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession};\nexport async function hRegister(env,p){return dbRpc(env,'commit_market_registration',p)}";
const compiled=execFileSync(compiler,['--loader=js','--format=esm','--target=es2022','--minify-whitespace'],{input:compilerInput,encoding:'utf8'});
const compiledInspection=inspectActiveBundle(compiled,{beforeSha:sha256(compiled),anchors:[registration,...retained],preserveOwners:protectedOwners});
assert.equal(compiledInspection.anchors[0].count,1);
const compiledOut=patchActiveBundle(compiled,{beforeSha:sha256(compiled),replacements:[registration],retainedAnchors:retained,preserveOwners:protectedOwners});
assert.equal(compiledOut.report.replacementCount,1);assert.equal(compiledOut.report.preserved.length,4);
console.log('PASS actual esbuild 0.25.5 synthetic compiler-output anchor and owner retention');
console.log('PASS AST/token active overlay: whitespace/comments/quotes/declaration shapes, explicit reviewed alias, unique contextual anchors, operator semantics, exact protected owner/route bytes, source/output hashes, diagnostics no raw code');
