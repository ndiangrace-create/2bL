// Protected full export exact-active overlay. New route only, default disabled. Never send raw bundle to logs.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';
const require=createRequire(import.meta.url),acorn=require(process.env.ACORN_PATH||'acorn');
const sha=s=>createHash('sha256').update(s).digest('hex'),blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
let step='INPUT';
const at=x=>step=x;
export function fullExportOverlay(source,handler,binding,{onEdits=null}={}){
 at('PINS');assert.equal(sha(source),'13677d487a91abad168d4e181a621c8acb4e85607420d6c5aadeb788c06b962b');assert.equal(blob(handler),'cbbc9a720b5b5caef2028ac5163f551654f01a31');assert.equal(blob(binding),'12c828f2da5e69c7efb563f29efec8b55f033b8b');assert.equal(acorn.version,'8.15.0');
 at('PARSE');const parse=s=>acorn.parse(s,{sourceType:'module',ecmaVersion:'latest'}),ast=parse(source);
 const names=['dbRpc','loadFreshAdminAuthorization','_authAllowsSession'];
 at('TRUSTED_BINDINGS');for(const name of names){
  const matches=ast.body.flatMap(n=>n.type==='FunctionDeclaration'&&n.id?.name===name?[n]:n.type==='VariableDeclaration'?n.declarations.filter(d=>d.id?.name===name&&['FunctionExpression','ArrowFunctionExpression'].includes(d.init?.type)):[]);
  assert.equal(matches.length,1);
 }
 at('DEFAULT_EXPORT');const choices=[];
 for(const n of ast.body){
  if(n.type==='ExportDefaultDeclaration'&&n.declaration.type==='Identifier')choices.push({owner:n,local:n.declaration});
  if(n.type==='ExportNamedDeclaration'&&!n.source)for(const x of n.specifiers||[])if(x.exported?.name==='default'&&x.local.type==='Identifier')choices.push({owner:n,local:x.local});
 }
 assert.equal(choices.length,1);const {owner,local}=choices[0];
 assert.ok(owner.start<local.start&&local.start<owner.end);
 const baseName=local.name;
 const decls=ast.body.flatMap(n=>n.type==='VariableDeclaration'?n.declarations.filter(x=>x.id?.name===baseName):n.type==='FunctionDeclaration'&&n.id?.name===baseName?[n]:[]);
 assert.equal(decls.length,1);assert.ok(decls[0].start<owner.start);
 const wrappedName='__coserSecureFullExportWorker';
 assert.ok(!source.includes(wrappedName)&&!source.includes('COSER_FULL_EXPORT_READY')&&!source.includes('coser_full_export_snapshot'));
 function once(s,a,b){assert.equal(s.split(a).length,2);return s.split(a).join(b);}
 at('REVIEWED_MODULES');
 const h=once(once(handler,'export async function projectFullSnapshot','async function projectFullSnapshot'),'export function wrapCoserFullExport','function wrapCoserFullExport');
 const b=once(once(binding,"import {wrapCoserFullExport} from './full-export.mjs';",''),'export function bindCoserFullExport','function bindCoserFullExport');
 const insert='\nconst '+wrappedName+'=(()=>{\n'+h+'\n'+b+'\nreturn bindCoserFullExport('+baseName+',{dbRpc,loadFreshAdminAuthorization,_authAllowsSession});\n})();\n';
 at('SINGLE_SCOPE_INSERT');const out=source.slice(0,owner.start)+insert+source.slice(owner.start,local.start)+wrappedName+source.slice(local.end);
 at('EXACT_INVERSE');const pos=local.start+insert.length;let reverse=out.slice(0,pos)+baseName+out.slice(pos+wrappedName.length);reverse=reverse.slice(0,owner.start)+reverse.slice(owner.start+insert.length);assert.equal(reverse,source);parse(out);
 if(onEdits!==null){assert.equal(typeof onEdits,'function');onEdits([{start:owner.start,end:owner.start,original:'',replacement:insert,label:'full-export-wrapper'},{start:local.start,end:local.end,original:baseName,replacement:wrappedName,label:'full-export-default'}]);}
 return {out,meta:{inputHash:sha(source),outputHash:sha(out),edits:2,exactInverse:true}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 try{
  const [, ,base,h,b,output]=process.argv;assert.ok(base&&h&&b&&output);
  const result=fullExportOverlay(fs.readFileSync(base,'utf8'),fs.readFileSync(h,'utf8'),fs.readFileSync(b,'utf8'));
  fs.writeFileSync(output,result.out,{flag:'wx',mode:0o600});console.log(JSON.stringify(result.meta));
 }catch{console.error('FULL_EXPORT_OVERLAY_REJECTED:'+step);process.exitCode=1;}
}
