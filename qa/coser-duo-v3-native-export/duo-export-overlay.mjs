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
 const n=hits[0],f=n.init.callee;assert.equal(f.body.type,'BlockStatement');assert.equal(n.init.arguments.length,0);
 const ret=f.body.body.at(-1);assert(ret?.type==='ReturnStatement'&&ret.argument?.type==='CallExpression'&&ret.argument.arguments.length===2,'binding shape');
 assert(ret.argument.arguments[0].type==='Identifier'&&ret.argument.arguments[1].type==='ObjectExpression','binding args');
 const properties=ret.argument.arguments[1].properties.map(p=>p.key?.name??p.key?.value);assert.deepEqual(properties.sort(),['_authAllowsSession','dbRpc','loadFreshAdminAuthorization'].sort());
 const argText=ret.argument.arguments.map(a=>src.slice(a.start,a.end)).join(',');
 const once=(s,a,b)=>{assert.equal(s.split(a).length,2);return s.replace(a,b);};
 const h=once(once(handler,'export async function projectFullSnapshot','async function projectFullSnapshot'),'export function wrapCoserFullExport','function wrapCoserFullExport');
 const b=once(once(binding,"import {wrapCoserFullExport} from './full-export.mjs';",''),'export function bindCoserFullExport','function bindCoserFullExport');
 const replacement='(()=>{\n'+h+'\n'+b+'\nreturn bindCoserFullExport('+argText+');\n})()';
 const edit={start:n.init.start,end:n.init.end,original:src.slice(n.init.start,n.init.end),replacement,label:'duo-v3-existing-owner-export'};
 const out=src.slice(0,edit.start)+replacement+src.slice(edit.end);
 assert.equal(out.slice(0,edit.start)+edit.original+out.slice(edit.start+replacement.length),src);parse(out,{sourceType:'module',ecmaVersion:'latest'});
 if(onEdits)onEdits([edit]);
 return {out,meta:{inputHash:sha(src),outputHash:sha(out),edits:1,exactInverse:true}};
}
if(process.argv[1]&&process.argv[1].endsWith('duo-export-overlay.mjs')){try{const [,,base,h,b,out]=process.argv;const r=patchDuoFullExport(fs.readFileSync(base,'utf8'),fs.readFileSync(h,'utf8'),fs.readFileSync(b,'utf8'));fs.writeFileSync(out,r.out,{mode:0o600,flag:'wx'});console.log(JSON.stringify(r.meta));}catch(e){console.error('DUO_EXPORT_OVERLAY_BLOCKED '+(/^(source pin|export owner scope|binding shape|binding args)$/.test(e?.message)?e.message:'bounded-assert'));process.exitCode=1;}}
