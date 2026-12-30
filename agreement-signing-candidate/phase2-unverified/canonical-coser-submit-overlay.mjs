// Isolated canonical Coser registerCoserEvent alias + native transaction adapter.
// No database writes or production deployment here; requires separately approved SQL/flags.
import {parse} from 'acorn';import {readFileSync,writeFileSync} from 'node:fs';import {resolve} from 'node:path';
import {sha256,resolveScopedCall} from './active-bundle-anchor.mjs';import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const ROOT='huanri_entry_122fdb43_76c4_430c_a3e8_9a03ebd6c1c4_default';
const CALL_HASH='38a5f7009646a035e9c24e4d1cb5858c5501c57b58738e3226d77bcc9a02eeba';
const AST={ecmaVersion:'latest',sourceType:'module'},FUN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const id=(n,name)=>n?.type==='Identifier'&&(!name||n.name===name);
const propName=n=>n?.computed?null:n?.name??n?.value;
const key=p=>p?.computed?null:propName(p.key);
const prop=(o,k)=>o?.type==='ObjectExpression'?o.properties.find(p=>p.type==='Property'&&key(p)===k):null;
const member=(n,o,k)=>n?.type==='MemberExpression'&&!n.computed&&id(n.object,o)&&propName(n.property)===k;
const one=(a,label)=>{if(a.length!==1)throw Error('CANONICAL_UNIQUE_'+label);return a[0];};
function traverse(n,fn,parents=[]){if(!n?.type)return;fn(n,parents);for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))for(const c of v)traverse(c,fn,[...parents,n]);else if(v?.type)traverse(v,fn,[...parents,n]);}}
function within(n,pred){const a=[];traverse(n,(x,par)=>{if(pred(x,par))a.push({node:x,parents:par});});return a;}
export function composeCanonicalCoser(source,{beforeSha=KNOWN_ACTIVE_SHA256,expectedReceiptCall=CALL_HASH,fixture=false}={}){
 if(sha256(source)!==beforeSha||(!fixture&&beforeSha!==KNOWN_ACTIVE_SHA256))throw Error('CANONICAL_ACTIVE_PIN');
 if(source.includes('__blNativeCoserEnabled')||source.includes('registerCoserEvent'))throw Error('CANONICAL_ALREADY_APPLIED');
 const ast=parse(source,AST),txt=n=>source.slice(n.start,n.end),edits=[];
 const edit=(id,start,end,text)=>{if(!Number.isInteger(start)||!Number.isInteger(end)||start>end)throw Error('CANONICAL_EDIT_RANGE');edits.push({id,start,end,original:source.slice(start,end),text});};
 const replace=(id,n,text)=>edit(id,n.start,n.end,text);
 const insert=(id,at,text)=>edit(id,at,at,text);
 const appendObject=(label,obj,value)=>{
  if(obj?.type!=='ObjectExpression'||!obj.properties.length||source[obj.end-1]!=='}')throw Error('CANONICAL_OBJECT_'+label);
  const tail=source.slice(obj.properties.at(-1).end,obj.end-1);if(!/^\s*,?\s*$/.test(tail))throw Error('CANONICAL_OBJECT_TAIL_'+label);
  insert(label,obj.end-1,(tail.includes(',')?'':',')+value);
 };
 const topDecl=name=>one(ast.body.flatMap(n=>n.type==='VariableDeclaration'?n.declarations:[]).filter(d=>id(d.id,name)),name);
 const topFunction=name=>one(ast.body.filter(n=>n.type==='FunctionDeclaration'&&id(n.id,name)),name);
 const root=topDecl(ROOT).init,fetch=prop(root,'fetch')?.value;
 if(!FUN.has(fetch?.type)||fetch.params.length!==3||!fetch.params.every(x=>id(x)))throw Error('CANONICAL_DEFAULT_FETCH');
 const [request,env,ctx]=fetch.params.map(x=>x.name);
 const legacyGuard=one(within(fetch.body,n=>n.type==='IfStatement'&&n.test.type==='LogicalExpression'&&n.test.operator==='||'&&
  n.test.left.type==='UnaryExpression'&&n.test.left.operator==='!'&&n.test.left.argument.type==='CallExpression'&&
  member(n.test.left.argument.callee,'action','startsWith')&&n.test.left.argument.arguments[0]?.value==='coser'&&
  n.test.right.type==='BinaryExpression'&&n.test.right.operator==='!=='&&member(n.test.right.left,env,'COSER_CONTEST_RELEASE_READY')&&n.test.right.right.value==='true').map(x=>x.node),'DEFAULT_GUARD');
 if(!within(legacyGuard.consequent,n=>n.type==='CallExpression'&&member(n.callee,'native_check_entry_7c8441fb_5aaa_428e_b5e5_796ad521fcda_default','fetch')).length&&!fixture)throw Error('CANONICAL_LEGACY_DELEGATE');
 const direct=within(fetch.body,n=>n.type==='CallExpression'&&member(n.callee,'wrapped2','fetch'));
 if(direct.length!==1)throw Error('CANONICAL_WRAPPED2_DELEGATE');
 insert('canonical-gate',legacyGuard.start,`if(action==='registerCoserEvent'&&!__blNativeCoserEnabled(${env}))return __blNativeCoserReply(${request},503,'報名尚未開放');if(action==='coserSubmit'&&__blNativeCoserEnabled(${env}))return __blNativeCoserReply(${request},410,'報名系統已更新，請重新整理後再報名');\n`);
 replace('canonical-default-alias',legacyGuard.test.left,`(${txt(legacyGuard.test.left)}&&action!=='registerCoserEvent')`);
 // Exact outer route object comes from Object.hasOwn(route,key) inside wireCoserStaging2.
 const wire=topFunction('wireCoserStaging2'),routeCheck=one(within(wire,n=>n.type==='CallExpression'&&member(n.callee,'Object','hasOwn')&&n.arguments.length===2&&id(n.arguments[0])&&id(n.arguments[1])).map(x=>x.node),'ROUTE_CHECK');
 const routeName=routeCheck.arguments[0].name,actionKey=routeCheck.arguments[1].name;
 const routeInit=topDecl(routeName).init;
 const routeObject=routeInit?.type==='CallExpression'&&member(routeInit.callee,'Object','freeze')&&routeInit.arguments.length===1?routeInit.arguments[0]:routeInit;
 if(prop(routeObject,'coserSubmit')?.value?.value!=='submit'||!prop(routeObject,'coserMine')||!prop(routeObject,'coserSettings')||prop(routeObject,'registerCoserEvent'))throw Error('CANONICAL_ROUTE_MAP');
 appendObject('canonical-wire-alias',routeObject,"registerCoserEvent:'submit'");
 const actualAction=one(within(wire,n=>n.type==='VariableDeclarator'&&id(n.id)&&n.init?.type==='MemberExpression'&&n.init.computed&&id(n.init.object,routeName)&&id(n.init.property,actionKey)).map(x=>x.node),'WIRE_ACTION');
 const adapter=one(within(wire,n=>n.type==='CallExpression'&&id(n.callee,'makeCoserAdapter2')&&n.arguments.length===1&&n.arguments[0].type==='ObjectExpression').map(x=>x.node),'ADAPTER_DEPENDENCIES');
 // Exact env binding in the same enclosing fetch function as the route selector.
 const wireFetch=one(within(wire,n=>FUN.has(n.type)&&n.params.length===3&&n.params.every(p=>id(p))&&n.start<adapter.start&&n.end>adapter.end).map(x=>x.node).filter(n=>n!==wire),'WIRE_FETCH');
 const wireEnv=wireFetch.params[1].name,wireRequest=wireFetch.params[0].name;
 appendObject('canonical-dependency-flag',adapter.arguments[0],`nativeRegistration:${actionKey}==='registerCoserEvent'&&__blNativeCoserEnabled(${wireEnv})`);
 // Reject solo+duo before protected staging or any receipt RPC, new route only. Free choices remain mixable.
 const submitBranch=one(within(wire,n=>n.type==='IfStatement'&&n.test.type==='BinaryExpression'&&n.test.operator==='==='&&id(n.test.left,actualAction.id.name)&&n.test.right.type==='Literal'&&n.test.right.value==='submit').map(x=>x.node),'WIRE_SUBMIT_BRANCH');
 if(submitBranch.consequent.type!=='BlockStatement')throw Error('CANONICAL_WIRE_SUBMIT_BLOCK');
 const keyDecl=one(within(submitBranch.consequent,n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>id(d.id)&&d.init?.type==='CallExpression'&&member(d.init.callee,'Object','keys')&&d.init.arguments.length===1&&d.init.arguments[0].type==='MemberExpression'&&propName(d.init.arguments[0].property)==='entries')).map(x=>x.node),'WIRE_SUBMIT_KEYS');
 const keysName=keyDecl.declarations.find(d=>d.init?.type==='CallExpression'&&member(d.init.callee,'Object','keys')).id.name;
 insert('canonical-exclusive-contest',keyDecl.end,`\nif(${actionKey}==='registerCoserEvent'&&${keysName}.includes('solo')&&${keysName}.includes('duo'))return __blNativeCoserReply(${wireRequest},400,'單人組與雙人組請擇一報名');\n`);
 const readinessResult=one(within(wire,n=>n.type==='AssignmentExpression'&&n.right?.type==='ObjectExpression'&&prop(n.right,'readiness')?.value?.type==='ObjectExpression'&&
   prop(prop(n.right,'readiness').value,'enabled')&&prop(prop(n.right,'readiness').value,'receive')).map(x=>x.node),'READINESS_RESULT');
 appendObject('canonical-readiness',prop(readinessResult.right,'readiness').value,`nativeRegistration:__blNativeCoserEnabled(${wireEnv})`);
 // Exact outer receipt call from authorized shape probe; retain original branch untouched.
 const receipt=resolveScopedCall(source,{beforeSha,owner:'handle',ownerParents:['makeCoserAdapter2'],callee:'receiveTeamOnce',memberCallee:true,argumentCount:1});
 if(sha256(txt(receipt.node))!==expectedReceiptCall||!receipt.branchStatement||!receipt.returnStatement||!id(receipt.node.callee.object)||!id(receipt.returnStatement.argument?.callee))throw Error('CANONICAL_RECEIPT_CALL');
 const deps=receipt.node.callee.object.name,project=receipt.returnStatement.argument.callee.name,team=receipt.node.arguments[0];
 const hfn=receipt.ancestors.find(n=>FUN.has(n.type));if(hfn?.body?.type!=='BlockStatement')throw Error('CANONICAL_HANDLE_BLOCK');
 const hk=one(within(hfn.body,n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>id(d.id,'keys'))),'HANDLE_KEYS');
 const mr=resolveScopedCall(source,{beforeSha,owner:'handle',ownerParents:['makeCoserAdapter2'],callee:'readMine',memberCallee:true,argumentCount:1});
 const ms=mr.node.arguments[0];if(!id(ms)||!id(mr.node.callee.object,deps))throw Error('CANONICAL_MINE_SCOPE_BINDING');
 const hs=one(within(hfn.body,n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>id(d.id,ms.name)&&d.init?.type==='ObjectExpression'&&prop(d.init,'memberId'))),'HANDLE_SCOPE');const hkeys=hk.node,hscope=hs.node;
 if(!hk.parents.includes(hs.parents.at(-1))||hs.parents.at(-1)?.type!=='BlockStatement'||hscope.start>=hkeys.start||hkeys.end>receipt.branchStatement.start)throw Error('CANONICAL_HANDLE_OWNER_ORDER');
 insert('canonical-existing-opposite',hkeys.end,`\nif(${deps}.nativeRegistration===true&&(keys.includes('solo')||keys.includes('duo'))){if(keys.includes('solo')&&keys.includes('duo'))return ${project}({ok:false,code:'invalid'});const __blOpposite=keys.includes('solo')?'duo':'solo',__blOwned=await ${deps}.readMine(${ms.name});if(!Array.isArray(__blOwned?.entries))return ${project}({ok:false,code:'unavailable'});if(__blOwned.entries.some(x=>x?.kind===__blOpposite&&['pending','supplement','accepted'].includes(x.status)))return ${project}({ok:false,code:'duplicate'});}\n`);
 if(team.type!=='ObjectExpression'||!team.properties.some(p=>p.type==='SpreadElement'&&id(p.argument,'binding'))||!member(prop(team,'priceRevision')?.value,'p','priceRevision'))throw Error('CANONICAL_RECEIPT_ARGUMENTS');
 // Only previously validated/staged binding reaches this branch; no alternate request-supplied DB args.
 insert('canonical-receipt-branch',receipt.branchStatement.start,`if(${deps}.nativeRegistration===true){if(duoInitialRefs.length||(keys.includes('solo')&&keys.includes('duo')))return ${project}({ok:false,code:'invalid'});const __blNativeResult=await ${deps}.receiveTeamOnce({...binding,priceRevision:keys.includes('solo')||keys.includes('duo')?p.priceRevision:null,nativeRegistration:true});const __blNativeProjected=${project}(__blNativeResult);if(__blNativeResult?.ok===true){const __blReceipt=__blNativeResult.receipt,__blRows=__blNativeResult.registrations;if(typeof __blReceipt!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(__blReceipt)||!Array.isArray(__blRows)||__blRows.length!==keys.length||new Set(__blRows.map(x=>x?.kind)).size!==keys.length||!keys.every(k=>__blRows.some(x=>x?.kind===k&&x.registrationId==='REG-COSER-'+__blReceipt.replace(/-/g,'')+'-'+k)))return ${project}({ok:false,code:'native-registration-unconfirmed'});if(__blNativeProjected?.body?.ok!==true)return ${project}({ok:false,code:'native-registration-unconfirmed'});__blNativeProjected.body.registrations=__blRows.map(x=>({kind:x.kind,registrationId:x.registrationId}));}return __blNativeProjected;}\n`);
 // Actual priced binding: select native RPC only for server-marked canonical route. Original old
 // receipt RPC call + pricing guards remain unchanged, including all existing history endpoints.
 const priced=topFunction('withContestPricingBindings'),rpc=one(within(priced,n=>n.type==='CallExpression'&&n.arguments.some(a=>a.type==='Literal'&&a.value==='coser_priced_receive')).map(x=>x.node),'PRICED_RPC');
 const rpcArgIndex=rpc.arguments.findIndex(a=>a.type==='Literal'&&a.value==='coser_priced_receive'),rpcArgs=rpc.arguments[rpcArgIndex+1];
 if(rpcArgs?.type!=='ObjectExpression'||!['p_t','p_s','p_m','p_req','p_h','p_entries','p_price_revision'].every(k=>prop(rpcArgs,k)))throw Error('CANONICAL_RPC_ARGS');
 const q=prop(rpcArgs,'p_entries').value.object;if(!id(q)||!member(prop(rpcArgs,'p_entries').value,q.name,'entries'))throw Error('CANONICAL_RPC_ENTRY_BINDING');
 const receive=one(within(priced,(n,p)=>FUN.has(n.type)&&n!==priced&&n.start<rpc.start&&n.end>rpc.end&&p.at(-1)?.type==='Property'&&key(p.at(-1))==='receiveTeamOnce').map(x=>x.node),'PRICED_RECEIVE');
 if(receive.body?.type!=='BlockStatement'||!receive.params.some(x=>id(x,q.name)))throw Error('CANONICAL_PRICED_RECEIVE_PARAMS');
 const first=receive.body.body[0];
 if(first?.type!=='IfStatement'||first.test.type!=='LogicalExpression'||first.test.operator!=='||'||first.test.left.type!=='UnaryExpression'||first.test.left.operator!=='!'||first.test.left.argument.type!=='CallExpression'||first.test.left.argument.arguments.length!==1||!id(first.test.left.argument.arguments[0],q.name))throw Error('CANONICAL_PRICED_SCOPE_GUARD');
 const scopeCall=txt(first.test.left.argument),rpcEnv=rpc.arguments[0];if(!id(rpcEnv))throw Error('CANONICAL_PRICED_ENV');
 const literal=rpc.arguments[rpcArgIndex],raw=txt(rpc),offset=literal.start-rpc.start;
 const nativeCall=raw.slice(0,offset)+"'coser_register_native_event'"+raw.slice(literal.end-rpc.start);
 const qn=q.name;
 insert('canonical-native-rpc',first.start,`if(${qn}?.nativeRegistration===true){if(!__blNativeCoserEnabled(${rpcEnv.name})||!${scopeCall})return {ok:false,code:'scope'};const __blPaid=!!(${qn}?.entries?.duo||${qn}?.entries?.solo);if(__blPaid?(typeof ${qn}.priceRevision!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(${qn}.priceRevision)):${qn}.priceRevision!==null)return {ok:false,code:'price-changed'};return ${nativeCall};}\n`);
 const helper=`\nfunction __blNativeCoserEnabled(env){return env?.COSER_CONTEST_RELEASE_READY==='true'&&env?.COSER_NATIVE_REGISTRATION_READY==='true'&&env?.COSER_PRICING_READY==='true';}\nfunction __blNativeCoserReply(req,status,message){const origin=req.headers.get('origin');const h=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'});if(origin==='https://2b-love.com'||origin==='https://www.2b-love.com'){h.set('Access-Control-Allow-Origin',origin);h.set('Access-Control-Allow-Methods','POST, OPTIONS');h.set('Access-Control-Allow-Headers','Content-Type');if(req.method==='OPTIONS')return new Response(null,{status:204,headers:h});}if(origin&&origin!=='https://2b-love.com'&&origin!=='https://www.2b-love.com')return new Response(JSON.stringify({ok:false,error:'沒有權限'}),{status:403,headers:h});return new Response(JSON.stringify({ok:false,error:message}),{status,headers:h});}\n`;
 insert('canonical-gate-helpers',source.length,helper);
 // Apply only disjoint edits. Exact inverse must reconstruct entire previous module.
 edits.sort((a,b)=>a.start-b.start||a.end-b.end);for(let i=1;i<edits.length;i++)if(edits[i].start<edits[i-1].end||edits[i].start===edits[i-1].start)throw Error('CANONICAL_OVERLAP');
 let out='',cursor=0,offsetShift=0;const inverse=[];
 for(const e of edits){out+=source.slice(cursor,e.start)+e.text;inverse.push({start:e.start+offsetShift,end:e.start+offsetShift+e.text.length,original:e.original});offsetShift+=e.text.length-(e.end-e.start);cursor=e.end;}
 out+=source.slice(cursor);parse(out,AST);
 let back=out;for(const e of inverse.reverse())back=back.slice(0,e.start)+e.original+back.slice(e.end);if(back!==source)throw Error('CANONICAL_INVERSE');
 return {candidate:out,edits,report:{beforeSha,afterSha:sha256(out),exactInverse:true,editIds:edits.map(x=>x.id),editCount:edits.length,routeName,actionKey,wireAction:actualAction.id.name,wireEnv,pricedRpcOriginalSha:sha256(raw),receiptCallSha:expectedReceiptCall}};
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 try{const [mode,input,output]=process.argv.slice(2);if(!['inspect','candidate'].includes(mode))throw Error('CANONICAL_MODE');const source=readFileSync(input,'utf8'),result=composeCanonicalCoser(source);
 if(mode==='candidate'){if(!output||resolve(output)===resolve(input))throw Error('CANONICAL_OUTPUT');writeFileSync(output,result.candidate,{flag:'wx',mode:0o600});}console.log(JSON.stringify({...result.report,activeVersion:KNOWN_ACTIVE_VERSION}));}
 catch(e){const safe=/^CANONICAL_[A-Za-z0-9_]+$/.test(e?.message??'')?e.message:'CANONICAL_PARSE_OR_SOURCE';console.log(JSON.stringify({ok:false,diagnostic:safe}));process.exitCode=2;}
}
