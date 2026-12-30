// Exact active source metadata only; no source excerpts.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parse} from 'acorn';
const source=readFileSync(process.argv[2],'utf8'),sha=x=>createHash('sha256').update(x).digest('hex');
if(sha(source)!=='2ee898e6bce6a5adc07b757c3b6c019e95eb0f0ede92eebe1d6305d5271499b0')throw Error('DATE_PROBE_PIN');
const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});
const FN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const keys=new Set(['availability','availableDates','activityDate','activityDates','eventDates','stageDate','assignedDate','selectedDates','requestedDates','date','dates','registerCoserEvent','coser_register_native_event']);
const allowed=new Set(['availability','availableDates','activityDate','activityDates','eventDates','stageDate','assignedDate','selectedDates','requestedDates','registerCoserEvent','coser_register_native_event']);
const safe=x=>typeof x==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,80}$/.test(x)?x:null;
function owner(n,p){if(n.id?.name)return safe(n.id.name);if(p?.type==='VariableDeclarator')return safe(p.id?.name);if(p?.type==='Property')return safe(p.key?.name??p.key?.value);return null;}
const rows=new Map(),decls=new Map();
function visit(n,ps=[]){if(!n?.type)return;
 const chain=ps.map((p,i)=>FN.has(p.type)?owner(p,ps[i-1]):null).filter(Boolean).slice(-4);
 if(FN.has(n.type)){const name=owner(n,ps.at(-1));if(name&&/coser|staging|teamonce|fullsnapshot|safeRows|ownMine|pricing|native/i.test(name)){const v=decls.get(name)||[];v.push({shape:n.type,params:n.params?.map(x=>x.type==='Identifier'?safe(x.name):x.type),sha256:sha(source.slice(n.start,n.end))});decls.set(name,v);}}
 let k=null;if(n.type==='Property'||n.type==='MemberExpression'){const q=n.type==='Property'?n.key:n.property;k=q?.name??q?.value;}else if(n.type==='Literal'&&typeof n.value==='string')k=n.value;
 if(keys.has(k)&&chain.length&&(allowed.has(k)||chain.some(x=>/coser|staging|teamonce|fullsnapshot|safeRows|ownMine|pricing|native/i.test(x)))){const sig=JSON.stringify({field:k,kind:n.type,chain,valueType:n.type==='Property'?n.value?.type:null});rows.set(sig,(rows.get(sig)||0)+1);}
 for(const [k,v] of Object.entries(n)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))for(const c of v)visit(c,[...ps,n]);else if(v?.type)visit(v,[...ps,n]);}}
visit(ast);const result=[...rows].map(([k,count])=>({...JSON.parse(k),count})).filter(x=>x.chain.some(n=>/coser|staging|teamonce|fullsnapshot|safeRows|ownMine|pricing|native|project|valid|stage/i.test(n)));
const keep=['makeCoserAdapter2','candidateRpcBindings2','candidateTeamOnceBindings2','wireCoserStaging2','wireCoserStaffStaging2','withContestPricingBindings','projectFullSnapshot','safeRows2','ownMine2','__blNativeCoserEnabled','hRegister','hRegisterBundle','hOnsiteRegs','hSafeDuplicateMemberCleanup','hGetFoodSafetyProof','hGetStallDisplayPhoto','hPreviewVendorRegistrationEmail','hSendVendorRegistrationEmail'];
console.log(JSON.stringify({pin:sha(source),owners:[...decls].filter(([n])=>keep.includes(n)).map(([name,shapes])=>({name,shapes})),fields:result.slice(0,120),truncated:result.length>120}));
