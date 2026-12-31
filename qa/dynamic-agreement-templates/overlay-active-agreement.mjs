import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const acorn=require(process.env.ACORN_PATH||'acorn');
assert.equal(acorn.version,'8.15.0','parser version');
const sha=s=>createHash('sha256').update(s).digest('hex');
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const parse=s=>acorn.parse(s,{ecmaVersion:'latest',sourceType:'module'});
let liveStep='INPUT', safeTenantDiagnostic=null,safeSessionDiagnostic=null;
const at=id=>{liveStep=id;};
const activeHash='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165';
function walk(n,f,p=[]){if(!n?.type)return;f(n,p);for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(x=>walk(x,f,[...p,n]));else if(v&&typeof v==='object')walk(v,f,[...p,n]);}}
const all=(t,p)=>{const a=[];walk(t,(n,ps)=>{if(p(n,ps))a.push({n,ps});});return a;};
function one(t,p,name){const a=all(t,p);assert.equal(a.length,1,name+': '+a.length);return a[0];}
const functionRef=(t,name)=>one(t,n=>(n.type==='FunctionDeclaration'||n.type==='VariableDeclarator')&&n.id?.name===name,name);
function body(f){let n=f.n.type==='FunctionDeclaration'?f.n:f.n.init;if(n?.type==='CallExpression'&&n.callee?.name==='__name'){assert.equal(n.arguments.length,2);assert.equal(n.arguments[1]?.value,f.n.id.name);n=n.arguments[0];}assert.ok(n?.async&&n.body?.type==='BlockStatement','unsupported declaration');return n.body;}
function normal(n){if(Array.isArray(n))return n.map(normal);if(!n||typeof n!=='object')return n;return Object.fromEntries(Object.entries(n).filter(([k])=>!['start','end','loc','range','raw'].includes(k)).map(([k,v])=>[k,normal(v)]));}
const same=(a,b,l)=>assert.deepEqual(normal(a),normal(b),l);
const lit=(n,v)=>n?.type==='Literal'&&n.value===v;
const snippet=(s,n)=>s.slice(n.start,n.end);
function verifyRetained(a,edits){
 const protectedRanges=[];
 function add(n,label){protectedRanges.push({n,label});}
 const functions=['collectFoodSafetyProof','collectStallCategoryDetails','collectStallDisplayPhoto','foodSafetyType','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos','hGetFoodSafetyProof','hGetStallDisplayPhoto','littleBossFoodCategoryError','fengleTruckScoped','truckCm','foodSafetyScoped','saveStallDisplayPhoto','cleanupUnlinkedStallPhoto'];
 at('FOOD_TRUCK_CATEGORY_PRESERVATION');
 for(const name of functions){const f=functionRef(a,name);add(f.n,name);}
 for(const name of ['getFoodSafetyProof','getStallDisplayPhoto'])add(one(a,n=>n.type==='SwitchCase'&&lit(n.test,name),name+' route').n,name);
 // The release gate uses foodSafetyProof at every scoped API. Protect all existing flag/property references
 // and invocations that wire the named feature functions into wider registration/route functions.
 const proof=all(a,n=>(n.type==='MemberExpression'&&(n.property?.name==='foodSafetyProof'||n.property?.value==='foodSafetyProof'))||(n.type==='Property'&&(n.key?.name==='foodSafetyProof'||n.key?.value==='foodSafetyProof')));
 assert.ok(proof.length>0,'food gate absent');for(const {n} of proof)add(n,'food gate');
 for(const {n} of all(a,n=>n.type==='CallExpression'&&functions.includes(n.callee?.name)))add(n,'food/truck/category call');
 at('CLEANUP_PRESERVATION');
 add(functionRef(a,'hSafeDuplicateMemberCleanup').n,'member cleanup function');
 for(const name of ['adminPreviewSafeMemberCleanup','adminRemoveSafeDuplicateMember'])add(one(a,n=>n.type==='SwitchCase'&&lit(n.test,name),name+' route').n,name);
 at('PAYMENT_PRESERVATION');
 const actions={'submitPayment':'hSubmitPayment','submitPaymentBatch':'hSubmitPaymentBatch','confirmPayment':'hConfirmPayment','sendPaymentReminder':'hSendPaymentReminder','undoPaymentReport':'hUndoPaymentReport','createLinePayOrder':'hCreateLinePayOrder','createEcpayOrder':'hCreateEcpayOrder'};
 for(const [name,handler] of Object.entries(actions)){add(functionRef(a,handler).n,handler);add(one(a,n=>n.type==='SwitchCase'&&lit(n.test,name),name+' route').n,name);}
 at('GENERIC_MAIL_PRESERVATION');
 const mailFunctions=["vendorEmailNoStore","vendorEmailError","vendorEmailId","vendorEmailRecipient","vendorEmailDraft","vendorEmailEscape","vendorEmailB64","vendorEmailUnB64","vendorEmailMacKey","vendorEmailIssue","vendorEmailRead","vendorEmailContext","hPreviewVendorRegistrationEmail","vendorEmailAttemptWhere","vendorEmailAttemptResponse","vendorEmailSendProvider","hSendVendorRegistrationEmail"];
 for(const name of mailFunctions)add(functionRef(a,name).n,name);
 for(const name of ['VENDOR_EMAIL_LEDGER','VENDOR_EMAIL_PREVIEW_TTL_MS','VENDOR_EMAIL_UTF8'])add(one(a,n=>n.type==='VariableDeclarator'&&n.id?.name===name,name).n,name);
 for(const name of ['previewVendorRegistrationEmail','sendVendorRegistrationEmail'])add(one(a,n=>n.type==='SwitchCase'&&lit(n.test,name),name+' route').n,name);
 at('NATIVE_COSER_DATES_EXPORT_PRESERVATION');
 const nativeNames=["__blNativeCoserEnabled","__blNativeCoserDateEnabled","__blNativeCoserReadDates","__blNativeCoserDateProjection","__blNativeCoserAssign","nativeCoserMapping","hNativeCoserGenericReview","hNativeCoserOnsite","sendCoserNativeReviewNotice","__coserSecureFullExportWorker","projectFullSnapshot","wireCoserStaffStaging2","candidateRpcBindings2","bindContestFinance","nativeContestFinance","safeRows2","ownMine2","hApproveReg","hUpdateRegStatus","hAdminCancelReg","hBatchUpdateStatus","hOnsiteMark","hCheckin","_formatAdminRegistration","_regDeposit","_regFinanceAmounts","_equipmentMapFromRegs","_buildAdminSessionRow","hGetSessionEquipmentDetails","hDownloadSession","_effectiveEquipmentMapForReg","hOnsiteRegs","formatOnsiteReg"];
 for(const name of nativeNames)add(functionRef(a,name).n,name);
 // Preserve each feature gate and exact RPC callsite as well; the default export wrapper itself is protected above.
 const gates=['COSER_NATIVE_REGISTRATION_READY','COSER_NATIVE_DATE_READY','COSER_FULL_EXPORT_READY'];
 for(const name of gates){const matches=all(a,n=>n.type==='MemberExpression'&&(n.property?.name===name||n.property?.value===name));assert.ok(matches.length>0);for(const {n} of matches)add(n,name);}
 for(const {n} of all(a,n=>n.type==='CallExpression'&&nativeNames.includes(n.callee?.name)))add(n,'native coser call');
 at('RETAINED_RANGE_OVERLAP');
 assert.ok(protectedRanges.length>=90);
 for(const {n,label} of protectedRanges)assert.ok(edits.every(e=>e.end<=n.start||e.start>=n.end),'protected overlap '+label);
 return protectedRanges.length;
}
function plan(source,reference,candidate,{live=false,onEdits=null}={}){
 at('REFERENCE_PIN');assert.equal(gitBlob(reference),'8e7d23a56a3a33f51d929d5e09b7bb236ca551a3','tracked source');
 at('CANDIDATE_PIN');assert.equal(gitBlob(candidate),'f99aa7056a81053049d376520cac20eb4c9c1e3e','reviewed candidate');
 at('ACTIVE_SHA');if(live)assert.equal(sha(source),activeHash,'active source fingerprint');
 at('PARSE_INPUTS');const a=parse(source),r=parse(reference),c=parse(candidate),edits=[];
 const replace=(n,text,name)=>edits.push({start:n.start,end:n.end,old:snippet(source,n),text,name});
 const insert=(i,text,name)=>replace({start:i,end:i},text,name);
 const fn=(t,n)=>body(functionRef(t,n));
 const matched=(t,p,n)=>one(t,p,n).n;
 at('TEMPLATE_LIST_ANCHOR');const fget=functionRef(a,'hGetAgreementTemplate'), fcreate=functionRef(c,'hCreateAgreementTemplate');
 // Only patch the reviewed allocation/return tail. Existing read and all pre-read role checks remain byte-identical.
 const ab=body(fget), rb=fn(r,'hGetAgreementTemplate'), cb=fn(c,'hGetAgreementTemplate');
 const aliases=new Map();
 function safeIdentifier(n,ps){const p=ps.at(-1);if(!p)return true;
  if((p.type==='MemberExpression'||p.type==='PropertyDefinition'||p.type==='MethodDefinition')&&p.property===n&&!p.computed)return false;
  if(p.type==='Property'&&(p.key===n&&!p.computed||p.shorthand))return false;
  if(['LabeledStatement','BreakStatement','ContinueStatement','ImportSpecifier','ExportSpecifier','ObjectPattern','ArrayPattern','RestElement'].includes(p.type))return false;
  return true;
 }
 function declIn(b,name,allowSuffix=false,allowNonReferenceNames=false){
  const matches=b.body.filter(n=>n.type==='VariableDeclaration'&&n.declarations.length===1&&(n.declarations[0].id?.name===name||(allowSuffix&&new RegExp('^'+name+'[0-9]+$').test(n.declarations[0].id?.name||''))));
  assert.equal(matches.length,1,name+' declaration not unique');
  const d=matches[0],actual=d.declarations[0].id.name;
  if(actual!==name){assert.equal(all(b,(n,ps)=>{if(n.type!=='Identifier'||n.name!==name)return false;const p=ps.at(-1);if(allowNonReferenceNames&&((p?.type==='MemberExpression'&&p.property===n&&!p.computed)||(p?.type==='Property'&&p.key===n&&!p.computed&&!p.shorthand)))return false;return true;}).length,0,'base identifier collision');aliases.set(actual,name);}
  return d;
 }
 function normalizedLocal(n){
  const copy=structuredClone(n);walk(copy,(x,ps)=>{if(x.type==='Identifier'&&aliases.has(x.name)){assert.ok(safeIdentifier(x,ps),'ambiguous mapped reference');x.name=aliases.get(x.name);}});return copy;
 }
 function sameLocal(n,o,l){same(normalizedLocal(n),o,l);}
 function localKindEquivalent(active,known,scope,name,{skipInitializer=false,strictScope=false}={}){
  if(!skipInitializer)sameLocal(active.declarations[0],known.declarations[0],name+' binding');
  const actual=active.declarations[0].id.name;
  if(active.kind!==known.kind)assert.ok(known.kind==='const'&&active.kind==='var','only compiler const to var for one proven local');
  if(!strictScope&&actual===name&&active.kind===known.kind)return;
  const binding=active.declarations[0].id;
  const definitions=all(scope,n=>(n.type==='VariableDeclarator'||n.type==='FunctionDeclaration'||n.type==='ClassDeclaration')&&all(n.id||{},x=>x.type==='Identifier'&&x.name===actual).length>0);
  assert.equal(definitions.length,1);
  assert.equal(all(scope,n=>n.type==='Identifier'&&n.name===actual&&n!==binding&&n.start<active.end).length,0);
  assert.equal(all(scope,n=>(n.type==='AssignmentExpression'||n.type==='UpdateExpression'||n.type==='ForInStatement'||n.type==='ForOfStatement')&&all(n.left||n.argument||{},x=>x.type==='Identifier'&&x.name===actual).length>0&&!(n.type==='AssignmentExpression'&&n.left.type==='MemberExpression'&&n.left.object?.name===actual)).length,0);
  assert.equal(all(scope,n=>['FunctionExpression','ArrowFunctionExpression','FunctionDeclaration'].includes(n.type)&&n.params.some(p=>all(p,x=>x.type==='Identifier'&&x.name===actual).length>0)).length,0);
  assert.equal(all(scope,n=>n.type==='CatchClause'&&all(n.param||{},x=>x.type==='Identifier'&&x.name===actual).length>0).length,0);
  assert.equal(all(scope,(n,ps)=>n.type==='Identifier'&&n.name===actual&&!safeIdentifier(n,ps)).length,0);
 }
 function candidateMapped(nodes,names=['TENANT','rows']){
  const start=nodes[0].start,end=nodes.at(-1).end;
  const refs=new Map([...aliases].filter(([,name])=>names.includes(name)).map(([a,b])=>[b,a]));let out=candidate.slice(start,end), edits=[];
  for(const n of nodes)walk(n,(x,ps)=>{if(x.type==='Identifier'&&refs.has(x.name)){assert.ok(safeIdentifier(x,ps),'ambiguous inserted reference');edits.push({a:x.start-start,b:x.end-start,s:refs.get(x.name)});}});
  edits.sort((a,b)=>b.a-a.a);for(const e of edits)out=out.slice(0,e.a)+e.s+out.slice(e.b);return out;
 }
 at('TEMPLATE_TENANT_BINDING');
 // Diagnostics use only fixed predicates, booleans and small bounded AST enums. Never serialize AST or source.
 function tenantDiagnostic(active,known){
  const top=active.body.filter(n=>n.type==='VariableDeclaration');
  const bindings=top.flatMap(n=>n.declarations.map(d=>({declaration:n,d})));
  const exact=bindings.filter(x=>x.d.id?.type==='Identifier'&&x.d.id.name==='TENANT');
  const suffixed=bindings.filter(x=>x.d.id?.type==='Identifier'&&/^TENANT[0-9]+$/.test(x.d.id.name));
  const expected=known.body.filter(n=>n.type==='VariableDeclaration').flatMap(n=>n.declarations).filter(n=>n.id?.name==='TENANT');
  const candidate=exact.length===1?exact[0]:exact.length===0&&suffixed.length===1?suffixed[0]:null;
  const init=candidate?.d.init;
  const isEnum=(v,opts)=>opts.includes(v)?v:'other';
  const count=n=>Math.min(n,10);
  const property=(name)=>all(init||{},n=>n.type==='MemberExpression'&&n.object?.type==='Identifier'&&n.object.name==='p'&&((!n.computed&&n.property?.name===name)||(n.computed&&n.property?.value===name))).length>0;
  const equal=(x,y)=>!!x&&!!y&&JSON.stringify(normal(x))===JSON.stringify(normal(y));
  const direct=(name)=>!!init&&init.type==='MemberExpression'&&property(name);
  return {exactTopLevelCount:count(exact.length),numericSuffixTopLevelCount:count(suffixed.length),expectedTopLevelCount:count(expected.length),
   exactAnyScopeCount:count(all(active,n=>n.type==='VariableDeclarator'&&n.id?.name==='TENANT').length),
   numericSuffixAnyScopeCount:count(all(active,n=>n.type==='VariableDeclarator'&&/^TENANT[0-9]+$/.test(n.id?.name||'')).length),
   referenceInitializerKind:isEnum(expected[0]?.init?.type,['LogicalExpression','MemberExpression','CallExpression','ConditionalExpression','Identifier']),
   activeInitializerKind:isEnum(init?.type,['LogicalExpression','MemberExpression','CallExpression','ConditionalExpression','Identifier']),
   activeDeclarationKind:isEnum(candidate?.declaration.kind,['const','let','var']),
   initializerCanonicalEqual:equal(init,expected[0]?.init),
   declarationCanonicalEqual:equal(candidate?.d,expected[0]),
   directTrustedInternalTenant:direct('_tenantId'),containsTrustedInternalTenant:property('_tenantId'),
   containsTenantId:property('tenantId'),containsTenant:property('tenant'),containsSnakeTenantId:property('tenant_id'),
   containsGetTenantIdCall:all(init||{},n=>n.type==='CallExpression'&&n.callee?.name==='getTenantId').length>0,
   containsFallbackLogicalOr:all(init||{},n=>n.type==='LogicalExpression'&&['||','??'].includes(n.operator)).length>0,
   containsAndGuard:all(init||{},n=>n.type==='LogicalExpression'&&n.operator==='&&').length>0,
   directDeclarationOneBinding:candidate?.declaration?.declarations?.length===1,
   hasKnownAuthCall:all(active,n=>n.type==='CallExpression'&&['verifyStaff','authorizeAdminAction','loadFreshAdminAuthorization'].includes(n.callee?.name)).length>0};
 }
 if(live)safeTenantDiagnostic=tenantDiagnostic(ab,rb);
 const atenant=declIn(ab,'TENANT',true),rtenant=declIn(rb,'TENANT');localKindEquivalent(atenant,rtenant,ab,'TENANT');
 at('TEMPLATE_ROWS_BINDING');const ar=declIn(ab,'rows',true),rr=declIn(rb,'rows'),cr=declIn(cb,'rows');localKindEquivalent(ar,rr,ab,'rows');
 at('TEMPLATE_PREFIX_GUARDS'); const beforeRead=ab.body.slice(0,ab.body.indexOf(ar));
 assert.equal(beforeRead.filter(n=>n===atenant).length,1);
 assert.equal(beforeRead[0],atenant);
 // Existing guard must be a permission-checking conditional with an immediate return, never arbitrary extra statements.
 for(const n of beforeRead.slice(1)){
  assert.equal(n.type,'IfStatement');assert.equal(n.alternate,null);
  const ret=n.consequent.type==='BlockStatement'&&n.consequent.body.length===1?n.consequent.body[0]:n.consequent;
  assert.equal(ret.type,'ReturnStatement');
  assert.ok(all(n.test,x=>x.type==='CallExpression'&&['verifyStaff','authorizeAdminAction','loadFreshAdminAuthorization'].includes(x.callee?.name)).length>0);
 }
 const newRoleGuard=cb.body[cb.body.indexOf(cr)-1];assert.ok(newRoleGuard?.type==='IfStatement');
 const hasSameRoleGuard=beforeRead.some(n=>JSON.stringify(normal(normalizedLocal(n)))===JSON.stringify(normal(newRoleGuard)));
 if(!hasSameRoleGuard)insert(ar.start,candidateMapped([newRoleGuard])+'\n','template-role-guard');
 at('TEMPLATE_TAIL_SHAPE');const aaTail=ab.body.slice(ab.body.indexOf(ar)+1),rrTail=rb.body.slice(rb.body.indexOf(rr)+1),ccTail=cb.body.slice(cb.body.indexOf(cr)+1);
 assert.equal(aaTail.length,rrTail.length);assert.ok(aaTail.length>=2&&ccTail.length>=2);
 at('TEMPLATE_TAIL_SEMANTICS');
 for(let i=0;i<aaTail.length;i++){
  const n=aaTail[i],o=rrTail[i];
  at(['TEMPLATE_TAIL_SLOT_MAP','TEMPLATE_TAIL_ROWS_LOOP','TEMPLATE_TAIL_RESULT','TEMPLATE_TAIL_RETURN'][i]||'TEMPLATE_TAIL_SEMANTICS');
  if(n.type==='VariableDeclaration'&&o.type==='VariableDeclaration'&&n.declarations.length===1&&o.declarations.length===1&&['slotMap','result'].includes(o.declarations[0].id?.name))localKindEquivalent(n,o,ab,o.declarations[0].id.name);
  else sameLocal(n,o,'reviewed allocation statement');
 }
 const range={start:aaTail[0].start,end:aaTail.at(-1).end};replace(range,candidateMapped(ccTail),'template-list-tail');
 at('TEMPLATE_CREATE_COLLISION');assert.equal(all(a,n=>(n.type==='VariableDeclarator'||n.type==='FunctionDeclaration')&&n.id?.name==='hCreateAgreementTemplate').length,0);
 // Input variable wrapper is accepted only with an ordinary declaration/body; source must preserve lexical function bindings.
 at('TEMPLATE_CREATE_INSERTION');const afterGet=fget.n.type==='VariableDeclarator'?fget.ps.at(-1):fget.n;
 assert.ok(['VariableDeclaration','FunctionDeclaration'].includes(afterGet.type));insert(afterGet.end,'\n'+snippet(candidate,fcreate.n)+'\n','template-create');
 at('TENANT_OWNER_SET');const owner=matched(a,n=>n.type==='VariableDeclarator'&&n.id?.name==='TENANT_OWNER_ACTIONS','owner actions');
 assert.equal(owner.init?.type,'NewExpression');assert.equal(owner.init.callee.name,'Set');
 const opts=owner.init.arguments[0];assert.equal(opts.type,'ArrayExpression');assert.ok(!opts.elements.some(n=>lit(n,'createAgreementTemplate')));
 at('TENANT_OWNER_INSERTION');const ownerSave=matched(opts,n=>lit(n,'saveAgreementTemplate'),'owner existing save');insert(ownerSave.end,', "createAgreementTemplate"','owner-create');
 at('POST_SAVE_CASE');const rs=t=>matched(fn(t,'routePost'),n=>n.type==='SwitchCase'&&lit(n.test,'saveAgreementTemplate'),'save dispatcher');
 at('POST_SAVE_SEMANTICS');same(rs(a),rs(r),'existing save case'); const createCase=matched(fn(c,'routePost'),n=>n.type==='SwitchCase'&&lit(n.test,'createAgreementTemplate'),'create dispatcher');
 insert(rs(a).start,snippet(candidate,createCase)+'\n','create-dispatch');
 at('LEGACY_SLOT_ANCHOR');const slot=t=>matched(fn(t,'hSaveAgreementTemplate'),n=>n.type==='VariableDeclarator'&&n.id?.name==='slot','slot variable');
 at('LEGACY_SLOT_SEMANTICS');same(slot(a).init,slot(r).init,'existing slot default');replace(slot(a).init,snippet(candidate,slot(c).init),'legacy-slot-expr');
 at('LEGACY_GUARD_ANCHOR');const slotGuard=t=>matched(fn(t,'hSaveAgreementTemplate'),n=>n.type==='IfStatement'&&all(n.test,x=>x.type==='Identifier'&&x.name==='slot').length>=2,'slot validation');
 at('LEGACY_GUARD_SEMANTICS');same(slotGuard(a),slotGuard(r),'existing slot guard');replace(slotGuard(a),snippet(candidate,slotGuard(c)),'legacy-slot-guard');
 at('LEGACY_FEATURE_GUARD');const enabled=t=>matched(fn(t,'hSaveAgreementTemplate'),n=>n.type==='IfStatement'&&all(n.test,x=>x.type==='MemberExpression'&&x.property?.name==='AGREEMENT_TEMPLATE_V2_ENABLED').length===1,'save flag guard');
 at('LEGACY_INSERTION');const slotDecl=one(fn(a,'hSaveAgreementTemplate'),n=>n.type==='VariableDeclaration'&&n.declarations.some(x=>x.id?.name==='slot'),'slot decl').n;
 insert(slotDecl.start,snippet(candidate,enabled(c))+'\n','legacy-write-protection');
 at('SESSION_WRITE_ANCHOR');const write=t=>matched(fn(t,'hUpdateSession'),n=>n.type==='ExpressionStatement'&&n.expression?.type==='AwaitExpression'&&n.expression.argument?.callee?.name==='dbUpdate'&&lit(n.expression.argument.arguments[1],'sessions'),'session write');
 const sb=fn(a,'hUpdateSession'), sr=fn(r,'hUpdateSession'), aw=write(a), rw=write(r);
 function signature(t){let f=functionRef(t,'hUpdateSession').n;f=f.type==='VariableDeclarator'?f.init:f;if(f.type==='CallExpression'&&f.callee?.name==='__name')f=f.arguments[0];return f.params;}
 same(signature(a),signature(r),'session parameter bindings');
 at('SESSION_LOCAL_BINDINGS');aliases.clear();
 const sessionTenant=declIn(sb,'TENANT',true), refSessionTenant=declIn(sr,'TENANT'), sessionPatch=declIn(sb,'patch',true), refSessionPatch=declIn(sr,'patch');
 const sessionBinding=(d)=>d.declarations[0].id.name;
 // Safe bounded diagnostics: no source, names, values, or raw trees.
 if(live)safeSessionDiagnostic={
  writeTopLevel:sb.body.includes(aw), writeArgCount:Math.min(aw.expression.argument.arguments.length,10),
  tenantSuffixed:sessionBinding(sessionTenant)!=='TENANT',patchSuffixed:sessionBinding(sessionPatch)!=='patch',
  tenantInitEqual:JSON.stringify(normal(normalizedLocal(sessionTenant.declarations[0].init)))===JSON.stringify(normal(refSessionTenant.declarations[0].init)),
  patchInitKind:sessionPatch.declarations[0].init?.type==='ObjectExpression'?'ObjectExpression':'other',
  patchInitEqual:JSON.stringify(normal(normalizedLocal(sessionPatch.declarations[0].init)))===JSON.stringify(normal(refSessionPatch.declarations[0].init)),
  writeArgMatches:rw.expression.argument.arguments.map((n,i)=>JSON.stringify(normal(normalizedLocal(aw.expression.argument.arguments[i])))===JSON.stringify(normal(n)))
 };
 at('SESSION_LOCAL_INITIALIZERS');
 localKindEquivalent(sessionTenant,refSessionTenant,sb,'TENANT',{strictScope:true});
 // Other existing session settings may have been added to the deployed initializer. Never rewrite its object.
 // Prove only the agreement fields whose semantics the inserted guard depends on, plus immutable query identity.
 const requiredAgreementKeys=['agreement_required','agreement_title','agreement_content','agreement_version','agreement_updated_at'];
 function patchShape(d){
  const init=d.declarations[0].init;
  const props=init?.type==='ObjectExpression'?init.properties:[];
  const key=x=>x?.key?.type==='Identifier'?x.key.name:x?.key?.type==='Literal'&&typeof x.key.value==='string'?x.key.value:null;
  const valid=props.every(p=>p.type==='Property'&&!p.computed&&p.kind==='init'&&!p.method&&!p.shorthand&&key(p)!==null);
  const map=new Map(props.map(p=>[key(p),p]));
  return {valid:init?.type==='ObjectExpression'&&valid,unique:map.size===props.length,map,identityAbsent:!map.has('id')&&!map.has('tenant_id')&&!map.has('__proto__')};
 }
 const ap=patchShape(sessionPatch),rp=patchShape(refSessionPatch);
 function agreementEqual(k){const a=ap.map.get(k),r=rp.map.get(k);return !!a&&!!r&&JSON.stringify(normal(normalizedLocal(a.value)))===JSON.stringify(normal(r.value));}
 if(live)Object.assign(safeSessionDiagnostic,{staticPatchProperties:ap.valid,uniquePatchKeys:ap.unique,patchIdentityAbsent:ap.identityAbsent,knownAgreementKeysPresent:requiredAgreementKeys.map(k=>ap.map.has(k)),knownAgreementValuesEqual:requiredAgreementKeys.map(agreementEqual)});
 at('SESSION_PATCH_SHAPE');assert.ok(ap.valid&&rp.valid&&ap.unique&&rp.unique&&ap.identityAbsent&&rp.identityAbsent);
 at('SESSION_AGREEMENT_FIELDS');assert.ok(requiredAgreementKeys.every(agreementEqual));
 at('SESSION_PATCH_BINDING_SCOPE');localKindEquivalent(sessionPatch,refSessionPatch,sb,'patch',{skipInitializer:true,strictScope:true});
 at('SESSION_WRITE_SEMANTICS');sameLocal(aw,rw,'session write');
 // Both bindings and authorization must precede the unique direct sessions write.
 at('SESSION_AUTHORIZATION');assert.ok(sb.body.includes(aw)&&sessionTenant.start<sessionPatch.start&&sessionPatch.start<aw.start);
 const authRef=sr.body[sr.body.indexOf(refSessionTenant)+1];
 assert.equal(authRef.type,'IfStatement');
 const authActive=sb.body[sb.body.indexOf(sessionTenant)+1];
 sameLocal(authActive,authRef,'existing sessions authorization');
 assert.ok(authActive.end<sessionPatch.start);
 const snap=matched(fn(c,'hUpdateSession'),n=>n.type==='IfStatement'&&all(n.test,x=>x.type==='MemberExpression'&&x.property?.name==='AGREEMENT_TEMPLATE_V2_ENABLED').length===1,'snapshot guard');
 at('SESSION_SNAPSHOT_INSERTION');insert(aw.start,candidateMapped([snap],['TENANT','patch'])+'\n','snapshot');
 at('PUBLIC_FALLBACK_ANCHOR');const fallback=t=>matched(fn(t,'hGetSessionAgreement'),n=>n.type==='CallExpression'&&n.callee?.property?.name==='find','public fallback');
 // The previous finder ignored an explicitly stored session contract when its content was absent.
 // Replace only that reviewed direct declaration, preserve the scoped read, existing session fields and all unrelated response code.
 aliases.clear();const af=fn(a,'hGetSessionAgreement'),rf=fn(r,'hGetSessionAgreement'),cf=fn(c,'hGetSessionAgreement');
 at('PUBLIC_FALLBACK_BINDINGS');
 for(const name of ['TENANT','id','rows','s']){at('PUBLIC_FALLBACK_BINDING_'+name.toUpperCase());const x=declIn(af,name,true,true),y=declIn(rf,name);localKindEquivalent(x,y,af,name);}
 const tryBlock=(t,found)=>matched(fn(t,'hGetSessionAgreement'),n=>n.type==='TryStatement'&&n.block.start<found.start&&n.block.end>found.end,'public fallback try').block;
 const ablock=tryBlock(a,fallback(a)),rblock=tryBlock(r,fallback(r)),cblock=tryBlock(c,fallback(c));
 for(const name of ['templates','t']){at('PUBLIC_FALLBACK_BINDING_'+name.toUpperCase());const x=declIn(ablock,name,true,true),y=declIn(rblock,name);localKindEquivalent(x,y,af,name);}
 at('PUBLIC_FALLBACK_SEMANTICS');
 const oldDecl=declIn(ablock,'t',true),refDecl=declIn(rblock,'t');
 sameLocal(oldDecl.declarations[0],refDecl.declarations[0],'reviewed finder statement');
 assert.ok(oldDecl.declarations[0].init.type==='LogicalExpression');
 for(const name of ['storedVersion','storedTitle','explicitSelection','matched'])assert.equal(all(af,n=>n.type==='Identifier'&&n.name===name).length,0,'selected resolver local collision');
 const begin=cblock.body.findIndex(n=>n.type==='VariableDeclaration'&&n.declarations[0]?.id?.name==='storedVersion');
 const end=cblock.body.findIndex(n=>n.type==='IfStatement'&&n.test?.name==='explicitSelection');
 assert.ok(begin>=0&&end===begin+4);
 const selected=cblock.body.slice(begin,end+1);
 assert.ok(selected.at(-1).alternate?.type==='BlockStatement');
 replace(oldDecl,candidateMapped(selected,['s','templates','t']),'public-fallback');
 at('CLEANUP_PRESERVATION');if(live)verifyRetained(a,edits);
 at('EDIT_ORDER');edits.sort((x,y)=>x.start-y.start||x.end-y.end);
 let out='',cursor=0;const reverse=[];
 for(const e of edits){assert.ok(e.start>=cursor,'overlap '+e.name);out+=source.slice(cursor,e.start);const x=out.length;out+=e.text;reverse.push({a:x,b:x+e.text.length,old:e.old});cursor=e.end;}
 out+=source.slice(cursor);let restored=out;for(const e of [...reverse].reverse())restored=restored.slice(0,e.a)+e.old+restored.slice(e.b);
 at('BYTE_EXACT_REVERSE');assert.equal(restored,source,'exact reverse');at('OUTPUT_PARSE');parse(out);
 if(onEdits!==null){assert.equal(typeof onEdits,'function');onEdits(edits.map(e=>({...e})));}
 return {out,edits:edits.map(e=>e.name),inputHash:sha(source),outputHash:sha(out),reversible:true};
}
export {plan,verifyRetained};
const args=process.argv.slice(2);
if(args[0]==='--live'){
 try{
 at('INPUT');const [_,input,before,after,output]=args;assert.ok(input&&before&&after&&output);assert.notEqual(path.resolve(input),path.resolve(output));
 at('SOURCE_READ');const bytes=fs.readFileSync(input);const text=bytes.toString('utf8');assert.ok(Buffer.from(text).equals(bytes));
 const {out,...meta}=plan(text,fs.readFileSync(before,'utf8'),fs.readFileSync(after,'utf8'),{live:true});
 at('OUTPUT_WRITE');fs.writeFileSync(output,out,{flag:'wx'});console.log(JSON.stringify(meta));
 }catch{console.error('ACTIVE_OVERLAY_REJECTED:'+liveStep);if(liveStep==='TEMPLATE_TENANT_BINDING'&&safeTenantDiagnostic)console.error('TEMPLATE_TENANT_DIAGNOSTIC:'+JSON.stringify(safeTenantDiagnostic));if(liveStep.startsWith('SESSION_')&&safeSessionDiagnostic)console.error('SESSION_WRITE_DIAGNOSTIC:'+JSON.stringify(safeSessionDiagnostic));process.exitCode=1;}
}
