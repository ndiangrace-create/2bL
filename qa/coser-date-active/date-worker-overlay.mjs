// Exact current active additive Coser date availability; no deploy, no external calls in patch tool.
import {parse} from 'acorn';import {createHash} from 'node:crypto';import {readFileSync,writeFileSync} from 'node:fs';import {resolve} from 'node:path';import {fileURLToPath} from 'node:url';
const ACTIVE='2ee898e6bce6a5adc07b757c3b6c019e95eb0f0ede92eebe1d6305d5271499b0',AST={ecmaVersion:'latest',sourceType:'module'};
const hashes={makeCoserAdapter2:'8e39528b3dca11eeee0777d752bcb8a71af636b31df20d9e5bd09d6cd3054e58',withContestPricingBindings:'adb96be0c3745830c3df7ec24daec66ce9af8a71593befaa55b0f9115d0ed5d2',wireCoserStaging2:'748b6a17315d595b27aa64a892d7c96813c4533aea5375d77f3a0974b8ddb9b9',ownMine2:'5ec549d2b534447e3fb2ad95828e4b07cba5e19eb69e435a146e68e56ece1866',safeRows2:'a63bf9fc81f4388005c2aaf3e2ab962ed562d42a2d26d7fc671ab53a55ff9094'};
const sha=x=>createHash('sha256').update(x).digest('hex'),FUN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const id=(n,v)=>n?.type==='Identifier'&&(!v||n.name===v),lit=(n,v)=>n?.type==='Literal'&&n.value===v;
const key=p=>p?.computed?null:p?.key?.name??p?.key?.value;
const prop=(o,k)=>o?.type==='ObjectExpression'?o.properties.find(p=>p.type==='Property'&&key(p)===k):null;
const member=(n,o,k)=>n?.type==='MemberExpression'&&!n.computed&&id(n.object,o)&&id(n.property,k);
function walk(n,fn,ps=[]){if(!n?.type)return;fn(n,ps);for(const [k,v] of Object.entries(n)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))for(const c of v)walk(c,fn,[...ps,n]);else if(v?.type)walk(v,fn,[...ps,n]);}}
function find(n,f){const out=[];walk(n,(x,p)=>{if(f(x,p))out.push({node:x,parents:p});});return out;}
function one(a,k){if(a.length!==1)throw Error('DATE_UNIQUE_'+k);return a[0];}
function fnName(n,p){return n.id?.name??(p?.type==='VariableDeclarator'?p.id?.name:p?.type==='Property'?key(p):null);}
export function coserNativeDateEdits(source,{onEdits=null,fixture=false}={}){
 if(!fixture&&sha(source)!==ACTIVE)throw Error('DATE_ACTIVE_PIN');
 if(source.includes('__blNativeCoserDateEnabled')||source.includes('coser_register_native_event_dates'))throw Error('DATE_ALREADY_APPLIED');
 const ast=parse(source,AST),text=n=>source.slice(n.start,n.end),edits=[];
 const add=(label,start,end,replacement)=>{edits.push({label,start,end,original:source.slice(start,end),replacement});};
 const insert=(label,pos,replacement)=>add(label,pos,pos,replacement);
 const replace=(label,n,replacement)=>add(label,n.start,n.end,replacement);
 const owned=name=>{const n=one(find(ast,(x,p)=>FUN.has(x.type)&&fnName(x,p.at(-1))===name),name).node;if(!fixture&&hashes[name]&&sha(text(n))!==hashes[name])throw Error('DATE_OWNER_PIN_'+name);return n;};
 const matchStmt=(fn,hash,label)=>one(find(fn,x=>x.type.endsWith('Statement')&&sha(text(x))===hash),label).node;
 const append=(label,obj,code)=>{if(obj?.type!=='ObjectExpression'||!obj.properties.length)throw Error('DATE_OBJECT_'+label);const tail=source.slice(obj.properties.at(-1).end,obj.end-1);if(!/^\s*,?\s*$/.test(tail))throw Error('DATE_OBJECT_TAIL');insert(label,obj.end-1,(tail.includes(',')?'':',')+code);};
 const wire=owned('wireCoserStaging2'),handle=owned('makeCoserAdapter2'),priced=owned('withContestPricingBindings');
 // Add availability dependency only to real canonical submit adapter; no request-supplied callback.
 const wa=one(find(wire,x=>x.type==='CallExpression'&&id(x.callee,'makeCoserAdapter2')&&x.arguments.length===1&&prop(x.arguments[0],'nativeRegistration')),'WIRE_ADAPTER').node;
 const fetchOwner=one(find(wire,(x,p)=>FUN.has(x.type)&&fnName(x,p.at(-1))==='fetch'&&x.start<wa.start&&x.end>wa.end),'WIRE_FETCH').node;
 const env=fetchOwner.params[1]?.name;if(!id(fetchOwner.params[1])||!env)throw Error('DATE_WIRE_ENV');
 append('date-adapter-dependency',wa.arguments[0],`dateAvailability:key3==='registerCoserEvent'&&__blNativeCoserDateEnabled(${env}),readAvailability:()=>__blNativeCoserReadDates(${env})`);
 // Existing public settings body is top-level kind options; preserve exact old settings fields.
 const settingGuard=one(find(wire,x=>x.type==='IfStatement'&&x.consequent?.type==='BlockStatement'&&find(x.consequent,n=>n.type==='AssignmentExpression'&&prop(n.right,'readiness')&&prop(prop(n.right,'readiness').value,'nativeRegistration')).length===1),'SETTINGS_GUARD').node;
 const settingsAssign=one(find(settingGuard.consequent,n=>n.type==='AssignmentExpression'&&prop(n.right,'readiness')&&prop(prop(n.right,'readiness').value,'nativeRegistration')),'SETTINGS_ASSIGN').node;
 const resultName=settingsAssign.left?.object?.name;if(!resultName||!member(settingsAssign.left,resultName,'body'))throw Error('DATE_SETTINGS_BODY');
 insert('public-date-settings',settingGuard.consequent.end-1,`\n${resultName}.body.readiness.dateAvailability=false;if(__blNativeCoserDateEnabled(${env})){const __blAllowed=await __blNativeCoserReadDates(${env});if(__blAllowed&&__blCoserKinds.every(k=>${resultName}.body[k]&&typeof ${resultName}.body[k]==='object')){for(const k of __blCoserKinds){${resultName}.body[k]={...${resultName}.body[k],availableDates:__blAllowed[k]};if(!__blAllowed[k].length)${resultName}.body[k].open=false;} ${resultName}.body.readiness.dateAvailability=true;}}\n`);
 // Inside verified-member submit flow after existing role key validation and before any protected staging.
 const h=one(find(handle,(x,p)=>FUN.has(x.type)&&fnName(x,p.at(-1))==='handle'),'HANDLE').node;
 const p=h.params[2]?.left?.name;if(!p||h.params[2].type!=='AssignmentPattern'||!id(handle.params[0],'deps'))throw Error('DATE_HANDLE_PARAMS');
 const keysDecl=one(find(h,x=>x.type==='VariableDeclaration'&&x.declarations.some(d=>id(d.id,'keys'))),'HANDLE_KEYS');
 const block=keysDecl.parents.at(-1);if(block?.type!=='BlockStatement')throw Error('DATE_HANDLE_BLOCK');
 const pos=block.body.indexOf(keysDecl.node),guard=block.body[pos+1];if(guard?.type!=='IfStatement'||guard.consequent?.type!=='ReturnStatement'||(!fixture&&sha(text(guard))!=='5ac9b98862c19271af3c03e64a902329101857fd7b268167cc780a5df2830370'))throw Error('DATE_HANDLE_KEY_GUARD');
 insert('validated-date-selection',guard.end,`\nlet __blNativeDateSelection=null;if(deps.dateAvailability===true){const __blAllowed=await deps.readAvailability();if(!__blAllowed)return project2({ok:false,code:'unavailable'});const __blDates={},__blEntries={};for(const k of keys){const v=${p}.entries[k];if(!v||typeof v!=='object'||Array.isArray(v))return project2({ok:false,code:'invalid'});const d=__blCoserDateList(v.availability,false);if(!d||!d.every(x=>__blAllowed[k]?.includes(x)))return project2({ok:false,code:'invalid'});__blDates[k]=d;const {availability:__blIgnoredDate,...rest}=v;__blEntries[k]=k==='photographer'?{...rest,availability:d}:rest;}${p}={...${p},entries:__blEntries};__blNativeDateSelection=__blDates;}\n`);
 const receipt=one(find(h,x=>x.type==='CallExpression'&&member(x.callee,'deps','receiveTeamOnce')&&prop(x.arguments[0],'nativeRegistration')),'NATIVE_RECEIPT').node;
 append('receipt-date-metadata',receipt.arguments[0],'nativeDateAvailability:__blNativeDateSelection');
 // Switch only canonical receipt RPC in exact native branch. The SQL receipt wrapper validates and atomically persists dates.
 const rpc=one(find(priced,x=>x.type==='CallExpression'&&x.arguments.some(a=>lit(a,'coser_register_native_event'))),'NATIVE_RPC').node;
 const idx=rpc.arguments.findIndex(a=>lit(a,'coser_register_native_event')),args=rpc.arguments[idx+1],q=prop(args,'p_entries')?.value?.object?.name,re=rpc.arguments[0]?.name;
 if(!q||!re||args?.type!=='ObjectExpression'||!prop(args,'p_price_revision'))throw Error('DATE_RPC_SHAPE');
 const base=text(rpc),literal=rpc.arguments[idx],argEnd=args.end-rpc.start-1,literalStart=literal.start-rpc.start,literalEnd=literal.end-rpc.start;
 const tail=source.slice(args.properties.at(-1).end,args.end-1);if(!/^\s*,?\s*$/.test(tail))throw Error('DATE_RPC_TAIL');const next=base.slice(0,argEnd)+(tail.includes(',')?'':',')+'p_availability:'+q+'.nativeDateAvailability'+base.slice(argEnd);
 const dated=next.slice(0,literalStart)+"'coser_register_native_event_dates'"+next.slice(literalEnd);
 replace('native-date-rpc',rpc,`(__blNativeCoserDateEnabled(${re})?(${q}.nativeDateAvailability?${dated}:{ok:false,code:'invalid'}):${base})`);
 // Existing mapped staff and owner projections whitelist only new date fields from verified mapped rows.
 for(const [label,ownerName] of [['staff','safeRows2'],['owner','ownMine2']]){
  const o=owned(ownerName),mapping=one(find(o,x=>x.type==='CallExpression'&&id(x.callee,'nativeCoserMapping')&&x.arguments.length===1),'MAPPING_'+label);
  const entry=mapping.node.arguments[0],obj=one(mapping.parents.filter(x=>x.type==='ObjectExpression'&&x.properties.some(p=>p.type==='SpreadElement'&&p.argument===mapping.node)),'MAPPING_OBJECT_'+label);
  if(!id(entry))throw Error('DATE_MAPPING_ENTRY');
  append('date-'+label+'-projection',obj,`...__blNativeCoserDateProjection(${entry.name})`);
 }
 // New dedicated write route in canonical default fetch, preserving existing auth/privacy gates.
 const root=one(find(ast,x=>x.type==='VariableDeclarator'&&id(x.id,'huanri_entry_122fdb43_76c4_430c_a3e8_9a03ebd6c1c4_default')),'ROOT').node.init;
 const rf=prop(root,'fetch')?.value,actionDecl=one(find(rf,x=>x.type==='VariableDeclaration'&&x.declarations.some(d=>id(d.id,'action'))),'ROOT_ACTION').node;
 if(!id(rf.params[0])||!id(rf.params[1]))throw Error('DATE_ROOT_PARAMS');
 insert('date-assignment-route',actionDecl.end,`\nif(action==='coserAssignDate')return __blNativeCoserAssign(${rf.params[0].name},${rf.params[1].name});\n`);
 const helpers=`
const __blCoserKinds=['solo','duo','talent','debut','photographer'];
function __blNativeCoserDateEnabled(env){return __blNativeCoserEnabled(env)&&env?.COSER_NATIVE_DATE_READY==='true';}
function __blCoserDateValid(x){return typeof x==='string'&&/^\\d{4}-\\d{2}-\\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;}
function __blCoserDateList(x,empty){if(!Array.isArray(x)||x.length>31||(!empty&&!x.length)||!x.every(__blCoserDateValid)||new Set(x).size!==x.length)return null;return [...x].sort();}
async function __blNativeCoserReadDates(env){try{if(!__blNativeCoserDateEnabled(env))return null;const raw=await dbRpc(env,'coser_native_available_settings',{p_t:'tuibile',p_s:'SES_46f5567c897d42a181d6'}),a=raw?.availability;if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).length!==__blCoserKinds.length)return null;const out={};for(const k of __blCoserKinds){const d=__blCoserDateList(a[k],true);if(!d)return null;out[k]=d;}return out;}catch{return null;}}
function __blNativeCoserDateProjection(x){if(!nativeCoserMapping(x).registrationId||!__blCoserKinds.includes(x?.kind))return {};const d=__blCoserDateList(x.availability,false);if(!d)return {};if(x.kind==='photographer')return x.assignedDate==null?{availability:d}:{};if(!Object.hasOwn(x,'assignedDate')||!(x.assignedDate===null||d.includes(x.assignedDate)))return {};return {availability:d,assignedDate:x.assignedDate};}
async function __blNativeCoserAssign(req,env){
 const origin=req.headers.get('origin');const h=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'});if(origin&&origin!=='https://2b-love.com'&&origin!=='https://www.2b-love.com')return new Response(JSON.stringify({ok:false,error:'沒有權限'}),{status:403,headers:h});if(origin){h.set('Access-Control-Allow-Origin',origin);h.set('Access-Control-Allow-Methods','POST, OPTIONS');h.set('Access-Control-Allow-Headers','Content-Type');}
 const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:h});if(req.method==='OPTIONS')return new Response(null,{status:204,headers:h});if(req.method!=='POST')return reply(405,{ok:false,error:'不支援此方法'});if(!__blNativeCoserDateEnabled(env))return reply(503,{ok:false,error:'日期設定尚未開放'});
 try{const b=await req.json();if(b?.tenant!=='tuibile'||b?.sessionId!=='SES_46f5567c897d42a181d6'||typeof b.receipt!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(b.receipt)||!['solo','duo','talent','debut'].includes(b.kind)||!Object.hasOwn(b,'assignedDate')||!Object.hasOwn(b,'expectedAssignedDate')||!(b.assignedDate===null||__blCoserDateValid(b.assignedDate))||!(b.expectedAssignedDate===null||__blCoserDateValid(b.expectedAssignedDate)))return reply(400,{ok:false,error:'請確認活動及日期資料'});
 const staff=await loadFreshAdminAuthorization(env,b.email,b.token,b.tenant);if(!staff?.staffId||staff.tenantId!==b.tenant||!_authAllowsSession(staff,b.sessionId))return reply(403,{ok:false,error:'沒有此場次權限'});if(staff.role==='session_coordinator'){if(!Array.isArray(staff.allowedSessionIds)||!staff.allowedSessionIds.includes(b.sessionId)||staff.coordinatorCanReview!==true)return reply(403,{ok:false,error:'沒有此場次審核權限'});}else if(staff.capabilities?.canManageRegistrations!==true)return reply(403,{ok:false,error:'沒有此場次審核權限'});
 const r=await dbRpc(env,'coser_native_assign_date',{p_t:b.tenant,p_s:b.sessionId,p_r:b.receipt,p_k:b.kind,p_expected:b.expectedAssignedDate,p_date:b.assignedDate,p_actor:String(staff.staffId)});
 if(r?.ok===true&&r.assignedDate===b.assignedDate)return reply(200,{ok:true,assignedDate:r.assignedDate,replayed:r.replayed===true});
 const codes=['stale','not-accepted','availability-missing','invalid-date','attendance-exists'];const code=codes.includes(r?.code)?r.code:'unconfirmed';return reply(409,{ok:false,code,error:'未變更日期，請重新整理並確認報名狀態及可參加日期'});
 }catch{return reply(503,{ok:false,error:'暫時無法確認日期，請重新整理'});}
}
`;
 insert('date-private-helpers',source.length,helpers);
 edits.sort((a,b)=>a.start-b.start||a.end-b.end);let out='',pos2=0,shift=0,undo=[];
 for(const e of edits){if(e.start<pos2||source.slice(e.start,e.end)!==e.original)throw Error('DATE_OVERLAP');out+=source.slice(pos2,e.start)+e.replacement;undo.push({...e,start:e.start+shift,end:e.start+shift+e.replacement.length});shift+=e.replacement.length-(e.end-e.start);pos2=e.end;}out+=source.slice(pos2);parse(out,AST);
 let back=out;for(const e of undo.reverse())back=back.slice(0,e.start)+e.original+back.slice(e.end);if(back!==source)throw Error('DATE_INVERSE');
 if(onEdits)onEdits(edits);return {candidate:out,edits,report:{beforeSha:sha(source),afterSha:sha(out),exactInverse:true,editCount:edits.length,labels:edits.map(e=>e.label)}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){try{const [,,input,output]=process.argv;const r=coserNativeDateEdits(readFileSync(input,'utf8'));if(output)writeFileSync(output,r.candidate,{flag:'wx',mode:0o600});console.log(JSON.stringify(r.report));}catch(e){console.log(JSON.stringify({passed:false,diagnostic:/^DATE_[A-Za-z0-9_]+$/.test(e?.message||'')?e.message:'DATE_BLOCKED'}));process.exitCode=2;}}
