// Candidate-specific manifest generator, derived from latest accessible market candidate shape.
// Active mode requires exact known live byte SHA AND reviewer-supplied cleanup owner/action anchors.
// It never writes files, reads network, deploys, or silently patches a partial active module.
import {parse} from 'acorn';
import {sha256,inspectActiveBundle,patchActiveBundle,resolveScopedCall} from './active-bundle-anchor.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const R=(id,owner,anchor,mode,text)=>({id,owner,anchor,edit:{mode,text}});
const A=(id,owner,anchor)=>({id,owner,anchor,expectedCount:1});
// Formal d8a5458c release protections, from reviewed food/truck/gate/category overlays.
// These are required in active mode; fixture preview of older market source cannot claim them.
export const FOOD_RELEASE_OWNERS=Object.freeze([
 'prepareRegistration','registrationAtomicEntry','collectFoodSafetyProof','collectStallCategoryDetails',
 'collectStallDisplayPhoto','foodSafetyScoped','foodSafetyType','foodSafetyFilePath',
 'saveFoodSafetyProof','cleanupFoodSafetyProof','hGetFoodSafetyProof','hGetStallDisplayPhoto',
 'saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos','saveStallDisplayPhoto',
 'cleanupUnlinkedStallPhoto','stallDisplayStorage','littleBossFoodCategoryError','fengleTruckScoped','truckCm',
 'hSafeDuplicateMemberCleanup'
]);
export const FOOD_RELEASE_RETAINED=Object.freeze([
 A('food-validation-gate','collectFoodSafetyProof','registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true'),
 A('truck-validation-gate','fengleTruckScoped','registrationFormJson(session?.modules_json,{})?.foodSafetyProof===true'),
 A('little-boss-validation-gate','littleBossFoodCategoryError','registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true'),
 A('food-proof-route','routePost','case "getFoodSafetyProof": return hGetFoodSafetyProof(env,b);'),
 A('stall-display-photo-route','routePost','case "getStallDisplayPhoto": return hGetStallDisplayPhoto(env,b);'),
 // Only action literal required here, whole routePost is independently byte-pinned.
 A('cleanup-preview-route','routePost','"adminPreviewSafeMemberCleanup"'),
 A('cleanup-confirmed-route','routePost','"adminRemoveSafeDuplicateMember"'),
]);

export const VENDOR_EMAIL_RELEASE_OWNERS=Object.freeze([
 'vendorEmailNoStore','vendorEmailError','vendorEmailId','vendorEmailRecipient','vendorEmailDraft',
 'vendorEmailEscape','vendorEmailB64','vendorEmailUnB64','vendorEmailMacKey','vendorEmailIssue',
 'vendorEmailRead','vendorEmailContext','hPreviewVendorRegistrationEmail','vendorEmailAttemptWhere',
 'vendorEmailAttemptResponse','vendorEmailSendProvider','hSendVendorRegistrationEmail',
 'dbGet','dbInsert','dbUpdateReturning','getTenantCtx','emailWrap','corsHeaders'
]);
export const VENDOR_EMAIL_RELEASE_RETAINED=Object.freeze([
 A('vendor-email-preview-route','routePost','case "previewVendorRegistrationEmail": return hPreviewVendorRegistrationEmail(env,b);'),
 A('vendor-email-send-route','routePost','case "sendVendorRegistrationEmail": return hSendVendorRegistrationEmail(env,b);'),
 A('vendor-email-scoped-review','vendorEmailContext',"verifyStaff(env,actor,b.token,tenant,'review',session)"),
 A('vendor-email-ledger-binding','<module>',"const VENDOR_EMAIL_LEDGER = 'vendor_registration_email_attempts';"),
 A('vendor-email-ttl-binding','<module>','const VENDOR_EMAIL_PREVIEW_TTL_MS = 10 * 60 * 1000;'),
 A('vendor-email-utf8-binding','<module>','const VENDOR_EMAIL_UTF8 = new TextEncoder();')
]);
const candidateImports=`
import {planAtomicNativeSigning as __blPlan,commitAtomicNativeSigning as __blCommit,atomicSigningDescriptors as __blDescriptors} from './active-native-compat.mjs';
import {projectHeldSubmission as __blNativeHeldProjection,isHeldSubmission as __blIsHeldSubmission,nativeBundleCheckboxRequested as __blBundleCheckboxRequested} from './final-submission-hold-policy.mjs';
import {nativeMineHook as __blMine} from './native-integration.mjs';
import {signingDisclosure as __blDisclosure} from './privacy-canonical.mjs';
import {makeReviewedActiveRuntime as __blRuntime,BL_PRIVATE_ROSTER as __blRosterSymbol} from './reviewed-active-runtime.mjs';
import {BL_REVIEWED_BUILD as __blBuild} from './reviewed-build.mjs';
`;
function defaultBinding(source){
 const ast=parse(source,{ecmaVersion:'latest',sourceType:'module',allowHashBang:true});
 const found=[];
 for(const node of ast.body){
  if(node.type==='ExportNamedDeclaration'&&!node.source){
   for(const item of node.specifiers??[]) if((item.exported.name??item.exported.value)==='default'&&item.local?.type==='Identifier')
    found.push({node,local:item.local});
  }else if(node.type==='ExportDefaultDeclaration'&&node.declaration.type==='Identifier')found.push({node,local:node.declaration});
 }
 if(found.length!==1)throw Error('Default active Worker export is absent/ambiguous/non-identifier; reviewed explicit binding required');
 return found[0];
}
export function nativeRecipe(source,{beforeSha,activeVersion=KNOWN_ACTIVE_VERSION,fixturePreview=false,protectedOwners=[],cleanupAnchors=[],additionalRetained=[],nativeCallAnchors=null}={}){
 if(sha256(source)!==beforeSha)throw Error('Source SHA mismatch');
 if(!fixturePreview&&(beforeSha!==KNOWN_ACTIVE_SHA256||activeVersion!==KNOWN_ACTIVE_VERSION||!protectedOwners.length||!cleanupAnchors.length))
  throw Error('Active source pin and observed cleanup owner/action anchors are required');
 const {node,local}=defaultBinding(source),exportText=source.slice(node.start,node.end),localName=local.name;
 const replaced=source.slice(node.start,local.start)+'__blSigningWorker'+source.slice(local.end,node.end);
 const finalNoticeRenderer="\nasync function __blFinalNoticeRender(env,d){\n if(d.tenant!=='tuibile')return {retryable:true};\n const rows=await dbGet(env,'registrations','tenant_id=eq.'+encodeURIComponent(d.tenant)+'&session_id=eq.'+encodeURIComponent(d.sessionId)+'&id=eq.'+encodeURIComponent(d.registrationId)+'&select=id,tenant_id,session_id,email,name,brand_name,review_status,transfer_status,total_amount,stall_count,selected_dates_json,equipment_json,final_submission_pending');\n if(!Array.isArray(rows)||rows.length!==1)return {retryable:true};const r=rows[0];\n if(r.id!==d.registrationId||r.tenant_id!==d.tenant||r.session_id!==d.sessionId||r.final_submission_pending!==false)return {retryable:true};\n if(['已取消','不錄取','未錄取'].includes(r.review_status)||['已退費','已退款','refunded'].includes(r.transfer_status)||(d.kind==='fastpass-approval'&&r.review_status!=='已錄取'))return {disabled:true};\n const ses=await getSessionRow(env,d.sessionId,d.tenant),tc=await getTenantCtx(env,d.tenant);\n if(!ses||ses.id!==d.sessionId||ses.tenant_id!==d.tenant||tc?.id!==d.tenant||tc.emailFrom!==env.AGREEMENT_SIGNING_MAIL_FROM||tc.emailReplyTo!==env.AGREEMENT_SIGNING_MAIL_REPLY_TO)return {retryable:true};\n const k=d.kind==='registration'?'registration_received':'approval_notice',tpl=await getEmailTemplateOrDefault(env,d.tenant,k);if(tpl?.is_active===false)return {disabled:true};if(!tpl)return {retryable:true};\n const vars={'主辦名稱':tc.name||FALLBACK_TENANT_NAME,'顯示名稱':getDisplayName(r.name,r.brand_name||'',ses.type||'市集場次'),'場次名稱':ses.name||d.sessionId,'報名日期':emailDateText(r.selected_dates_json)||'未設定','活動日期':emailDateText(r.selected_dates_json)||'未設定','攤位數':Number(r.stall_count||1)||1,'設備':equipSummaryFromJson(r.equipment_json)||'無','應繳金額':emailMoneyText(r.total_amount)};\n return {to:r.email,subject:applyEmailVars(tpl.subject||'【[主辦名稱]】通知',vars),html:emailWrap(renderEmailTemplateBody(tpl.body||'',vars,tc,r.id),tc),from:tc.emailFrom,replyTo:tc.emailReplyTo};\n}\n";
 const baseDeps=`{dbRpc,dbGet,verifyMemberSessionToken,loadFreshAdminAuthorization,_authAllowsSession,verifyStaff,hOnsiteRegs,vendorEmailSendProvider,getTenantCtx,renderFinalSubmissionNotice:__blFinalNoticeRender}`;
 const exportReplacement=candidateImports+finalNoticeRenderer+`\nconst __blSigningWorker=__blRuntime(${localName},${baseDeps},__blBuild);\n`+replaced;
 const planDeps="{verifyMemberSessionToken,hGetSessionAgreement,disclosure:__blDisclosure}";
 const replacements=[
 R('native-plan','hRegister','const entry = await registrationAtomicEntry(env, b, prep);','insert-after',`\n const __blPending=await __blPlan(env,b,prep,${planDeps}); if(__blPending.error)return jsonErr('合約已更新或身分無法確認，請重新讀取後再報名');`),
 R('native-commit-call','hRegister',"commitRegistrationAtomic(env, TENANT, [entry], [], '', b.email)",'replace',"commitRegistrationAtomic(env,TENANT,[entry],[],'',b.email,[__blPending])"),
 R('native-descriptor','hRegister','return jsonOk({ success: true, ok: true, id, status: meta.status, total: meta.total });','replace',`const __blD=(await __blDescriptors(env,[__blPending],dbRpc,result))[0]; return jsonOk({success:true,ok:true,id,status:meta.status,total:meta.total,...(__blD?{...__blD,agreementSigning:__blD}:{})});`),
 R('bundle-plans','hRegisterBundle','for (const {bb, prep} of preps) entries.push(await registrationAtomicEntry(env, bb, prep));','replace',`const __blPendings=[],__blHoldNotices={}; for(const {bb,prep} of preps){const version=bb.sessionId===b.sessionId?b.agreementVersion:b.agreementVersions?.[bb.sessionId]; const pending=__blBundleCheckboxRequested(env)?{enabled:false}:await __blPlan(env,{...bb,agreementVersion:version},prep,${planDeps}); if(pending.error)return jsonErr('套組合約已更新或身分無法確認，請重新讀取後再報名');__blPendings.push(pending);__blHoldNotices[prep.id]={approval:!!(prep.meta.needReview&&prep.meta.fastPass)};entries.push(await registrationAtomicEntry(env,bb,prep));}`),
 R('bundle-commit-call','hRegisterBundle','commitRegistrationAtomic(env, T, entries, merges, groupId, b.email)','replace','commitRegistrationAtomic(env,T,entries,merges,groupId,b.email,__blPendings)'),
 R('bundle-descriptor-map','hRegisterBundle','const dueTotal = merges.reduce((n, m) => n + m._due, 0) + preps.reduce((n, x) => n + x.prep.meta.total, 0);','insert-after','\n const __blDMap=new Map((await __blDescriptors(env,__blPendings,dbRpc,res)).map(d=>[d.registrationId,d]));'),
 R('bundle-descriptor-project','hRegisterBundle','registrations: preps.map((x) => ({ id: x.prep.id, sessionId: x.bb.sessionId, status: x.prep.meta.status, total: x.prep.meta.total }))','replace','...(__blDMap.size?{agreementSigning:[...__blDMap.values()]}:{}),registrations:preps.map(x=>({id:x.prep.id,sessionId:x.bb.sessionId,status:x.prep.meta.status,total:x.prep.meta.total,...(__blDMap.has(x.prep.id)?{...__blDMap.get(x.prep.id),agreementSigning:__blDMap.get(x.prep.id)}:{})}))'),
 R('atomic-helper-optional-plans','commitRegistrationAtomic','async function commitRegistrationAtomic(env, tenantId, entries, merges, groupId, email) {','replace','async function commitRegistrationAtomic(env,tenantId,entries,merges,groupId,email,__blPending=[],__blHold=null) {'),
 R('atomic-helper-rpc','commitRegistrationAtomic',"dbRpc(env,'commit_market_registration',args)",'replace',"__blCommit(env,{originalRpc:'commit_market_registration',args,pending:__blPending,dbRpc,holdContext:__blHold})"),
 {...R('owner-mine','hGetMyRegs','agreementAccepted: r.agreement_accepted || false,','insert-after',' ...await __blMine(env,TENANT,memberSession,r,dbRpc),'),allowNestedAnonymous:true},
 R('private-onsite-pairs','hOnsiteRegs','return jsonOk(onsiteRows.map((r) => formatOnsiteReg(r, dayMap[String(r.id)], activityDate, sessions[0])));','insert-before','if(p[__blRosterSymbol]===true)return {activityDate,rows:onsiteRows.map(row=>({row,dayOp:dayMap[String(row.id)]??null}))};\n '),
 R('wrap-final-worker','<module>',exportText,'replace',exportReplacement)
 ];
 let retainedAnchors=[
 A('native-food-stall-photo-write','hRegister','saveRegistrationStallPhotos(env,TENANT,[prep])'),
 A('native-rejected-photo-compensation','hRegister','cleanupRejectedRegistrationPhotos(env,TENANT,[prep],result)'),
 A('native-finalize','hRegister','finalizeRegistrationSafely(env, TENANT, b, ses, id, meta, ctx)'),
 A('bundle-finalize','hRegisterBundle','finalizeRegistrationSafely(env, T, bb, prep.ses, prep.id, prep.meta, ctx)'),
 A('native-eligible-filter','hOnsiteRegs','rows.filter((r) => !checkinGuard(r, false) && (nativeCoserCanonicalReg(r)||_registrationDates(r).includes(activityDate)))'),
 A('old-payment-confirm-route','routePost','case "confirmPayment": return hConfirmPayment(env, b);'),
 A('old-payment-reminder-route','routePost','case "sendPaymentReminder": return hSendPaymentReminder(env, b);'),
 ...(fixturePreview?[]:[...FOOD_RELEASE_RETAINED,...VENDOR_EMAIL_RELEASE_RETAINED]),...cleanupAnchors,...additionalRetained];
 // Live compiler-local identifiers are accepted only through review of the exact shape probe
 // and hash for each unique AST call. Original six arguments are reproduced byte-for-byte.
 if(nativeCallAnchors){
  const exact=(id,owner,callee,argumentCount,extra={})=>{
   const approved=nativeCallAnchors[id];
   if(!/^[0-9a-f]{64}$/.test(approved??''))throw Error('Reviewed exact call hash required: '+id);
   const match=resolveScopedCall(source,{beforeSha,owner,callee,argumentCount,...extra});
   const anchor=source.slice(match.node.start,match.node.end);
   if(sha256(anchor)!==approved)throw Error('Reviewed call hash mismatch: '+id);
   return {...match,anchor};
  };
  const edit=(id,anchor,mode,text)=>{const i=replacements.findIndex(x=>x.id===id);if(i<0)throw Error('Unknown native edit '+id);replacements[i]={...replacements[i],anchor,edit:{mode,text}};};
  const keep=(id,owner,callee,count)=>{const i=retainedAnchors.findIndex(x=>x.id===id),match=exact(id,owner,callee,count);if(i<0)throw Error('Unknown native retention '+id);retainedAnchors[i]={...retainedAnchors[i],anchor:match.anchor};};
  const append=(m,expr)=>{const tail=source.slice(m.node.arguments.at(-1).end,m.node.end-1);if(!/^\s*,?\s*$/.test(tail)||!m.anchor.endsWith(')'))throw Error('Unexpected reviewed call tail');return m.anchor.slice(0,-1)+(tail.includes(',')?'':',')+expr+')';};
  const single=exact('native-commit-call','hRegister','commitRegistrationAtomic',6),bundle=exact('bundle-commit-call','hRegisterBundle','commitRegistrationAtomic',6);
  if(!single.variable||!bundle.variable)throw Error('Review exact commit result bindings required');
  edit('native-commit-call',single.anchor,'replace',append(single,"[__blPending],{kind:'ordinary',notices:{[prep.id]:{approval:!!(prep.meta.needReview&&prep.meta.fastPass)}}}"));
  edit('bundle-commit-call',bundle.anchor,'replace',append(bundle,"__blPendings,{kind:'bundle',notices:__blHoldNotices,input:b,deps:{verifyMemberSessionToken,hGetSessionAgreement,disclosure:__blDisclosure}}"));
  const descriptorMap=replacements.find(x=>x.id==='bundle-descriptor-map');descriptorMap.edit={...descriptorMap.edit,text:descriptorMap.edit.text.replace('dbRpc,res)',`dbRpc,${bundle.variable})`)};
  const descriptorProject=replacements.find(x=>x.id==='bundle-descriptor-project');descriptorProject.edit={...descriptorProject.edit,text:descriptorProject.edit.text.replace('...(__blDMap.size?',`...__blNativeHeldProjection(${bundle.variable}),...(${bundle.variable}?.bundleAgreementConsentAccepted===true?{bundleAgreementConsentAccepted:true,checkboxConsentCount:${bundle.variable}.checkboxConsentCount}:{}),...(__blDMap.size?`).replace('status:x.prep.meta.status,total:',`status:${bundle.variable}?.agreementSigningPending===true?'待簽署':x.prep.meta.status,...__blNativeHeldProjection(${bundle.variable}),total:`)};
  const response=exact('native-descriptor','hRegister','jsonOk',1,{objectKeys:['success','ok','id','status','total']});
  const obj=response.node.arguments[0];
  const last=obj.properties.at(-1),tail=source.slice(last.end,obj.end-1);
  if(!response.returnStatement||!/^\s*,?\s*$/.test(tail)||source[obj.end-1]!=='}')throw Error('Unexpected reviewed native result object');
  const expr=`...__blNativeHeldProjection(${single.variable}),...(${single.variable}?.agreementSigningPending===true?{status:'待簽署'}:{}),...await (async()=>{const __blD=(await __blDescriptors(env,[__blPending],dbRpc,${single.variable}))[0];return __blD?{...__blD,agreementSigning:__blD}:{};})()`;
  const prefix=source.slice(response.node.start,obj.end-1),suffix=source.slice(obj.end-1,response.node.end);
  edit('native-descriptor',response.anchor,'replace',prefix+(tail.includes(',')?'':',')+expr+suffix);
  keep('native-food-stall-photo-write','hRegister','saveRegistrationStallPhotos',3);
  keep('native-rejected-photo-compensation','hRegister','cleanupRejectedRegistrationPhotos',4);
  for(const [key,owner,variable] of [['native-finalize','hRegister',single.variable],['bundle-finalize','hRegisterBundle',bundle.variable]]){const x=exact(key,owner,'finalizeRegistrationSafely',7);replacements.push(R(key,owner,x.anchor,'replace',`(__blIsHeldSubmission(${variable})?Promise.resolve():${source.slice(x.node.start,x.node.end)})`));const at=retainedAnchors.findIndex(a=>a.id===key);if(at>=0)retainedAnchors.splice(at,1);}
 }
 const preserveOwners=[...new Set(['verifyMemberSessionToken','loadFreshAdminAuthorization','_authAllowsSession','verifyStaff','verifyPasscode','checkinGuard','routePost','hConfirmPayment','hSendPaymentReminder',...(fixturePreview?[]:[...FOOD_RELEASE_OWNERS,...VENDOR_EMAIL_RELEASE_OWNERS]),...protectedOwners])];
 return {beforeSha,replacements,retainedAnchors,preserveOwners,ownerWrapperCallees:['__name']};
}
/* Inspect only: returns manifest match counts, never emits active source. If any missing/ambiguous,
 * do not compose a partial or substitute older Worker. Coser gate is separate until active source matches.
 */
export function inspectNativeRecipe(source,opts){
 const spec=nativeRecipe(source,opts);
 return inspectActiveBundle(source,{beforeSha:spec.beforeSha,anchors:[...spec.replacements,...spec.retainedAnchors],preserveOwners:spec.preserveOwners,ownerWrapperCallees:spec.ownerWrapperCallees});
}
export function composeNativeFixturePreview(source,opts){
 if(opts.fixturePreview!==true)throw Error('Native-only composition is fixture preview, not complete active signature release');
 return patchActiveBundle(source,nativeRecipe(source,opts));
}

/* Real Coser splice recipe derived from prior verified solo/pricing native candidate.
 * In active mode owner aliases must be provided from exact source inspection. We do not
 * infer renamed owners or bypass legacy protected branches. 
 */
export function coserRecipe({handleOwner='handle',nativeBindingsOwner='nativeTeamOnceBindings',pricedOwner='receiveTeamOnce',wireOwner='recv',handleOwnerParents,nativeBindingsOwnerParents,pricedOwnerParents,wireOwnerParents,retainedOtherWireParents=[]}={}){
 const scoped=(x,p)=>p?.length?{...x,ownerParents:p}:x;
 return {
  replacements:[
   scoped(R('coser-compiled-after-protected-stage',handleOwner,"if(teamOnce||keys.includes('solo'))return project(await deps.receiveTeamOnce({...binding,priceRevision:p.priceRevision}));",'insert-before',`if(!duoInitialRefs.length&&typeof deps.blAgreementSigningReceive==='function'){const __blResult=await deps.blAgreementSigningReceive({binding:{...binding,priceRevision:p.priceRevision},reviewed,memberToken:identity?.memberToken,selected:(teamOnce||keys.includes('solo'))?'team-once':'receive'});if(__blResult!==undefined){const __blProjected=project(__blResult);if(__blProjected?.body?.ok&&Array.isArray(__blResult.agreementSigning))__blProjected.body.agreementSigning=__blResult.agreementSigning;return __blProjected;}}\n `),handleOwnerParents),
   scoped(R('coser-verified-native-dependency',nativeBindingsOwner,'return {...solo,contestFinance:bindContestFinance({env,dbRpc,memberBinding:options.memberBinding,readTransferSnapshot:options.readTransferSnapshot})};','replace',`return {...solo,blAgreementSigningReceive:__blMakeCoserReceive(env,{dbRpc,verifyMemberSessionToken,readPublicSettings:solo.readPublicSettings.bind(solo),build:__blBuild}),contestFinance:bindContestFinance({env,dbRpc,memberBinding:options.memberBinding,readTransferSnapshot:options.readTransferSnapshot})};`),nativeBindingsOwnerParents)
  ],retainedAnchors:[
   scoped(A('coser-paid-price-rpc',pricedOwner,"dbRpc(env,'coser_priced_receive',"),pricedOwnerParents),
   scoped(A('coser-original-wire-rpc',wireOwner,"dbRpc(env,'coser_wire_team_once_submit',"),wireOwnerParents),
   ...retainedOtherWireParents.map((p,i)=>scoped(A('coser-other-wire-rpc-'+i,wireOwner,"dbRpc(env,'coser_wire_team_once_submit',"),p)),
   scoped(A('coser-original-priced-branch',handleOwner,"if(teamOnce||keys.includes('solo'))return project(await deps.receiveTeamOnce({...binding,priceRevision:p.priceRevision}));"),handleOwnerParents),
   scoped(A('coser-old-protected-branch',handleOwner,'return project(await deps.receiveWithDuoProofs({...binding,initialRefs:duoInitialRefs}));'),handleOwnerParents),
   scoped(A('coser-generic-receive',handleOwner,'return project(await deps.receive(binding));'),handleOwnerParents)
  ]
 };
}
/* Hash-pinned compiler-compatible Coser splice. No selection of a different receipt RPC:
 * the current exact team/solo branch and legacy proof branch are retained as-is. */
function exactCoserRecipe(source,opts){
 const base=coserRecipe(opts.coserOwners),o=opts.coserOwners,hashes=opts.coserCallAnchors,beforeSha=opts.beforeSha;
 const exact=(id,owner,parents,callee,memberCallee=false)=>{
  const approved=hashes[id];if(!/^[a-f0-9]{64}$/.test(approved??''))throw Error('Reviewed Coser call hash required: '+id);
  const x=resolveScopedCall(source,{beforeSha,owner,ownerParents:parents??[],callee,memberCallee,argumentCount:1});
  if(sha256(source.slice(x.node.start,x.node.end))!==approved)throw Error('Reviewed Coser call hash mismatch: '+id);return x;
 };
 const byId=(a,id)=>{const x=a.find(v=>v.id===id);if(!x)throw Error('Unknown Coser anchor '+id);return x;};
 const text=n=>source.slice(n.start,n.end);
 const prop=(n,key)=>n?.type==='ObjectExpression'?n.properties.find(p=>p.type==='Property'&&!p.computed&&(p.key.name??p.key.value)===key):null;
 const id=(n,name)=>n?.type==='Identifier'&&(!name||n.name===name);
 const member=(n,obj,key)=>n?.type==='MemberExpression'&&!n.computed&&id(n.object,obj)&&(n.property.name??n.property.value)===key;
 const team=exact('coser-price-call',o.handleOwner,o.handleOwnerParents,'receiveTeamOnce',true);
 const old=exact('coser-old-proof-call',o.handleOwner,o.handleOwnerParents,'receiveWithDuoProofs',true);
 const recv=exact('coser-generic-call',o.handleOwner,o.handleOwnerParents,'receive',true);
 const native=exact('coser-bind-finance',o.nativeBindingsOwner,o.nativeBindingsOwnerParents,'bindContestFinance');
 const teamArg=team.node.arguments[0],oldArg=old.node.arguments[0],recvArg=recv.node.arguments[0],teamPrice=prop(teamArg,'priceRevision'),oldRefs=prop(oldArg,'initialRefs');
 const spread=teamArg?.properties?.find(p=>p.type==='SpreadElement'),oldSpread=oldArg?.properties?.find(p=>p.type==='SpreadElement');
 const receiver=team.node.callee.object,project=team.returnStatement?.argument?.callee;
 if(!id(receiver)||!id(project)||!id(recvArg,'binding')||!id(spread?.argument,'binding')||!id(oldSpread?.argument,'binding')||!member(teamPrice?.value,'p','priceRevision')||!id(oldRefs?.value,'duoInitialRefs')||
   !id(old.node.callee.object,receiver.name)||!id(recv.node.callee.object,receiver.name)||!id(old.returnStatement?.argument?.callee,project.name)||!id(recv.returnStatement?.argument?.callee,project.name))
  throw Error('Existing Coser receive/project arguments not exact reviewed shape');
 const test=team.branchStatement?.test,oldTest=old.branchStatement?.test;
 if(test?.type!=='LogicalExpression'||test.operator!=='||'||!id(test.left,'teamOnce')||test.right?.type!=='CallExpression'||!member(test.right.callee,'keys','includes')||test.right.arguments.length!==1||test.right.arguments[0].value!=='solo'||!member(oldTest,'duoInitialRefs','length')||
  !team.returnStatement||!old.returnStatement||!recv.returnStatement||team.branchStatement.end>old.branchStatement.start||old.branchStatement.end>recv.returnStatement.start)
  throw Error('Coser existing branch order/guard not exact reviewed shape');
 // Verify reviewed/identity declarations are visible in the exact handle lexical block;
 // no compiler-name guessing, no retrieving alternate identity from request fields.
 const names=opts.coserLocalBindings??{reviewed:'reviewed',identity:'identity'};
 function visible(name){
  if(!/^[A-Za-z_$][\w$]{0,159}$/.test(name??''))return false;
  for(const n of team.ancestors){
   if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type)&&n.params.some(p=>id(p,name)))return true;
   if(n.type==='BlockStatement'&&n.start<team.branchStatement.start&&n.end>team.branchStatement.end){
    for(const st of n.body){if(st.start>=team.branchStatement.start)break;if(st.type==='VariableDeclaration'&&st.declarations.some(d=>id(d.id,name)&&d.init))return true;}
   }
  }
  return false;
 }
 if(!visible(names.reviewed)||!visible(names.identity))throw Error('Existing staged reviewed and identity bindings not visible at actual Coser hook');
 const originalTeam=text(team.branchStatement);
 const hook=`if(!duoInitialRefs.length&&typeof ${receiver.name}.blAgreementSigningReceive==='function'){const __blResult=await ${receiver.name}.blAgreementSigningReceive({binding:${text(teamArg)},reviewed:${names.reviewed},memberToken:${names.identity}?.memberToken,selected:(${text(test)})?'team-once':'receive'});if(__blResult!==undefined){const __blProjected=${project.name}(__blResult);if(__blProjected?.body?.ok&&Array.isArray(__blResult.agreementSigning))__blProjected.body.agreementSigning=__blResult.agreementSigning;return __blProjected;}}\n `;
 const hookEdit=byId(base.replacements,'coser-compiled-after-protected-stage');hookEdit.anchor=originalTeam;hookEdit.edit={mode:'insert-before',text:hook};
 // The finance binding argument and returned spread are shape-pinned. Existing finance config,
 // pricing, resolver and object properties are copied byte-for-byte.
 const config=native.node.arguments[0],ret=native.returnStatement?.argument;
 const env=prop(config,'env')?.value,db=prop(config,'dbRpc')?.value,spreadNative=ret?.properties?.find(p=>p.type==='SpreadElement'),fin=prop(ret,'contestFinance');
 if(!id(env,'env')||!id(db,'dbRpc2')||!id(spreadNative?.argument,'solo')||fin?.value!==native.node||!prop(config,'memberBinding')||!prop(config,'readTransferSnapshot')||ret.properties.length!==2)
  throw Error('Coser native binding config/return not exact reviewed shape');
 const last=ret.properties.at(-1),tail=source.slice(last.end,ret.end-1);
 if(!/^\s*,?\s*$/.test(tail)||source[ret.end-1]!=='}')throw Error('Unexpected native Coser returned object tail');
 const nativeEdit=byId(base.replacements,'coser-verified-native-dependency'),nativeRet=text(native.returnStatement);
 const relative=ret.end-1-native.returnStatement.start;
 nativeEdit.anchor=nativeRet;nativeEdit.edit={mode:'replace',text:nativeRet.slice(0,relative)+(tail.includes(',')?'':',')+`blAgreementSigningReceive:__blMakeCoserReceive(${env.name},{dbRpc:${db.name},verifyMemberSessionToken,readPublicSettings:${spreadNative.argument.name}.readPublicSettings.bind(${spreadNative.argument.name}),build:__blBuild})`+nativeRet.slice(relative)};
 byId(base.retainedAnchors,'coser-original-priced-branch').anchor=originalTeam;
 byId(base.retainedAnchors,'coser-old-protected-branch').anchor=text(old.returnStatement);
 byId(base.retainedAnchors,'coser-generic-receive').anchor=text(recv.returnStatement);
 // Actual compiler aliases the RPC helper. Entire candidateTeamOnceBindings (both), and
 // withContestPricingBindings must be protected separately; retain exact RPC literal per owner.
 for(const x of base.retainedAnchors){if(x.id==='coser-paid-price-rpc')x.anchor="'coser_priced_receive'";if(x.id.startsWith('coser-original-wire-rpc')||x.id.startsWith('coser-other-wire-rpc-'))x.anchor="'coser_wire_team_once_submit'";}
 for(const n of ['candidateTeamOnceBindings','candidateTeamOnceBindings2','withContestPricingBindings'])if(!opts.protectedOwners?.includes(n))throw Error('Full original Coser binding must be byte-protected: '+n);
 return base;
}
export function fullActiveRecipe(source,opts){
 if(opts.fixturePreview!==true&&(!opts.coserOwners||!opts.coserOwners.wireOwnerParents?.length||!opts.coserOwners.retainedOtherWireParents?.length))throw Error('Explicit exact-source Coser owner names and both distinct wire parent chains are required');
 if(opts.fixturePreview!==true){const chains=[opts.coserOwners.wireOwnerParents,...opts.coserOwners.retainedOtherWireParents];if(chains.some(c=>!Array.isArray(c)||!c.length)||new Set(chains.map(c=>JSON.stringify(c))).size!==chains.length)throw Error('Distinct wire parent chain per retained RPC required');}
 const spec=nativeRecipe(source,opts),coser=opts.coserCallAnchors?exactCoserRecipe(source,opts):coserRecipe(opts.coserOwners);
 return {...spec,replacements:[...spec.replacements,...coser.replacements],retainedAnchors:[...spec.retainedAnchors,...coser.retainedAnchors]};
}
export function inspectFullActiveRecipe(source,opts){
 const spec=fullActiveRecipe(source,opts);
 return inspectActiveBundle(source,{beforeSha:spec.beforeSha,anchors:[...spec.replacements,...spec.retainedAnchors],preserveOwners:spec.preserveOwners,ownerWrapperCallees:spec.ownerWrapperCallees});
}
export function composeFullActiveCandidate(source,opts){
 const spec=fullActiveRecipe(source,opts);
 // Exact reviewed output required when caller explicitly requests verification. No partial fallback.
 return patchActiveBundle(source,{...spec,afterSha:opts.afterSha,requireReviewedOutput:opts.requireReviewedOutput===true});
}
