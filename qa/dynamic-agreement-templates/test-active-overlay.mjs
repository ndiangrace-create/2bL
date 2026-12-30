import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {plan,verifyRetained} from './overlay-active-agreement.mjs';
const require=createRequire(import.meta.url);const acorn=require(process.env.ACORN_PATH||'acorn');
const [baseFile,candidateFile,authFile]=process.argv.slice(2);assert.ok(baseFile&&candidateFile&&authFile);
const reference=fs.readFileSync(baseFile,'utf8'),candidate=fs.readFileSync(candidateFile,'utf8');
const authOriginal=fs.readFileSync(authFile,'utf8').replace(/,\s*'createAgreementTemplate'/,'');
const auth=authOriginal.replace(/\bexport\s+/g,'');
const tree=s=>acorn.parse(s,{ecmaVersion:'latest',sourceType:'module'});
function walk(n,f){if(!n?.type)return;f(n);for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(x=>walk(x,f));else if(v&&typeof v==='object')walk(v,f);}}
const imp=tree(reference).body.filter(n=>n.type==='ImportDeclaration'&&n.source.value==='./lib/admin-authorization.js');assert.equal(imp.length,1);
const cleanup='async function hSyntheticMemberCleanup(env,b){return {status:"unchanged"}}\nfunction syntheticCleanupDispatch(a){switch(a){case "adminSafeMemberCleanup": return hSyntheticMemberCleanup(null,null);}}\n';
const flat=reference.slice(0,imp[0].start)+auth+reference.slice(imp[0].end)+cleanup;
function reformat(source){const reps=[];walk(tree(source),n=>{if(n.type==='Literal'&&typeof n.value==='string'&&source[n.start]==="'")reps.push({a:n.start,b:n.end,s:JSON.stringify(n.value)});});reps.sort((a,b)=>b.a-a.a);for(const e of reps)source=source.slice(0,e.a)+e.s+source.slice(e.b);return source;}
for(const f of [flat,reformat(flat)]){const x=plan(f,reference,candidate);assert(x.reversible);assert.equal(x.edits.length,10);assert.ok(x.out.endsWith(cleanup));console.log('PASS isolated joined source / quote variation, cleanup unchanged, exact inverse');}
const alt=flat.replace('async function hGetAgreementTemplate(env, p) {','const hGetAgreementTemplate = async (env, p) => {').replace('// saveAgreementTemplate（儲存指定 slot 的範本）',';\n// saveAgreementTemplate（儲存指定 slot 的範本）');
assert.notEqual(alt,flat);assert(plan(alt,reference,candidate).reversible);console.log('PASS variable-bound async arrow declaration');
const originalHeader='async function hGetAgreementTemplate(env, p) {\n  const TENANT = (p && p._tenantId);';
const preGuard="\n  if (!await verifyStaff(env,p.email,p.token,TENANT,'review')) return jsonErr('existing fixture protection');";
const guarded=flat.replace(originalHeader,originalHeader+preGuard);assert.notEqual(guarded,flat);const guardedOut=plan(guarded,reference,candidate);assert.ok(guardedOut.out.includes(preGuard));console.log('PASS reviewed tail expansion preserves existing permission guard bytes');
const varSource=flat.replace(originalHeader,originalHeader.replace('const TENANT','var TENANT'));assert.notEqual(varSource,flat);assert(plan(varSource,reference,candidate).reversible);console.log('PASS proven direct const-to-var local binding');
const i=flat.indexOf(originalHeader),j=flat.indexOf('// saveAgreementTemplate（儲存指定 slot 的範本）',i);assert.ok(i>=0&&j>i);
const oldTail=flat.slice(i,j), renamed=oldTail.replace(/\bTENANT\b/g,'TENANT2').replace(/\brows\b/g,'rows2');
const suffixed=flat.slice(0,i)+renamed+flat.slice(j);
const patchedSuffix=plan(suffixed,reference,candidate);assert.ok(patchedSuffix.reversible);assert.ok(patchedSuffix.out.includes("p.token,TENANT2,'sessions'"));assert.ok(patchedSuffix.out.includes('for(const r of rows2)'));console.log('PASS Numeric-suffixed tenant and rows local references, canonical initializer unchanged');
const badInit=suffixed.replace('const TENANT2 = (p && p._tenantId);','const TENANT2 = p.tenant;');assert.notEqual(badInit,suffixed);assert.throws(()=>plan(badInit,reference,candidate));
const shadow=suffixed.replace('const TENANT2 = (p && p._tenantId);','const TENANT2 = (p && p._tenantId); const clash = (TENANT2)=>TENANT2;');assert.notEqual(shadow,suffixed);assert.throws(()=>plan(shadow,reference,candidate));
console.log('PASS numeric suffix wrong initializer and shadowed parameter rejected');
// Scoped session suffixes must be proven independently from template-list suffixes.
const si=flat.indexOf('async function hUpdateSession(env, b) {'),sj=flat.indexOf('// deleteSession',si);assert.ok(si>=0&&sj>si);
const sessionSource=flat.slice(si,sj);
const sessionRenamed=sessionSource.replace(/\bTENANT\b/g,'TENANT7').replace(/\bpatch\b/g,'patch8');
const sessionFixture=flat.slice(0,si)+sessionRenamed+flat.slice(sj);
const sessionOut=plan(sessionFixture,reference,candidate);
assert.ok(sessionOut.reversible);
const sessionWrite=sessionRenamed.split('\n').find(x=>x.includes("await dbUpdate(env,'sessions'"));
assert.ok(sessionWrite&&sessionOut.out.includes(sessionWrite.trim()));
assert.ok(sessionOut.out.includes("delete patch8[k]"));
assert.ok(sessionOut.out.includes("tenant_id=eq.${TENANT7}&slot_no=eq."));
assert.ok(sessionOut.out.includes("patch8.agreement_title=templates[0].title"));
assert.ok(sessionOut.out.includes("verifyStaff(env,b.email,b.token,TENANT7,'sessions')"));
assert.throws(()=>plan(sessionFixture.replace("tenant_id=eq.${TENANT7}`, patch8","tenant_id=eq.${b.tenant}`, patch8"),reference,candidate));
assert.throws(()=>plan(sessionFixture.replace("const TENANT7 = (b && b._tenantId)","const TENANT7 = b.tenant"),reference,candidate));
assert.throws(()=>plan(sessionFixture.replace("const patch8 = {","const shadow=(patch8)=>patch8; const patch8 = {"),reference,candidate));
assert.throws(()=>plan(sessionFixture.replace("b.token,TENANT7,'sessions'","b.token,TENANT7,'review'"),reference,candidate));
console.log('PASS session-local suffixes mapped, exact authorized write retained; wrong query, initializer, shadow, scope rejected');
const addedSettings="unrelated_feature_json:JSON.stringify(b.unrelatedFeature||{}),";
const additiveSession=sessionFixture.replace('const patch8 = {','const patch8 = {\n    '+addedSettings);
assert.notEqual(additiveSession,sessionFixture);
const additiveResult=plan(additiveSession,reference,candidate);assert.ok(additiveResult.reversible&&additiveResult.out.includes(addedSettings)&&additiveResult.out.includes(sessionWrite.trim()));
const ai=additiveSession.indexOf('async function hUpdateSession(env, b) {'),aj=additiveSession.indexOf('// deleteSession',ai);assert.ok(ai>=0&&aj>ai);
const activeSessionOnly=additiveSession.slice(ai,aj);
for(const [caseId,before,after] of [
 ['changed-agreement-title',"agreement_title:      b.agreementTitle","agreement_title:      b.otherTitle"],
 ['spread',addedSettings,"...b.unreviewed,"],
 ['computed',addedSettings,"[b.dynamicKey]:true,"],
 ['duplicate',addedSettings,"agreement_title:'duplicate',"],
 ['tenant-id',addedSettings,"tenant_id:b.tenant,"],
 ['id',addedSettings,"id:b.id,"],
 ['prototype',addedSettings,"__proto__:b.injected,"],
 ['rebind',sessionWrite,"  patch8 = {};\n"+sessionWrite]
]){
 const modified=activeSessionOnly.replace(before,after);assert.notEqual(modified,activeSessionOnly,caseId+' fixture changed within target');
 const bad=additiveSession.slice(0,ai)+modified+additiveSession.slice(aj);
 assert.throws(()=>plan(bad,reference,candidate),caseId);
 console.log('PASS session rejection '+caseId);
}
console.log('PASS additive unrelated static settings preserved; rejects changed agreement fields, spread/computed keys, duplicate keys, identity fields, reassignment');

assert.throws(()=>plan(flat,reference,candidate,{live:true}));
assert.throws(()=>plan(flat.replace("'saveAgreementTemplate', 'saveAgreementTemplates'","'saveAgreementTemplates'"),reference,candidate));
assert.throws(()=>plan(flat.replace(/(async function hGetAgreementTemplate\(env, p\) \{\s*)const TENANT/, '$1let TENANT'),reference,candidate));
console.log('PASS fail closed wrong hash or missing anchor; lexical declaration kind retained');
if(process.env.TEST_ESBUILD==='1'){
 const esbuild=require(process.env.ESBUILD_PATH||'esbuild');
 const compiled=await esbuild.build({stdin:{contents:reference+cleanup,resolveDir:process.cwd(),sourcefile:'worker.js',loader:'js'},bundle:true,write:false,format:'esm',platform:'neutral',keepNames:true,plugins:[{name:'fixture-auth',setup(b){b.onResolve({filter:/^\.\/lib\/admin-authorization\.js$/},()=>({path:'fixture-auth',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:authOriginal,loader:'js'}));}}]});
 const result=plan(compiled.outputFiles[0].text,reference,candidate);assert(result.reversible);console.log('PASS genuine esbuild compilation overlay');
}

// These are synthetic data-free declarations; exact release source remains protected, not copied into this fixture.
const retainedFunctionNames=['collectFoodSafetyProof','collectStallCategoryDetails','collectStallDisplayPhoto','foodSafetyType','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos','hGetFoodSafetyProof','hGetStallDisplayPhoto','littleBossFoodCategoryError','fengleTruckScoped','truckCm','foodSafetyScoped','saveStallDisplayPhoto','cleanupUnlinkedStallPhoto','hSafeDuplicateMemberCleanup','hSubmitPayment','hSubmitPaymentBatch','hConfirmPayment','hSendPaymentReminder','hUndoPaymentReport','hCreateLinePayOrder','hCreateEcpayOrder'];
retainedFunctionNames.push(...["vendorEmailNoStore","vendorEmailError","vendorEmailId","vendorEmailRecipient","vendorEmailDraft","vendorEmailEscape","vendorEmailB64","vendorEmailUnB64","vendorEmailMacKey","vendorEmailIssue","vendorEmailRead","vendorEmailContext","hPreviewVendorRegistrationEmail","vendorEmailAttemptWhere","vendorEmailAttemptResponse","vendorEmailSendProvider","hSendVendorRegistrationEmail"]);
retainedFunctionNames.push(...["__blNativeCoserEnabled","__blNativeCoserDateEnabled","__blNativeCoserReadDates","__blNativeCoserDateProjection","__blNativeCoserAssign","nativeCoserMapping","hNativeCoserGenericReview","hNativeCoserOnsite","sendCoserNativeReviewNotice","__coserSecureFullExportWorker","projectFullSnapshot","wireCoserStaffStaging2","candidateRpcBindings2","bindContestFinance","nativeContestFinance","safeRows2","ownMine2","hApproveReg","hUpdateRegStatus","hAdminCancelReg","hBatchUpdateStatus","hOnsiteMark","hCheckin","_formatAdminRegistration","_regDeposit","_regFinanceAmounts","_equipmentMapFromRegs","_buildAdminSessionRow","hGetSessionEquipmentDetails","hDownloadSession","_effectiveEquipmentMapForReg","hOnsiteRegs","formatOnsiteReg"]);
const retainedRoutes=['previewVendorRegistrationEmail','sendVendorRegistrationEmail','getFoodSafetyProof','getStallDisplayPhoto','adminPreviewSafeMemberCleanup','adminRemoveSafeDuplicateMember','submitPayment','submitPaymentBatch','confirmPayment','sendPaymentReminder','undoPaymentReport','createLinePayOrder','createEcpayOrder'];
const retainedFixture='const VENDOR_EMAIL_LEDGER=1;const VENDOR_EMAIL_PREVIEW_TTL_MS=1;const VENDOR_EMAIL_UTF8=1;\n'+retainedFunctionNames.map(n=>'function '+n+'(){ return true; }').join('\n')+'\nfunction isolatedRetainedRoute(a,c){if(c.foodSafetyProof===true){collectFoodSafetyProof();collectStallCategoryDetails();}if(c.COSER_NATIVE_REGISTRATION_READY&&c.COSER_NATIVE_DATE_READY&&c.COSER_FULL_EXPORT_READY){__blNativeCoserEnabled();__blNativeCoserDateEnabled();}switch(a){'+retainedRoutes.map(n=>'case "'+n+'": return true;').join('')+'}}';
const retainedTree=tree(retainedFixture);assert.ok(verifyRetained(retainedTree,[])>=90);
const protectedOffset=retainedFixture.indexOf('VENDOR_EMAIL_LEDGER');assert.ok(protectedOffset>=0);
assert.throws(()=>verifyRetained(retainedTree,[{start:protectedOffset,end:protectedOffset+1}]));
assert.throws(()=>verifyRetained(tree(retainedFixture.replace('case "adminRemoveSafeDuplicateMember": return true;','')),[]));
assert.throws(()=>verifyRetained(tree(retainedFixture.replace('c.foodSafetyProof','c.otherFlag')),[]));
assert.throws(()=>verifyRetained(tree(retainedFixture.replace('case "sendVendorRegistrationEmail": return true;','')),[]));
assert.throws(()=>verifyRetained(tree(retainedFixture.replace('VENDOR_EMAIL_LEDGER','VENDOR_EMAIL_UNKNOWN')),[]));
assert.throws(()=>verifyRetained(tree(retainedFixture.replace('COSER_FULL_EXPORT_READY','COSER_UNKNOWN_FLAG')),[]));
assert.throws(()=>verifyRetained(tree(retainedFixture.replace('__coserSecureFullExportWorker','unknownExportWorker')),[]));
console.log('PASS release-preservation synthetic: all named functions/routes/gate, rejects overlap or absent cleanup/food/mail/native Coser/date/export gate');
