// Narrow exact-base replacement of existing secure owner export IIFE, no alternate endpoint.
import fs from 'node:fs';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
const {parse}=createRequire(import.meta.url)(process.env.ACORN_PATH||'acorn');
const sha=s=>createHash('sha256').update(s).digest('hex');
const allowed=new Set(['c5baa7ea1db5934f6ca0d21b9ff5260b4b58cb011d333731e87332668ed56294','792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165']);
export function patchDuoFullExport(src,handler,binding,{onEdits=null,expectedSourceSha=null}={}){
 assert(allowed.has(sha(src))||expectedSourceSha===sha(src),'source pin');
 const ast=parse(src,{sourceType:'module',ecmaVersion:'latest'}),hits=[];
 function visit(n){if(!n?.type)return;if(n.type==='VariableDeclarator'&&n.id?.type==='Identifier'&&n.init?.type==='CallExpression'&&['ArrowFunctionExpression','FunctionExpression'].includes(n.init.callee?.type)){const raw=src.slice(n.init.start,n.init.end);if(raw.includes('coser_full_export_snapshot')&&raw.includes('COSER_FULL_EXPORT_READY')&&raw.includes('coser-team-once-1'))hits.push(n);}for(const[k,v]of Object.entries(n)){if(['start','end'].includes(k))continue;if(Array.isArray(v))v.forEach(visit);else if(v?.type)visit(v);}}visit(ast);
 // Only the exact innermost original export IIFE, not any surrounding bundle wrapper.
 hits.sort((a,b)=>(a.init.end-a.init.start)-(b.init.end-b.init.start));
 assert(hits.length>=1&&hits.filter(n=>n.init.end-n.init.start===hits[0].init.end-hits[0].init.start).length===1,'export owner scope');
 const n=hits[0],f=n.init.callee;assert.equal(f.body.type,'BlockStatement');
 function nodes(root,p){const a=[];function w(x){if(!x?.type)return;if(p(x))a.push(x);for(const v of Object.values(x)){if(Array.isArray(v))v.forEach(w);else if(v?.type)w(v)}}w(root);return a}
 function one(root,p){const a=nodes(root,p);assert.equal(a.length,1);return a[0]}
 const old=src.slice(n.init.start,n.init.end);assert(!old.includes('duoRepresentativeConsent')&&!old.includes('coser_full_export_snapshot_v3'));
 const open=one(f,x=>x.type==='FunctionDeclaration'&&x.id?.name==='openEnvelope');
 const project=one(f,x=>x.type==='FunctionDeclaration'&&x.id?.name==='projectFullSnapshot');
 assert(src.slice(project.start,project.end).includes('assignedDate')&&src.slice(project.start,project.end).includes('availability'),'date preservation');
 const ret=one(open,x=>x.type==='ReturnStatement'&&x.argument?.type==='ConditionalExpression'&&/value\s*\.\s*map\(\s*player\s*\)/.test(src.slice(x.start,x.end)));
 const dec=one(project,x=>x.type==='VariableDeclaration'&&x.declarations.length===1&&x.declarations[0].id?.name==='players'&&src.slice(x.start,x.end).includes('openEnvelope'));
 const primary=one(project,x=>x.type==='IfStatement'&&/\[\s*1\s*,\s*2\s*\]\s*\.\s*includes\(\s*source\s*\.\s*primary\s*\)/.test(src.slice(x.test.start,x.test.end)));
 const door=one(project,x=>x.type==='IfStatement'&&/typeof\s+source\s*\.\s*acceptDoor\s*===\s*['"]boolean['"]/.test(src.slice(x.test.start,x.test.end)));
 const projection=one(project,x=>x.type==='CallExpression'&&x.callee?.object?.name==='entries'&&x.callee?.property?.name==='push'&&x.arguments.length===1&&x.arguments[0]?.type==='ObjectExpression').arguments[0];
 assert(projection.properties.some(x=>x.key?.name==='availability')&&projection.properties.some(x=>x.key?.name==='assignedDate'),'date projection');
 const rpc=one(f,x=>x.type==='Literal'&&x.value==='coser_full_export_snapshot');
 const block=(a,b)=>{assert.equal(handler.split(a).length,2);const tail=handler.split(a)[1];assert(tail.includes(b));return a+tail.slice(0,tail.indexOf(b))};
 const helpers=block("const REP_VERSION=","const player=");
 const opened=block("if(row.kind==='duo'){\n    if(!Array.isArray(value)","\n }catch{return null;}");
 const declaration=block('const opened=row.payloadAvailable','data.players=players??[];');
 const edits=[];
 function add(start,end,replacement,label){edits.push({start,end,original:src.slice(start,end),replacement,label})}
 add(open.start,open.start,helpers+'\n','duo-v3-helper');
 add(ret.start,ret.end,opened,'duo-v3-decryption');
 add(dec.start,dec.end,declaration,'duo-v3-projection');
 add(primary.start,primary.start,'if(opened?.teammate)data.primary=1;else ','duo-v3-primary');
 add(door.start,door.start,'if(opened?.teammate)data.acceptDoor=true;else ','duo-v3-arrival-consent');
 add(projection.end-1,projection.end-1,",...(row.submissionPending===true?{submissionPending:true}:{}),...(data.teammate?{duoRepresentativeConsent:copy(row.duoRepresentativeConsent,['accepted','version','acceptedAt','guardianPaperRequired'])}:{})",'duo-v3-owner-evidence');
 add(rpc.start,rpc.end,JSON.stringify('coser_full_export_snapshot_v3'),'duo-v3-scoped-snapshot');
 edits.sort((a,b)=>a.start-b.start);let out=src,shift=0,reverseEdits=[];
 for(const e of edits){const p=e.start+shift,q=e.end+shift;assert.equal(out.slice(p,q),e.original);out=out.slice(0,p)+e.replacement+out.slice(q);reverseEdits.push({start:p,end:p+e.replacement.length,replacement:e.original});shift+=e.replacement.length-e.original.length;}
 let reverse=out;for(const e of reverseEdits.reverse())reverse=reverse.slice(0,e.start)+e.replacement+reverse.slice(e.end);
 assert.equal(reverse,src);parse(out,{sourceType:'module',ecmaVersion:'latest'});
 if(onEdits)onEdits(edits);
 return {out,meta:{inputHash:sha(src),outputHash:sha(out),edits:7,exactInverse:true}};
}
if(process.argv[1]&&process.argv[1].endsWith('duo-export-overlay.mjs')){try{const [,,base,h,b,out]=process.argv;const r=patchDuoFullExport(fs.readFileSync(base,'utf8'),fs.readFileSync(h,'utf8'),fs.readFileSync(b,'utf8'));fs.writeFileSync(out,r.out,{mode:0o600,flag:'wx'});console.log(JSON.stringify(r.meta));}catch(e){console.error('DUO_EXPORT_OVERLAY_BLOCKED '+(/^(source pin|export owner scope|binding shape|binding args)$/.test(e?.message)?e.message:'bounded-assert'));process.exitCode=1;}}
