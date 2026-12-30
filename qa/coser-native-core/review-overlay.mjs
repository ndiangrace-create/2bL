// Isolated composable overlay for canonical Coser review and protected attendance.
import {parse} from 'acorn';
import {createHash} from 'node:crypto';
const AST={ecmaVersion:'latest',sourceType:'module'};
const fn=n=>['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n?.type);
const lit=(n,s)=>n?.type==='Literal'&&n.value===s;
const key=n=>n?.computed?null:n?.key?.name??n?.key?.value;
const prop=(n,k)=>n?.type==='ObjectExpression'?n.properties.find(p=>p.type==='Property'&&key(p)===k):null;
function walk(root,visitor,parents=[]){if(!root||typeof root.type!=='string')return;visitor(root,parents);for(const [k,v] of Object.entries(root)){if(k==='start'||k==='end'||k==='loc'||k==='range')continue;if(Array.isArray(v)){for(const item of v)walk(item,visitor,[...parents,root]);}else walk(v,visitor,[...parents,root]);}}
function unique(a,l){if(a.length!==1)throw Error('COSER_REVIEW_UNIQUE_'+l);return a[0];}
const sha=s=>createHash('sha256').update(s).digest('hex');
export function canonicalCoserReviewEdits(source,noticeHelpers,genericHelpers,{expectedSha,fixture=false}={}){
 if(!fixture&&(!expectedSha||sha(source)!==expectedSha))throw Error('COSER_REVIEW_ACTIVE_PIN');
 for(const marker of ['sendCoserNativeReviewNotice','hNativeCoserGenericReview','hNativeCoserOnsite'])if(source.includes(marker))throw Error('COSER_REVIEW_ALREADY_APPLIED');
 const ast=parse(source,AST), edits=[];
 const text=n=>source.slice(n.start,n.end);
 const decl=(name)=>{const a=[];walk(ast,n=>{if(n.type==='FunctionDeclaration'&&n.id?.name===name)a.push(n)});return unique(a,name);};
 const add=(start,end,replacement,label)=>edits.push({start,end,replacement,label,original:source.slice(start,end)});
 const staff=decl('wireCoserStaffStaging2');
 const calls=[];walk(staff,(n,p)=>{if(n.type==='CallExpression'&&lit(n.arguments?.[1],'coser_review_native_transfer'))calls.push({n,p});});
 const {n:call,p:parent}=unique(calls,'REVIEW_RPC');
 const condition=unique(parent.filter(x=>x.type==='IfStatement'&&x.consequent.start<=call.start&&x.consequent.end>=call.end&&text(x.test).includes('COSER_CONTEST_PAYMENT_READY')),'PAYMENT_BRANCH');
 const resultAssign=unique(parent.filter(x=>x.type==='AssignmentExpression'&&x.right.start<=call.start&&x.right.end>=call.end),'REVIEW_RESULT');
 const resultVar=resultAssign.left.name;if(!resultVar)throw Error('COSER_REVIEW_ASSIGNMENT');
 const args=call.arguments?.[2];
 const exp=k=>{const p=prop(args,k);if(!p)throw Error('COSER_REVIEW_ARG_'+k);return text(p.value)};
 const envName=text(call.arguments[0]);if(!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(envName))throw Error('COSER_REVIEW_ENV');
 const oldBlock=text(condition.consequent);
 const statusExpr=exp('p_next'),kindExpr=exp('p_k');
 const profileTests=[];walk(condition.consequent,n=>{if(n.type==='BinaryExpression'&&n.operator==='==='&&text(n.left)===statusExpr&&lit(n.right,'accepted'))profileTests.push(n)});
 const profileTest=unique(profileTests,'PROFILE_ACCEPTED_TEST');
 const offset=profileTest.end-condition.consequent.start;
 let block=oldBlock.slice(0,offset)+' && ["solo","duo"].includes('+kindExpr+')'+oldBlock.slice(offset);
 block=block.replace(/(["'])coser_review_native_transfer\1/,'$1coser_native_review$1');
 if(!block.includes('coser_native_review'))throw Error('COSER_REVIEW_RPC_REPLACE');
 block=block.slice(0,-1)+'\n if ('+resultVar+'?.ok===true && '+resultVar+'.notificationId) '+resultVar+'.notification=await sendCoserNativeReviewNotice('+envName+',{tenant:'+exp('p_t')+',sessionId:'+exp('p_s')+',receipt:'+exp('p_r')+',kind:'+kindExpr+',actorId:'+exp('p_actor')+',notificationId:'+resultVar+'.notificationId});\n}';
 add(condition.start,condition.start,'if ('+envName+'.COSER_NATIVE_REGISTRATION_READY==="true") '+block+' else ','canonical-review-branch');
 const projections=[];walk(staff,n=>{
  if(n.type!=='ConditionalExpression'||!text(n.test).includes(resultVar+'?.ok')||!prop(n.consequent,'status'))return;
  const b=prop(n.consequent,'body')?.value;
  if(prop(b,'ok')?.value?.value===true)projections.push(b);
 });
 const body=unique(projections,'REVIEW_RESULT_PROJECTION');
 add(body.end-1,body.end-1,',...('+resultVar+'.notification?{notification:'+resultVar+'.notification}:{}),...('+resultVar+'.registrationId?{registrationId:'+resultVar+'.registrationId}:{})','canonical-review-result');
 // Canonical IDs can also be acted on through ORIGINAL individual native review buttons,
 // but batch mixed flows and market-only onsite operations must not bypass receipt constraints.
 for(const [name,mode] of [['hApproveReg','approve'],['hUpdateRegStatus','status'],['hAdminCancelReg','cancel']]){
  const f=decl(name);const [e,b]=f.params.map(x=>x.name);
  if(!e||!b)throw Error('COSER_REVIEW_PARAMS_'+name);
  add(f.body.start+1,f.body.start+1,'\n if ('+e+'.COSER_NATIVE_REGISTRATION_READY==="true" && nativeCoserRegParts('+b+'?.regId)) return hNativeCoserGenericReview('+e+','+b+',"'+mode+'");\n','generic-'+name);
 }
 const batch=decl('hBatchUpdateStatus'),[be,bb]=batch.params.map(x=>x.name);
 add(batch.body.start+1,batch.body.start+1,'\n if ('+be+'.COSER_NATIVE_REGISTRATION_READY==="true" && Array.isArray('+bb+'?.regIds) && '+bb+'.regIds.some(nativeCoserRegParts)) return jsonErr("幻日祭報名請個別審核，這次尚未變更任何一筆");\n','generic-batch-guard');
 for(const [name,mode] of [['hOnsiteMark','mark'],['hCheckin','checkin']]){
  const f=decl(name),[e,b]=f.params.map(x=>x.name);
  add(f.body.start+1,f.body.start+1,'\n if ('+e+'.COSER_NATIVE_REGISTRATION_READY==="true" && nativeCoserRegParts('+b+'?.regId||'+b+'?.id)) return hNativeCoserOnsite('+e+','+b+',"'+mode+'");\n','generic-'+name);
 }

 // Current native finance adapter is retained; only prospective marked records get the card wrapper.
 const finance=decl('bindContestFinance');
 for(const [oldName,newName,mode] of [['coser_read_native_charge','coser_native_read_charge','read'],['coser_report_native_transfer','coser_native_report_transfer','report']]){
  const a=[];walk(finance,(n,p)=>{if(n.type==='CallExpression'&&lit(n.arguments?.[1],oldName))a.push({n,p})});
  const match=unique(a,'FINANCE_'+mode),arrow=unique(match.p.filter(n=>n.type==='ArrowFunctionExpression'&&n.body===match.n),'FINANCE_ARROW_'+mode);
  const e=text(match.n.arguments[0]),x=arrow.params[0]?.name;
  if(!x||!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(e))throw Error('COSER_FINANCE_PARAMS_'+mode);
  const original=text(match.n),newCall=original.replace(new RegExp('(["\\x27])'+oldName+'\\1'),'$1'+newName+'$1');
  if(newCall===original)throw Error('COSER_FINANCE_RPC_'+mode);
  const newBody=mode==='read'?'('+e+'.COSER_NATIVE_REGISTRATION_READY==="true" && await coserNativeProspective('+e+','+x+'))?'+newCall+':'+original:
   e+'.COSER_NATIVE_REGISTRATION_READY==="true"?(await coserNativeProspective('+e+','+x+')?'+newCall+':{ok:false,code:"legacy_receipt"}):'+original;
  if(!arrow.async)add(arrow.start,arrow.start,'async ','finance-async-'+mode);
  add(match.n.start,match.n.end,'('+newBody+')','finance-wrapper-'+mode);
 }
 const financeView=decl('nativeContestFinance');
 const reads=[],reports=[];
 walk(financeView,n=>{
  if(n.type!=='ObjectExpression'||prop(n,'ok')?.value?.value!==true)return;
  if(n.properties.some(x=>x.type==='SpreadElement'&&x.argument?.name==='view'))reads.push(n);
  if(prop(n,'state')?.value?.value==='reported')reports.push(n);
 });
 const read=unique(reads,'PAYMENT_READ_VIEW'),report=unique(reports,'PAYMENT_REPORT_VIEW');
 const ledgerDecl=[];walk(financeView,n=>{if(n.type==='VariableDeclarator'&&n.id?.type==='Identifier'&&n.init&&text(n.init).includes('readExistingBalance'))ledgerDecl.push(n)});
 const ledgerVar=unique(ledgerDecl,'PAYMENT_LEDGER_VAR').id.name;
 const reportParents=[];walk(financeView,(n,p)=>{if(n===report)reportParents.push(p)});
 const resultConditional=unique(unique(reportParents,'PAYMENT_REPORT_PARENT').filter(n=>n.type==='ConditionalExpression'&&n.consequent===report),'PAYMENT_REPORT_CONDITION');
 const responseNames=[];walk(resultConditional.test,n=>{if(n.type==='MemberExpression'&&!n.computed&&n.property?.name==='status'&&n.object?.type==='Identifier')responseNames.push(n.object.name)});
 const responseVar=unique([...new Set(responseNames)],'PAYMENT_REPORT_VAR');
 add(read.end-1,read.end-1,',...(view.state==="reported"&&typeof '+ledgerVar+'?.paymentLineCardText==="string"?{paymentLineCardText:'+ledgerVar+'.paymentLineCardText}:{})','payment-card-read');
 add(report.end-1,report.end-1,',...(typeof '+responseVar+'?.paymentLineCardText==="string"?{paymentLineCardText:'+responseVar+'.paymentLineCardText}:{})','payment-card-report');
 // A canonical Coser native ID may not be routed into market checkout or combined stall payment.
 for(const name of ['hSubmitPayment','hSubmitPaymentBatch']){
  const f=decl(name),[e,b]=f.params.map(x=>x.name);
  const test=name==='hSubmitPaymentBatch'?'Array.isArray('+b+'?.regIds)&&'+b+'.regIds.some(nativeCoserRegParts)':'nativeCoserRegParts('+b+'?.regId||'+b+'?.id)';
  add(f.body.start+1,f.body.start+1,'\n if ('+e+'.COSER_NATIVE_REGISTRATION_READY==="true" && ('+test+')) return jsonErr("幻日祭請使用報名紀錄內的付款回報，以免重複繳費");\n','generic-'+name+'-guard');
 }

 // Keep the original finance branch and add a gate-on first-settlement outbox wrapper.
 const confirm=decl('hConfirmPayment'),[ce,cb]=confirm.params.map(x=>x.name);
 const confCalls=[];walk(confirm,(n,p)=>{if(n.type==='CallExpression'&&lit(n.arguments?.[1],'coser_confirm_native_transfer'))confCalls.push({n,p})});
 const conf=unique(confCalls,'CONFIRM_RPC');
 const branch=unique(conf.p.filter(n=>n.type==='IfStatement'&&n.consequent.start<=conf.n.start&&n.consequent.end>=conf.n.end&&text(n.test).includes('isHuanriContestCharge')),'CONFIRM_BRANCH');
 const regObj=prop(conf.n.arguments?.[2],'p_reg')?.value?.object;
 if(!regObj||branch.consequent.type!=='BlockStatement')throw Error('COSER_CONFIRM_SHAPE');
 add(branch.consequent.start+1,branch.consequent.start+1,'\n if ('+ce+'.COSER_NATIVE_REGISTRATION_READY==="true") return hNativeCoserConfirmPayment('+ce+','+cb+','+text(regObj)+');\n','native-paid-notice');

 // Read-only prospective registration mapping for original Coser details/queue and owner records.
 const mineBinding=decl('candidateRpcBindings2');
 for(const [owner,oldName,newName,label] of [[staff,'coser_wire_staff_roster','coser_native_staff_roster','staff'],[mineBinding,'coser_wire_read_mine','coser_native_read_mine','mine']]){
  const calls=[];walk(owner,n=>{if(n.type==='CallExpression'&&n.arguments.some(x=>lit(x,oldName)))calls.push(n)});
  const n=unique(calls,'ROSTER_RPC_'+label),a=unique(n.arguments.filter(x=>lit(x,oldName)),'ROSTER_RPC_ARG_'+label),e=label==='mine'?mineBinding.params[0]?.name:text(n.arguments[0]);
  if(!e)throw Error('COSER_ROSTER_ENV_'+label);
  add(a.start,a.end,'('+e+'.COSER_NATIVE_REGISTRATION_READY==="true"?"'+newName+'":"'+oldName+'")','native-roster-rpc-'+label);
 }
 function projectionOwner(name){
  const a=[];walk(ast,n=>{if(n.type==='FunctionDeclaration'&&n.id?.name===name)a.push(n);
   else if(n.type==='VariableDeclarator'&&n.id?.name===name&&fn(n.init))a.push(n.init)});
  return unique(a,name);
 }
 for(const name of ['safeRows2','ownMine2']){
  const owner=projectionOwner(name),a=[];walk(owner,n=>{
   if(n.type==='ObjectExpression'&&prop(n,'receipt')&&prop(n,'kind')&&prop(n,'status'))a.push(n)});
  const o=unique(a,'ROSTER_OUTPUT_'+name),v=text(prop(o,'receipt').value),entry=v.match(/([A-Za-z_$][A-Za-z0-9_$]*)\.receipt\b/)?.[1];
  if(!entry)throw Error('COSER_ROSTER_ENTRY_'+name);
  add(o.end-1,o.end-1,',...nativeCoserMapping('+entry+')','native-roster-projection-'+name);
 }

 // Only rows inserted by the constrained prospective native mapping marker use event fees instead of market slot/deposit fallbacks.
 const fmt=decl('_formatAdminRegistration'),fmtRow=fmt.params[0]?.name;
 const formats=[];walk(fmt,n=>{if(n.type==='ObjectExpression'&&prop(n,'stallCount')&&prop(n,'stall_count')&&prop(n,'reviewStatus'))formats.push(n)});
 const fmtObj=unique(formats,'ADMIN_NATIVE_RECORD');
 for(const k of ['stallCount','stall_count']){
   const v=prop(fmtObj,k).value;add(v.start,v.end,'(nativeCoserCanonicalReg('+fmtRow+')?0:('+text(v)+'))','native-admin-'+k);
 }
 add(fmtObj.properties.at(-1).end,fmtObj.properties.at(-1).end,',coserNativeCore:nativeCoserCanonicalReg('+fmtRow+'),...(nativeCoserCanonicalReg('+fmtRow+')?{coserNativeKind:'+fmtRow+'.coser_native_core_kind}:{})','native-admin-marker');
 const dep=decl('_regDeposit'),dr=dep.params[0]?.name;
 add(dep.body.start+1,dep.body.start+1,'\n if(nativeCoserCanonicalReg('+dr+'))return 0;\n','native-zero-deposit');
 const money=decl('_regFinanceAmounts'),mr=money.params[0]?.name;
 add(money.body.start+1,money.body.start+1,'\n if(nativeCoserCanonicalReg('+mr+')){const nativeAmount=Math.max(0,safeNum('+mr+'.total_amount));return {cashTotal:nativeAmount,revenueTotal:nativeAmount,depositTotal:0,source:"registrations.total/amount",depositSource:"none",itemRows:[]};}\n','native-frozen-finance-total');
 const equip=decl('_equipmentMapFromRegs'),er=equip.params[0]?.name;
 if(!er)throw Error('COSER_NATIVE_EQUIPMENT_PARAM');
 add(equip.body.start+1,equip.body.start+1,'\n '+er+'=('+er+'||[]).filter(r=>!nativeCoserCanonicalReg(r));\n','native-no-market-equipment');
 for(const name of ['_buildAdminSessionRow','hGetSessionEquipmentDetails','hDownloadSession']){
  const owner=decl(name),a=[];walk(owner,n=>{
   if(n.type==='LogicalExpression'&&n.operator==='||'&&n.right?.value===1&&n.left?.type==='CallExpression'&&n.left.callee?.name==='safeNum'
   &&n.left.arguments?.[0]?.type==='MemberExpression'&&n.left.arguments[0].property?.name==='stall_count'&&n.left.arguments[0].object?.type==='Identifier')a.push(n);
  });
  if(!a.length)throw Error('COSER_NATIVE_STALL_COUNT_'+name);
  for(const n of a){const r=n.left.arguments[0].object.name;add(n.start,n.end,'(nativeCoserCanonicalReg('+r+')?0:('+text(n)+'))','native-zero-stall-'+name);}
 }

 const oneEquip=decl('_effectiveEquipmentMapForReg'),oe=oneEquip.params[0]?.name;
 add(oneEquip.body.start+1,oneEquip.body.start+1,'\n if(nativeCoserCanonicalReg('+oe+'))return {};\n','native-download-no-equipment');
 // The original onsite roster retains exact session/date validation for markets, but canonical unscheduled Coser rows
 // are listed at event level and report global protected check-in, not a fabricated day assignment.
 const onsite=decl('hOnsiteRegs'),filters=[];
 walk(onsite,n=>{if(n.type==='CallExpression'&&n.callee?.type==='MemberExpression'&&n.callee.property?.name==='includes'&&
 n.callee.object?.type==='CallExpression'&&n.callee.object.callee?.name==='_registrationDates')filters.push(n)});
 const dateFilter=unique(filters,'ONSITE_NATIVE_DATE_FILTER'),row=text(dateFilter.callee.object.arguments[0]);
 add(dateFilter.start,dateFilter.end,'(nativeCoserCanonicalReg('+row+')||'+text(dateFilter)+')','native-event-level-onsite-roster');
 const onsiteFormat=decl('formatOnsiteReg'),orow=onsiteFormat.params[0]?.name;
 const onsiteProjections=[];walk(onsiteFormat,n=>{if(n.type==='ObjectExpression'&&prop(n,'stallCount')&&prop(n,'checkin')&&prop(n,'activityDate'))onsiteProjections.push(n)});
 const obj=unique(onsiteProjections,'ONSITE_NATIVE_PROJECTION');
 for(const k of ['stallCount','deposit','depositEligible']){
   const property=prop(obj,k),v=property?.value;if(!v)throw Error('COSER_ONSITE_FIELD_'+k);
   const expr='(nativeCoserCanonicalReg('+orow+')?'+(k==='depositEligible'?'false':'0')+':('+text(v)+'))';
   if(property.shorthand)add(property.start,property.end,k+':'+expr,'native-onsite-'+k);else add(v.start,v.end,expr,'native-onsite-'+k);
 }
 for(const [k,expr] of [['checkin',orow+'.checkin_status||"未報到"'],['checkinAt',orow+'.checkin_at||""'],['activityDate','""'],['equipmentText','""'],['depositHint','""']]){
   const v=prop(obj,k)?.value;if(!v)throw Error('COSER_ONSITE_FIELD_'+k);
   add(v.start,v.end,'(nativeCoserCanonicalReg('+orow+')?('+expr+'):('+text(v)+'))','native-onsite-'+k);
 }
 add(obj.properties.at(-1).end,obj.properties.at(-1).end,',coserNativeCore:nativeCoserCanonicalReg('+orow+'),...(nativeCoserCanonicalReg('+orow+')?{coserNativeKind:'+orow+'.coser_native_core_kind}:{})','native-onsite-marker');
 // Shared helpers exist in this exact active baseline; never stub authorization or payment snapshot.
 for(const n of ['loadFreshAdminAuthorization','_authAllowsSession','dbGet','dbUpdateReturning','dbRpc','coserOriginalTransferProfile','vendorEmailSendProvider','vendorEmailRecipient','vendorEmailEscape','getTenantCtx','emailWrap'])decl(n);
 const route=decl('routePost');
 add(route.start,route.start,'\n'+noticeHelpers+'\n'+genericHelpers+'\n','canonical-review-helpers');
 return edits;
}
export function applyCanonicalCoserReview(source,edits){
 const sorted=[...edits].sort((a,b)=>b.start-a.start||b.end-a.end);
 let out=source;
 for(const e of sorted){if(source.slice(e.start,e.end)!==e.original)throw Error('COSER_REVIEW_EDIT_MISMATCH');out=out.slice(0,e.start)+e.replacement+out.slice(e.end);}
 try{parse(out,AST)}catch(e){throw Error('COSER_REVIEW_PARSE_'+String(e?.pos||0))}
 // Disjoint insertion patches preserve all original source exactly, including food hotfix.
 let restored=out, offset=0;
 for(const e of [...edits].sort((a,b)=>a.start-b.start||a.end-b.end)){const start=e.start+offset;if(restored.slice(start,start+e.replacement.length)!==e.replacement)throw Error('COSER_REVIEW_INVERSE');restored=restored.slice(0,start)+e.original+restored.slice(start+e.replacement.length);}
 if(restored!==source)throw Error('COSER_REVIEW_INVERSE');return out;
}

import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
export const REVIEW_ACTIVE_SHA='13677d487a91abad168d4e181a621c8acb4e85607420d6c5aadeb788c06b962b';
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [, , mode,from,to]=process.argv;
 if(mode!=='worker'||!from||!to||from===to)throw Error('COSER_REVIEW_DISTINCT_PATHS');
 const source=readFileSync(from,'utf8');
 const notice=readFileSync(new URL('./notice-handlers.js',import.meta.url),'utf8');
 const generic=readFileSync(new URL('./generic-review-handlers.js',import.meta.url),'utf8');
 const edits=canonicalCoserReviewEdits(source,notice,generic,{expectedSha:REVIEW_ACTIVE_SHA});
 const output=applyCanonicalCoserReview(source,edits);
 writeFileSync(to,output,{mode:0o600,flag:'wx'});
 console.log('PASS canonical review candidate '+sha(output)+' edits='+edits.length);
}
