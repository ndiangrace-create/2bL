// Exact active owner-only export date projection. No change to auth, route, key handling, fees or private fields.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';
const require=createRequire(import.meta.url),acorn=require(process.env.ACORN_PATH||'acorn');
const sha=s=>createHash('sha256').update(s).digest('hex');
const ACTIVE_SHA='2ee898e6bce6a5adc07b757c3b6c019e95eb0f0ede92eebe1d6305d5271499b0';
const PROJECT_SHA='0cffcad70f501744cb772911ca0f49f1f7aa5c775b43ba823b58946cbaaad056';
let step='INPUT';const at=x=>step=x;
const parse=s=>acorn.parse(s,{ecmaVersion:'latest',sourceType:'module'});
function walk(n,f){if(!n?.type)return;f(n);for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(x=>walk(x,f));else if(v&&typeof v==='object')walk(v,f);}}
function one(t,p){let a=[];walk(t,n=>{if(p(n))a.push(n)});assert.equal(a.length,1);return a[0];}
const dateProjection=`
  // Date preference and actual organizer assignment have distinct semantics. Never infer historical dates.
  if(!Object.hasOwn(row,'availability')||!Object.hasOwn(row,'assignedDate'))throw Error('date snapshot unavailable');
  const allowedDate=d=>d==='2027-03-13'||d==='2027-03-14';
  const availability=Array.isArray(row.availability)&&row.availability.length>0&&row.availability.length<=2&&new Set(row.availability).size===row.availability.length&&row.availability.every(allowedDate)?[...row.availability].sort():null;
  const assignedDate=row.assignedDate===null?null:row.assignedDate;
  if(assignedDate!==null&&(row.kind==='photographer'||!allowedDate(assignedDate)||!availability?.includes(assignedDate)))throw Error('assigned date inconsistent');
  if(!availability)missing.push('可配合日期未保留或無法核實');
  `;
export function exportDateEdits(source,{onEdits=null,fixture=false}={}){
 at('ACTIVE_PIN');assert.equal(acorn.version,'8.15.0');if(!fixture)assert.equal(sha(source),ACTIVE_SHA);
 at('PROJECT_OWNER');const ast=parse(source),owner=one(ast,n=>n.type==='FunctionDeclaration'&&n.id?.name==='projectFullSnapshot');assert.equal(sha(source.slice(owner.start,owner.end)),PROJECT_SHA);
 at('PROJECT_ANCHORS');const declaration=one(owner,n=>n.type==='VariableDeclaration'&&n.declarations.length===1&&n.declarations[0].id?.name==='agreementVersion');
 const projection=one(owner,n=>n.type==='CallExpression'&&n.callee?.object?.name==='entries'&&n.callee?.property?.name==='push'&&n.arguments.length===1&&n.arguments[0].type==='ObjectExpression').arguments[0];
 assert.ok(declaration.start<projection.start&&projection.properties.some(x=>x.key?.name==='contestFeeTwd')&&projection.properties.some(x=>x.key?.name==='dataState'));
 assert.ok(!projection.properties.some(x=>['availability','assignedDate'].includes(x.key?.name)));
 const edits=[{start:declaration.start,end:declaration.start,original:'',replacement:dateProjection,label:'export-date-validated-fields'},{start:projection.end-1,end:projection.end-1,original:'',replacement:',availability,assignedDate',label:'export-date-output'}];
 at('EXACT_INVERSE');let out=source,rev=[];for(const e of [...edits].reverse()){out=out.slice(0,e.start)+e.replacement+out.slice(e.end);};let shift=0;for(const e of edits){rev.push({start:e.start+shift,end:e.start+shift+e.replacement.length});shift+=e.replacement.length;}let reverse=out;for(const e of [...rev].reverse())reverse=reverse.slice(0,e.start)+reverse.slice(e.end);assert.equal(reverse,source);parse(out);
 if(onEdits!==null){assert.equal(typeof onEdits,'function');onEdits(edits.map(x=>({...x})));}
 return {out,meta:{inputHash:sha(source),outputHash:sha(out),edits:2,exactInverse:true}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 try{const [,,base,output]=process.argv;assert.ok(base&&output&&resolve(base)!==resolve(output));const r=exportDateEdits(fs.readFileSync(base,'utf8'));fs.writeFileSync(output,r.out,{flag:'wx',mode:0o600});console.log(JSON.stringify(r.meta));}
 catch{console.error('EXPORT_DATE_PATCH_REJECTED:'+step);process.exitCode=1;}
}
