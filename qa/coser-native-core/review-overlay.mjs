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
 parse(out,AST);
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
