// Isolated generic held state overlay. Exact archived source; fail-closed AST anchors; no I/O.
import {parse} from 'acorn';import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex'),opts={ecmaVersion:'latest',sourceType:'module'};
const BASE='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165';
const key=n=>n?.name??(typeof n?.value==='string'?n.value:null),id=n=>n?.type==='Identifier'?n.name:null;
const cal=n=>key(n?.callee?.property)??id(n?.callee);
function walk(n,fn,p=null){if(!n||typeof n.type!=='string')return;fn(n,p);for(const [k,v] of Object.entries(n)){if(k==='start'||k==='end')continue;if(Array.isArray(v))v.forEach(x=>walk(x,fn,n));else if(v&&typeof v==='object')walk(v,fn,n);}}
const one=(arr,label)=>{if(arr.length!==1)throw Error('GENERIC_HELD_UNIQUE_'+label+'_'+arr.length);return arr[0];};
function nodes(n,test){const a=[];walk(n,(x,p)=>{if(test(x,p))a.push({n:x,p});});return a;}
const props=n=>n?.type==='ObjectExpression'?n.properties.map(x=>key(x.key)).filter(Boolean):[];
const has=(n,...ks)=>ks.every(k=>props(n).includes(k));
const marker='final_submission_pending';
const msg='請先完成合約簽署及正式送出';
export function genericHeldEdits(source,{onEdits=null,fixture=false}={}){
 if(!fixture&&sha(source)!==BASE)throw Error('GENERIC_HELD_SOURCE_PIN');const ast=parse(source,opts),edits=[];
 const fn=name=>one(nodes(ast,(n,p)=>['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type)&&(id(n.id)||id(p?.id))===name),name).n;
 const push=(label,start,end,replacement)=>edits.push({label,start,end,original:source.slice(start,end),replacement});
 const insert=(label,start,text)=>push(label,start,start,text);
 const replace=(label,n,text)=>push(label,n.start,n.end,text);
 const param=(f,i)=>{const a=id(f.params[i]);if(!a)throw Error('GENERIC_HELD_PARAM');return a;};
 const atBody=(label,owner,arg,body)=>{const f=fn(owner),v=param(f,arg);insert(label,f.body.start+1,body(v));};
 const deny=v=>`if(${v}?.${marker}===true)return jsonErr('${msg}');\n`;
 const throwDeny=v=>`if(${v}?.${marker}===true)throw Error('${msg}');\n`;
 // Existing auth and row lookup retained byte-for-byte. Insert after verified owner at the unique registration binding.
 for(const owner of ['hActivityCreditCheckout','hMarkPaymentScreenshot','hPreviewRegistrationResolution']){
  const f=fn(owner),m=one(nodes(f.body,(n,p)=>n.type==='VariableDeclarator'&&/^reg\d*$/.test(id(n.id)||'')&&n.init?.type==='MemberExpression'&&n.init.computed&&n.init.property?.value===0&&id(n.init.object)&&p?.type==='VariableDeclaration'),owner+'_row');
  const first=m.p.declarations[0]===m.n;if(!first)throw Error('GENERIC_HELD_ROW_ORDER_'+owner);
  insert('held-pre-provider-'+owner,m.p.start,deny(source.slice(m.n.init.start,m.n.init.end)));
 }
 // Exact existing authorized manual flow: operator attests actual applicant consent, never a member signature.
 {const preview=fn('hAdminPreviewRegistration'),env=param(preview,0),body=param(preview,1),m=one(nodes(preview.body,(n,p)=>n.type==='VariableDeclarator'&&n.init?.type==='AwaitExpression'&&cal(n.init.argument)==='_adminManualPreview'&&p?.type==='VariableDeclaration'),'manual-public-preview');
 const local=id(m.n.id);if(!local)throw Error('GENERIC_HELD_MANUAL_PREVIEW_BINDING');
 insert('manual-consent-preview-plan',m.p.end,`\nconst __blManualPlan=await __blPlanManualConsent(${env},${body},${local}.ses,{hGetSessionAgreement,loadFreshAdminAuthorization,_authAllowsSession});\n`);
 const obj=one(nodes(preview.body,n=>n.type==='ObjectExpression'&&has(n,'fee','deposit','equipment','addon','total')),'manual-preview-output').n;
 insert('manual-consent-preview-output',obj.start+1,'...__blManualConsentPreview(__blManualPlan),');
 const f=fn('hAdminCreateRegistration'),e=param(f,0),q=param(f,1);insert('manual-consent-evidence-binding',f.body.start+1,'let __blManualPlan=null,__blManualEvidence=null;\n');const a=one(nodes(f.body,n=>n.type==='TryStatement'&&nodes(n.block,x=>x.type==='AssignmentExpression'&&x.right?.type==='AwaitExpression'&&cal(x.right.argument)==='_adminManualPreview').length===1),'manual-submit-preview');
 const assignment=one(nodes(a.n.block,(x,parent)=>x.type==='AssignmentExpression'&&x.right?.type==='AwaitExpression'&&cal(x.right.argument)==='_adminManualPreview'&&parent?.type==='ExpressionStatement'),'manual-submit-preview-binding'),pr=id(assignment.n.left);
 if(!pr)throw Error('GENERIC_HELD_MANUAL_SUBMIT_PREVIEW');
 insert('manual-consent-submit-plan',assignment.p.end,`\ntry{__blManualPlan=await __blPlanManualConsent(${e},${q},${pr}.ses,{hGetSessionAgreement,loadFreshAdminAuthorization,_authAllowsSession});__blAssertManualConsent(${q},__blManualPlan);}catch(__blManualError){return jsonErr(__blManualError?.message||'無法確認本人同意');}\n`);
 // The older direct RPC is the existing replay preflight BEFORE preview. Preserve it exactly.
 const replay=one(nodes(f.body,n=>n.type==='CallExpression'&&n.arguments?.[1]?.value==='commit_market_registration'&&n.arguments.length===3),'manual-existing-replay-preflight').n;
 const call=one(nodes(f.body,n=>n.type==='CallExpression'&&cal(n)==='commitRegistrationAtomic'&&n.arguments.length===6),'manual-actual-atomic-helper').n;
 if(replay.start>=assignment.n.start||call.start<=assignment.n.end)throw Error('GENERIC_HELD_MANUAL_ORDER');
 const original=source.slice(call.start,call.end),callee=source.slice(call.callee.start,call.callee.end),args=call.arguments.map(v=>source.slice(v.start,v.end)).join(',');
 replace('manual-consent-actual-atomic-call',call,`(async()=>{if(!__blManualPlan)throw Error('代報同意流程無法確認');const __blManualResult=await ${callee}(${args},[],{kind:'manual',manualConsent:__blManualPlan});if(__blManualPlan.required&&__blManualResult?.ok===true){if(__blManualResult.manualConsentConfirmed!==true||__blManualResult.manualConsentSource!=='organizer-confirmed-applicant-consent'||typeof __blManualResult.manualConsentConfirmedAt!=='string'||!Number.isFinite(Date.parse(__blManualResult.manualConsentConfirmedAt)))throw Error('代報同意紀錄無法確認');__blManualEvidence={manualConsentConfirmed:true,manualConsentSource:__blManualResult.manualConsentSource,manualConsentConfirmedAt:__blManualResult.manualConsentConfirmedAt,agreementVersion:__blManualPlan.agreement.version,agreementRevision:__blManualPlan.agreement.revision,agreementSigningPending:false,agreementSigningComplete:false};}return __blManualResult;})()`);
 const responses=nodes(f.body,n=>n.type==='ObjectExpression'&&has(n,'success','id','paymentStatus','financeLinked'));if(responses.length!==2)throw Error('GENERIC_HELD_MANUAL_OUTPUT_COUNT');for(const [i,{n:response}]of responses.entries()){if(response.start<call.start){const reg=one(response.properties.filter(p=>key(p.key)==='id'),'manual-replay-registration-id').value;insert('manual-consent-replay-output',response.start+1,`...await __blManualSavedEvidence(${e},${q},${source.slice(reg.start,reg.end)},{dbRpc,loadFreshAdminAuthorization,_authAllowsSession}),`);}else insert('manual-consent-submit-output-'+i,response.start+1,'...(__blManualEvidence||{}),');}
 insert('manual-consent-import',0,"\nimport {manualConsentPlan as __blPlanManualConsent,manualConsentPreview as __blManualConsentPreview,assertManualConsent as __blAssertManualConsent,manualConsentSavedEvidence as __blManualSavedEvidence} from './manual-consent.mjs';\n");
 }
 // Shared review mutation and email helpers: caller auth remains exactly as before; even a bypass can't send.
 atBody('held-review-guard','applyReviewStatusChange',2,throwDeny);
 atBody('held-review-email-guard','sendStatusEmail',2,v=>`if(${v}?.${marker}===true)return;\n`);
 atBody('held-no-finance','_isActiveFinanceReg',0,v=>`if(${v}?.${marker}===true)return false;\n`);
 atBody('held-no-receivable','_isReceivableReg',0,v=>`if(${v}?.${marker}===true)return false;\n`);
 // format registration list, retaining all original fields/permissions; no guessed paper state.
 {const f=fn('_formatAdminRegistration'),r=param(f,0),m=one(nodes(f.body,n=>n.type==='ReturnStatement'&&has(n.argument,'id','regId','reviewStatus','paymentStatus')),'format-admin');insert('held-admin-row-marker',m.n.argument.start+1,`...(${r}.${marker}===true?{${marker}:true,agreementSigningPending:true}:{}),`);}
 // Dashboard query must remain valid before additive schema installation (no flag => old query).
 {const f=fn('hGetDashboard'),env=param(f,0),m=one(nodes(f.body,n=>n.type==='VariableDeclarator'&&/^qs\d*$/.test(id(n.id)||'')&&n.init?.type==='TemplateLiteral'&&n.init.quasis.some(q=>q.value.raw.includes('select=review_status,payment_status'))),'dashboard-select');
 replace('held-dashboard-read-marker',m.n.init,`(${source.slice(m.n.init.start,m.n.init.end)}+(${env}.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true'?',${marker}':''))`);
 const a=one(nodes(f.body,n=>n.type==='VariableDeclarator'&&/^activeRegs\d*$/.test(id(n.id)||'')&&cal(n.init)==='filter'),'dashboard-active');
 replace('held-dashboard-active',a.n.init,`(${source.slice(a.n.init.start,a.n.init.end)}).filter(__blRow=>__blRow?.${marker}!==true)`);
 const obj=one(nodes(f.body,n=>n.type==='ObjectExpression'&&has(n,'total','pending','approved','paid','revenue','sessionCount')),'dashboard-output');
 const rr=one(nodes(f.body,n=>n.type==='VariableDeclarator'&&/^regs\d*$/.test(id(n.id)||'')&&cal(n.init)==='_scopeRows'),'dashboard-scope');
 insert('held-dashboard-count',obj.n.start+1,`signingPending:${rr.n.id.name}.filter(__blRow=>__blRow?.${marker}===true).length,`);
 }
 // Session card's original finance population excludes held via shared finance helper; independent count displayed.
 {const f=fn('_buildAdminSessionRow'),list=param(f,1),obj=one(nodes(f.body,n=>n.type==='ObjectExpression'&&has(n,'registrationTotal','pendingReview','approved','paid','unpaid')),'session-stats');insert('held-session-card-count',obj.n.start+1,`signingPending:(${list}||[]).filter(__blRow=>__blRow?.${marker}===true).length,`);}
 // Todos separate marker. Insert into the existing branch chain rather than create a second row.
 {const f=fn('hGetTodos'),m=one(nodes(f.body,(n,p)=>n.type==='VariableDeclaration'&&n.declarations.some(d=>/^kind\d*$/.test(id(d.id)||''))&&n.declarations.some(d=>/^label\d*$/.test(id(d.id)||''))&&p?.type==='BlockStatement'),'todo-kind');
 const list=m.p.body,index=list.indexOf(m.n),first=list[index+1];if(first?.type!=='IfStatement')throw Error('GENERIC_HELD_TODO_BRANCH');
 const loop=one(nodes(f.body,n=>n.type==='ForOfStatement'&&n.body===m.p),'todo-loop').n;
 const r=id(loop.left?.declarations?.[0]?.id),k=m.n.declarations.find(d=>/^kind\d*$/.test(d.id.name)).id.name,l=m.n.declarations.find(d=>/^label\d*$/.test(d.id.name)).id.name;if(!r)throw Error('GENERIC_HELD_TODO_ROW');
 insert('held-todo-classification',first.start,`if(${r}?.${marker}===true){${k}='signaturePending';${l}='待簽署';}else `);}
 // Mixed bundle keeps historical rows unchanged until final CAS. Do not present a proposed merge as already completed.
 {const f=fn('hRegisterBundle'),obj=one(nodes(f.body,n=>n.type==='ObjectExpression'&&has(n,'bundleGroupId','count','mergedCount','dueTotal','registrations','merged')),'bundle-held-result').n;
 const a=one(nodes(f.body,n=>(n.type==='AssignmentExpression'&&n.right?.type==='AwaitExpression'&&cal(n.right.argument)==='commitRegistrationAtomic'&&id(n.left))||(n.type==='VariableDeclarator'&&n.init?.type==='AwaitExpression'&&cal(n.init.argument)==='commitRegistrationAtomic'&&id(n.id))),'bundle-held-commit-result').n;
 const result=id(a.left??a.id),countProp=obj.properties.find(x=>key(x.key)==='mergedCount'),mergedProp=obj.properties.find(x=>key(x.key)==='merged');
 if(countProp?.value?.type!=='MemberExpression'||key(countProp.value.property)!=='length'||!id(countProp.value.object)||mergedProp?.value?.type!=='CallExpression'||cal(mergedProp.value)!=='map'||id(mergedProp.value.callee.object)!==id(countProp.value.object))throw Error('GENERIC_HELD_BUNDLE_MERGE_SHAPE');
 const list=id(countProp.value.object),pending=`${result}?.agreementSigningPending===true`;
 replace('held-bundle-merged-count',countProp.value,`${pending}?0:${source.slice(countProp.value.start,countProp.value.end)}`);
 replace('held-bundle-merged-projection',mergedProp.value,`${pending}?[]:${source.slice(mergedProp.value.start,mergedProp.value.end)}`);
 insert('held-bundle-deferred-count',obj.start+1,`...(${pending}&&${list}.length?{deferredMergeCount:${list}.length}:{}),`);
 }
 // Actual vendorEmailContext is used by both preview and send; scope/tenant/role check precedes recipient extraction.
 {const f=fn('vendorEmailContext'),env=param(f,0),row=one(nodes(f.body,n=>n.type==='VariableDeclarator'&&/^rows\d*$/.test(id(n.id)||'')&&n.init?.type==='AwaitExpression'&&cal(n.init.argument)==='dbGet'),'vendor-mail-rows');
 const a=row.n.init.argument.arguments;if(a.length!==3||a[1]?.value!=='registrations')throw Error('GENERIC_HELD_VENDOR_QUERY');const q=a[2],rows=row.n.id.name;
 replace('held-manual-mail-read-marker',q,`((__blQuery)=>${env}.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY==='true'?__blQuery.replace(/(^|&)select=([^&]+)(?=&|$)/,(__blAll,__blPrefix,__blFields)=>__blFields==='*'?__blAll:__blPrefix+'select='+__blFields+',${marker}'):__blQuery)(${source.slice(q.start,q.end)})`);
 const to=one(nodes(f.body,(n,p)=>n.type==='VariableDeclarator'&&/^to\d*$/.test(id(n.id)||'')&&cal(n.init)==='vendorEmailRecipient'&&p?.type==='VariableDeclaration'),'vendor-mail-recipient');
 if(!f.body.body.includes(to.p))throw Error('GENERIC_HELD_VENDOR_SCOPE');const prev=f.body.body[f.body.body.indexOf(to.p)-1];if(prev?.type!=='IfStatement')throw Error('GENERIC_HELD_VENDOR_SCOPE');
 const checks=nodes(prev.test,n=>n.type==='MemberExpression').map(x=>key(x.n.property));if(!['id','tenant_id','session_id','length'].every(k=>checks.includes(k)))throw Error('GENERIC_HELD_VENDOR_SCOPE');
 insert('held-manual-mail-deny',to.p.start,`if(${rows}[0]?.${marker}===true)return {error:'${msg}',status:409};\n`);
 }
 const sorted=edits.sort((a,b)=>a.start-b.start||a.end-b.end);let out='',p=0,shift=0,back=[];for(const e of sorted){if(e.start<p||source.slice(e.start,e.end)!==e.original||back.length&&e.start===back.at(-1).origStart)throw Error('GENERIC_HELD_OVERLAP');out+=source.slice(p,e.start)+e.replacement;back.push({origStart:e.start,start:e.start+shift,end:e.start+shift+e.replacement.length,original:e.original});shift+=e.replacement.length-e.original.length;p=e.end;}out+=source.slice(p);parse(out,opts);let inv=out;for(const e of back.reverse())inv=inv.slice(0,e.start)+e.original+inv.slice(e.end);if(inv!==source)throw Error('GENERIC_HELD_INVERSE');onEdits?.(sorted);return {candidate:out,edits:sorted,outputSha:sha(out),exactInverse:true};
}
