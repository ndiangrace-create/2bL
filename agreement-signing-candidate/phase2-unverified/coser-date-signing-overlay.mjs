// Isolated exact current canonical Coser date receipt signing bridge.
import {parse} from 'acorn';import {createHash} from 'node:crypto';
const ACTIVE='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165',AST={ecmaVersion:'latest',sourceType:'module'},FUN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const sha=s=>createHash('sha256').update(s).digest('hex'),id=(n,v)=>n?.type==='Identifier'&&(!v||n.name===v),key=p=>p?.computed?null:p?.key?.name??p?.key?.value;
const prop=(o,k)=>o?.type==='ObjectExpression'?o.properties.find(p=>p.type==='Property'&&key(p)===k):null;
const member=(n,o,k)=>n?.type==='MemberExpression'&&!n.computed&&id(n.object,o)&&id(n.property,k);
function walk(n,f,p=[]){if(!n?.type)return;f(n,p);for(const [k,v] of Object.entries(n)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))for(const c of v)walk(c,f,[...p,n]);else if(v?.type)walk(v,f,[...p,n]);}}
function find(n,f){let a=[];walk(n,(x,p)=>{if(f(x,p))a.push({node:x,parents:p});});return a;}
function one(a,l){if(a.length!==1)throw Error('SIG_COSER_UNIQUE_'+l);return a[0];}
export function canonicalCoserDateSigningEdits(source,{onEdits=null}={}){
 if(sha(source)!==ACTIVE)throw Error('SIG_COSER_PIN');if(source.includes('__blCoserNativeSign'))throw Error('SIG_COSER_APPLIED');
 const ast=parse(source,AST),txt=n=>source.slice(n.start,n.end),edits=[];
 const owner=n=>one(find(ast,x=>x.type==='FunctionDeclaration'&&id(x.id,n)),n).node;
 const add=(label,start,end,replacement)=>edits.push({label,start,end,original:source.slice(start,end),replacement});
 const insert=(label,pos,replacement)=>add(label,pos,pos,replacement);
 const append=(label,obj,code)=>{if(obj?.type!=='ObjectExpression'||!obj.properties.length)throw Error('SIG_COSER_OBJECT');const last=obj.properties.at(-1),tail=source.slice(last.end,obj.end-1);if(!/^\s*,?\s*$/.test(tail))throw Error('SIG_COSER_OBJECT_TAIL');insert(label,obj.end-1,(tail.includes(',')?'':',')+code);};
 const wire=owner('wireCoserStaging2'),handle=owner('makeCoserAdapter2');
 const wa=one(find(wire,x=>x.type==='CallExpression'&&id(x.callee,'makeCoserAdapter2')&&prop(x.arguments[0],'nativeRegistration')&&prop(x.arguments[0],'readAvailability')),'WIRE_ADAPTER').node;
 const fetch=one(find(wire,(x,p)=>FUN.has(x.type)&&p.at(-1)?.type==='Property'&&key(p.at(-1))==='fetch'&&x.start<wa.start&&x.end>wa.end),'WIRE_FETCH').node;
 const env=fetch.params[1]?.name;if(!id(fetch.params[1]))throw Error('SIG_COSER_ENV');
 const core=one(find(fetch,x=>x.type==='VariableDeclarator'&&id(x.id,'core')&&x.init?.type==='AwaitExpression'&&x.start<wa.start),'CORE_DEP').node;
 append('coser-date-signing-dependency',wa.arguments[0],`blAgreementNativeDateReceive:__blCoserNativeSign(${env},{dbRpc,verifyMemberSessionToken,readPublicSettings:${core.id.name}.readPublicSettings.bind(${core.id.name})})`);
 const h=one(find(handle,x=>FUN.has(x.type)&&id(x.id,'handle')),'HANDLE').node;
 const r=one(find(h,x=>x.type==='VariableDeclarator'&&id(x.id,'__blNativeResult')&&x.init?.type==='AwaitExpression'&&member(x.init.argument?.callee,'deps','receiveTeamOnce')&&prop(x.init.argument.arguments[0],'nativeRegistration')&&prop(x.init.argument.arguments[0],'nativeDateAvailability')),'NATIVE_RECEIPT').node;
 const call=r.init.argument,args=call.arguments[0],params=h.params;if(!id(params[1],'identity')||!id(handle.params[0],'deps'))throw Error('SIG_COSER_IDENTITY_BINDING');
 const block=one(find(h,x=>x.type==='BlockStatement'&&x.body.some(s=>s.type==='VariableDeclaration'&&s.declarations.includes(r))),'NATIVE_BLOCK').node;
 const reviewDecl=one(find(h,x=>x.type==='VariableDeclarator'&&id(x.id,'reviewed')&&x.start<r.start),'COMPILED_REVIEWED').node;
 if(reviewDecl.init?.type!=='ObjectExpression')throw Error('SIG_COSER_REVIEWED');
 add('canonical-date-receipt-hook',call.start,call.end,`(typeof deps.blAgreementNativeDateReceive==='function'?deps.blAgreementNativeDateReceive({binding:${txt(args)},reviewed,memberToken:identity?.memberToken}):${txt(call)})`);
 const projection=one(find(block,x=>x.type==='ExpressionStatement'&&x.expression?.type==='AssignmentExpression'&&member(x.expression.left?.object,'__blNativeProjected','body')&&id(x.expression.left.property,'registrations')),'NATIVE_RESULT').node;
 insert('canonical-signing-own-descriptors',projection.end,`\nif(typeof deps.blAgreementNativeDateReceive==='function'&&Array.isArray(__blNativeResult.agreementSigning)){__blNativeProjected.body.agreementSigning=__blNativeResult.agreementSigning;__blNativeProjected.body.agreementSigningState=__blNativeResult.agreementSigningState;}\n`);
 const result=one(find(fetch,x=>x.type==='VariableDeclaration'&&x.declarations.some(d=>id(d.id,'result')&&d.init?.type==='AwaitExpression'&&id(d.init.argument?.callee,'adapter'))),'WIRE_RESULT').node;
 insert('canonical-owner-mine-descriptors',result.end,`\nif(action==='mine'&&result?.status===200&&result?.body)result.body=await __blCoserSigningMine(${env},p,result.body,{dbRpc,verifyMemberSessionToken});\n`);
 insert('isolated-coser-signature-import',source.length,"\nimport {createCanonicalCoserDateSigningReceive as __blCoserNativeSign,enrichCoserSigningMine as __blCoserSigningMine} from './coser-native-dates-signing.mjs';\n");
 edits.sort((a,b)=>a.start-b.start);let out='',pos=0,shift=0,inv=[];
 for(const e of edits){if(e.start<pos||source.slice(e.start,e.end)!==e.original)throw Error('SIG_COSER_OVERLAP');out+=source.slice(pos,e.start)+e.replacement;inv.push({...e,start:e.start+shift,end:e.start+shift+e.replacement.length});shift+=e.replacement.length-(e.end-e.start);pos=e.end;}out+=source.slice(pos);parse(out,AST);let back=out;for(const e of inv.reverse())back=back.slice(0,e.start)+e.original+back.slice(e.end);if(back!==source)throw Error('SIG_COSER_INVERSE');
 if(onEdits)onEdits(edits);return {candidate:out,edits,report:{beforeSha:sha(source),afterSha:sha(out),editCount:edits.length,exactInverse:true}};
}
