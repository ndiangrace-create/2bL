import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const acorn=require(process.env.ACORN_PATH||'acorn');
assert.equal(acorn.version,'8.15.0','parser version');
const sha=s=>createHash('sha256').update(s).digest('hex');
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const parse=s=>acorn.parse(s,{ecmaVersion:'latest',sourceType:'module'});
const activeHash='5c730128132afd4b5dc49c006f64d985ef29cba68bd3e03370f1517b0392e1f5';
function walk(n,f,p=[]){if(!n?.type)return;f(n,p);for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(x=>walk(x,f,[...p,n]));else if(v&&typeof v==='object')walk(v,f,[...p,n]);}}
const all=(t,p)=>{const a=[];walk(t,(n,ps)=>{if(p(n,ps))a.push({n,ps});});return a;};
function one(t,p,name){const a=all(t,p);assert.equal(a.length,1,name+': '+a.length);return a[0];}
const functionRef=(t,name)=>one(t,n=>(n.type==='FunctionDeclaration'||n.type==='VariableDeclarator')&&n.id?.name===name,name);
function body(f){let n=f.n.type==='FunctionDeclaration'?f.n:f.n.init;if(n?.type==='CallExpression'&&n.callee?.name==='__name'){assert.equal(n.arguments.length,2);assert.equal(n.arguments[1]?.value,f.n.id.name);n=n.arguments[0];}assert.ok(n?.async&&n.body?.type==='BlockStatement','unsupported declaration');return n.body;}
function normal(n){if(Array.isArray(n))return n.map(normal);if(!n||typeof n!=='object')return n;return Object.fromEntries(Object.entries(n).filter(([k])=>!['start','end','loc','range','raw'].includes(k)).map(([k,v])=>[k,normal(v)]));}
const same=(a,b,l)=>assert.deepEqual(normal(a),normal(b),l);
const lit=(n,v)=>n?.type==='Literal'&&n.value===v;
const snippet=(s,n)=>s.slice(n.start,n.end);
function plan(source,reference,candidate,{live=false}={}){
 assert.equal(gitBlob(reference),'8e7d23a56a3a33f51d929d5e09b7bb236ca551a3','tracked source');
 assert.equal(gitBlob(candidate),'0f87f149663b36ae7dd457812bfa1af316131dbe','reviewed candidate');
 if(live)assert.equal(sha(source),activeHash,'active source fingerprint');
 const a=parse(source),r=parse(reference),c=parse(candidate),edits=[];
 const replace=(n,text,name)=>edits.push({start:n.start,end:n.end,old:snippet(source,n),text,name});
 const insert=(i,text,name)=>replace({start:i,end:i},text,name);
 const fn=(t,n)=>body(functionRef(t,n));
 const matched=(t,p,n)=>one(t,p,n).n;
 const fget=functionRef(a,'hGetAgreementTemplate'), fcreate=functionRef(c,'hCreateAgreementTemplate');
 same(body(fget),fn(r,'hGetAgreementTemplate'),'legacy template list must match reviewed source');
 replace(body(fget),snippet(candidate,fn(c,'hGetAgreementTemplate')),'template-list');
 assert.equal(all(a,n=>(n.type==='VariableDeclarator'||n.type==='FunctionDeclaration')&&n.id?.name==='hCreateAgreementTemplate').length,0);
 // Input variable wrapper is accepted only with an ordinary declaration/body; source must preserve lexical function bindings.
 const afterGet=fget.n.type==='VariableDeclarator'?fget.ps.at(-1):fget.n;
 assert.ok(['VariableDeclaration','FunctionDeclaration'].includes(afterGet.type));insert(afterGet.end,'\n'+snippet(candidate,fcreate.n)+'\n','template-create');
 const owner=matched(a,n=>n.type==='VariableDeclarator'&&n.id?.name==='TENANT_OWNER_ACTIONS','owner actions');
 assert.equal(owner.init?.type,'NewExpression');assert.equal(owner.init.callee.name,'Set');
 const opts=owner.init.arguments[0];assert.equal(opts.type,'ArrayExpression');assert.ok(!opts.elements.some(n=>lit(n,'createAgreementTemplate')));
 const ownerSave=matched(opts,n=>lit(n,'saveAgreementTemplate'),'owner existing save');insert(ownerSave.end,', "createAgreementTemplate"','owner-create');
 const rs=t=>matched(fn(t,'routePost'),n=>n.type==='SwitchCase'&&lit(n.test,'saveAgreementTemplate'),'save dispatcher');
 same(rs(a),rs(r),'existing save case'); const createCase=matched(fn(c,'routePost'),n=>n.type==='SwitchCase'&&lit(n.test,'createAgreementTemplate'),'create dispatcher');
 insert(rs(a).start,snippet(candidate,createCase)+'\n','create-dispatch');
 const slot=t=>matched(fn(t,'hSaveAgreementTemplate'),n=>n.type==='VariableDeclarator'&&n.id?.name==='slot','slot variable');
 same(slot(a).init,slot(r).init,'existing slot default');replace(slot(a).init,snippet(candidate,slot(c).init),'legacy-slot-expr');
 const slotGuard=t=>matched(fn(t,'hSaveAgreementTemplate'),n=>n.type==='IfStatement'&&all(n.test,x=>x.type==='Identifier'&&x.name==='slot').length>=2,'slot validation');
 same(slotGuard(a),slotGuard(r),'existing slot guard');replace(slotGuard(a),snippet(candidate,slotGuard(c)),'legacy-slot-guard');
 const enabled=t=>matched(fn(t,'hSaveAgreementTemplate'),n=>n.type==='IfStatement'&&all(n.test,x=>x.type==='MemberExpression'&&x.property?.name==='AGREEMENT_TEMPLATE_V2_ENABLED').length===1,'save flag guard');
 const slotDecl=one(fn(a,'hSaveAgreementTemplate'),n=>n.type==='VariableDeclaration'&&n.declarations.some(x=>x.id?.name==='slot'),'slot decl').n;
 insert(slotDecl.start,snippet(candidate,enabled(c))+'\n','legacy-write-protection');
 const write=t=>matched(fn(t,'hUpdateSession'),n=>n.type==='ExpressionStatement'&&n.expression?.type==='AwaitExpression'&&n.expression.argument?.callee?.name==='dbUpdate'&&lit(n.expression.argument.arguments[1],'sessions'),'session write');
 same(write(a),write(r),'session write');const snap=matched(fn(c,'hUpdateSession'),n=>n.type==='IfStatement'&&all(n.test,x=>x.type==='MemberExpression'&&x.property?.name==='AGREEMENT_TEMPLATE_V2_ENABLED').length===1,'snapshot guard');
 for(const name of ['patch','TENANT'])assert.equal(all(fn(a,'hUpdateSession'),n=>n.type==='VariableDeclarator'&&n.id?.name===name).length,1,'snapshot binding '+name);
 // New guard expects 'patch' and 'TENANT' in the existing lexical scope; verify the underlying definitions and parameter list.
 for(const name of ['patch','TENANT']){const pred=n=>n.type==='VariableDeclarator'&&n.id?.name===name;same(matched(fn(a,'hUpdateSession'),pred,name),matched(fn(r,'hUpdateSession'),pred,'ref '+name),name+' initializer');}
 insert(write(a).start,snippet(candidate,snap)+'\n','snapshot');
 const fallback=t=>matched(fn(t,'hGetSessionAgreement'),n=>n.type==='CallExpression'&&n.callee?.property?.name==='find','public fallback');
 same(fallback(a),fallback(r),'existing public fallback');replace(fallback(a).arguments[0],snippet(candidate,fallback(c).arguments[0]),'public-fallback');
 if(live){
 const protect=all(a,n=>((n.type==='FunctionDeclaration'||n.type==='VariableDeclarator')&&/member.*cleanup/i.test(n.id?.name||''))||(n.type==='SwitchCase'&&/member.*cleanup/i.test(n.test?.value||'')));
 assert.ok(protect.some(x=>x.n.type==='SwitchCase')&&protect.some(x=>x.n.type!=='SwitchCase'),'active cleanup function and route not proven');for(const {n} of protect)assert.ok(edits.every(e=>e.end<=n.start||e.start>=n.end),'cleanup overlap');}
 edits.sort((x,y)=>x.start-y.start||x.end-y.end);
 let out='',cursor=0;const reverse=[];
 for(const e of edits){assert.ok(e.start>=cursor,'overlap '+e.name);out+=source.slice(cursor,e.start);const x=out.length;out+=e.text;reverse.push({a:x,b:x+e.text.length,old:e.old});cursor=e.end;}
 out+=source.slice(cursor);let restored=out;for(const e of [...reverse].reverse())restored=restored.slice(0,e.a)+e.old+restored.slice(e.b);
 assert.equal(restored,source,'exact reverse');parse(out);
 return {out,edits:edits.map(e=>e.name),inputHash:sha(source),outputHash:sha(out),reversible:true};
}
export {plan};
const args=process.argv.slice(2);
if(args[0]==='--live'){
 const [_,input,before,after,output]=args;assert.ok(input&&before&&after&&output);assert.notEqual(path.resolve(input),path.resolve(output));
 const bytes=fs.readFileSync(input);const text=bytes.toString('utf8');assert.ok(Buffer.from(text).equals(bytes),'source must be UTF8 byte-exact');
 const {out,...meta}=plan(text,fs.readFileSync(before,'utf8'),fs.readFileSync(after,'utf8'),{live:true});
 fs.writeFileSync(output,out,{flag:'wx'});console.log(JSON.stringify(meta));
}
