// Active Worker read-only overlay auditor/patch primitive.
// Candidate only: no current live bytes, no network, no deploy, no customer data.
// Acorn tokenizer/AST allows compiler whitespace/comment/quote and owner declaration shape variations.
import {createHash} from 'node:crypto';
import {parse,tokenizer} from 'acorn';
const opts={ecmaVersion:'latest',sourceType:'module',allowHashBang:true};
export const sha256=s=>createHash('sha256').update(s).digest('hex');
export {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const HEX=/^[a-f0-9]{64}$/;
const DECL=new Set(['const','let','var']);
const FUN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
function validatePin(source,beforeSha){
 if(typeof source!=='string'||!HEX.test(beforeSha??'')||sha256(source)!==beforeSha)throw Error('Active source hash mismatch; no source processed');
}
function tokenKey(token,decl=false){
 const label=token.type.label,v=token.value;
 if(decl&&(DECL.has(label)||(label==='name'&&v==='let')))return 'declaration';
 if(label==='string'||label==='name'||label==='privateId')return label+':'+JSON.stringify(v);
 if(label==='num'||label==='bigint')return label+':'+String(v);
 if(label==='regexp')return label+':'+String(v?.pattern??'')+'/'+String(v?.flags??'');
 if(label==='template'||label==='invalidTemplate')return label+':'+JSON.stringify(v);
 return v===undefined?label:label+':'+JSON.stringify(v);
}
function tokens(source){
 const it=tokenizer(source,opts),out=[];
 for(;;){const t=it.getToken();if(t.type.label==='eof')break;out.push(t);}
 return out;
}
function propertyName(n){if(!n)return null;if(n.type==='Identifier'||n.type==='PrivateIdentifier')return n.name;
 if(n.type==='Literal'&&typeof n.value==='string')return n.value;return null;}
function ownerInfo(node,ancestors,wrapperCallees){
 const parent=ancestors.at(-1),grand=ancestors.at(-2),great=ancestors.at(-3);
 const names=[];
 let binding=node;
 if(node.id?.name)names.push(node.id.name);
 const addBinding=(p,g)=>{
  if(p?.type==='VariableDeclarator'&&p.id?.type==='Identifier'){
   names.push(p.id.name);binding=g?.type==='VariableDeclaration'?g:p;
  }else if(p?.type==='AssignmentExpression'){
   if(p.left?.type==='Identifier')names.push(p.left.name);
   else if(p.left?.type==='MemberExpression'){const n=propertyName(p.left.property);if(n)names.push(n);}
   binding=p;
  }else if((p?.type==='Property'||p?.type==='MethodDefinition')&&p.value===node){const n=propertyName(p.key);if(n)names.push(n);binding=p;}
  else if((p?.type==='ExportNamedDeclaration'||p?.type==='ExportDefaultDeclaration')&&p.declaration===node)binding=p;
 };
 addBinding(parent,grand);
 // Only explicitly reviewed compiler wrapper callee may provide named owner context.
 // Do not identify arbitrary anonymous callbacks or guess renamed identifiers.
 if(parent?.type==='CallExpression'&&parent.arguments?.[0]===node&&parent.callee?.type==='Identifier'&&
    wrapperCallees.has(parent.callee.name)&&grand?.type==='VariableDeclarator'&&grand.init===parent){
  addBinding(grand,great);
  const label=parent.arguments[1];if(label?.type==='Literal'&&typeof label.value==='string'&&/^[A-Za-z_$][\w$]{0,159}$/.test(label.value))names.push(label.value);
 }
 return {names:[...new Set(names)],protectedStart:binding.start,protectedEnd:binding.end};
}
function indexSource(source,ownerWrapperCallees=[]){
 if(!Array.isArray(ownerWrapperCallees)||ownerWrapperCallees.length>20||ownerWrapperCallees.some(x=>typeof x!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(x)))throw Error('Explicit reviewed compiler wrapper name required');
 const wrapperCallees=new Set(ownerWrapperCallees),ast=parse(source,opts),ownerNodes=[];
 function walk(node,ancestors){
  if(!node||typeof node!=='object'||typeof node.type!=='string')return;
  if(FUN.has(node.type))ownerNodes.push({start:node.start,end:node.end,...ownerInfo(node,ancestors,wrapperCallees),shape:node.type});
  const next=[...ancestors,node];
  for(const key of Object.keys(node)){const v=node[key];
   if(Array.isArray(v)){for(const child of v)if(child?.type)walk(child,next);}
   else if(v?.type)walk(v,next);
  }
 }
 walk(ast,[]);
 return {source,tokens:tokens(source),ownerNodes,ast};
}
function owningChain(index,start,end){
 return index.ownerNodes.filter(n=>n.start<=start&&n.end>=end).sort((a,b)=>(a.end-a.start)-(b.end-b.start));
}
function ownerAt(index,start,end,allowNestedAnonymous){
 const containing=owningChain(index,start,end);
 if(!containing.length)return {names:['<module>'],shape:'Program'};
 if(allowNestedAnonymous){const named=containing.find(n=>n.names.length);if(named)return named;}
 const n=containing[0];return {...n,names:n.names.length?n.names:['<anonymous>']};
}
function pattern(index,a){
 if(typeof a.id!=='string'||!a.id||typeof a.anchor!=='string'||!a.anchor.trim())throw Error('Explicit named anchor required');
 if(a.anchor.length>20000)throw Error('Anchor too long');
 const needle=tokens(a.anchor),decl=a.ignoreDeclarationKind===true;
 if(!needle.length)throw Error('Anchor has no tokens');
 if(decl&&a.edit?.mode==='replace')throw Error('Declaration normalization is location-only; never change const/let/var semantics');
 const keys=needle.map(t=>tokenKey(t,decl));
 const sourceKeys=index.tokens.map(t=>tokenKey(t,decl)),all=[];
 const expectedOwners=Array.isArray(a.owner)?a.owner:[a.owner];
 if(!expectedOwners.length||expectedOwners.some(x=>typeof x!=='string'||!x))throw Error('Explicit AST owner required');
 for(let i=0;i+keys.length<=sourceKeys.length;i++){
  if(sourceKeys[i]!==keys[0])continue;
  let match=true;for(let j=1;j<keys.length;j++)if(sourceKeys[i+j]!==keys[j]){match=false;break;}
  if(!match)continue;
  const start=index.tokens[i].start,end=index.tokens[i+keys.length-1].end;
  const owner=ownerAt(index,start,end,a.allowNestedAnonymous===true);
  if(!owner.names.some(x=>expectedOwners.includes(x)))continue;
  if(a.ownerParents!=null){
   if(!Array.isArray(a.ownerParents)||!a.ownerParents.length||a.ownerParents.some(x=>typeof x!=='string'||!x))throw Error('Explicit ordered parent owners required');
   const parents=owningChain(index,start,end).filter(n=>n.start<=owner.start&&n.end>=owner.end&&n!==owner&&(n.start!==owner.start||n.end!==owner.end));
   const named=parents.filter(n=>n.names.length);
   if(a.ownerParents.length>named.length||a.ownerParents.some((p,i)=>!named[i].names.includes(p)))continue;
  }
  all.push({start,end,owner:owner.names,shape:owner.shape,sha256:sha256(index.source.slice(start,end))});
 }
 return all;
}
function ownerPin(index,owner){
 if(typeof owner!=='string'||!owner)throw Error('Protected owner name required');
 const found=index.ownerNodes.filter(n=>n.names.includes(owner));
 if(found.length!==1){
  // Exact observed duplicate consists of primary top-level authorization and the existing owner-export
  // IIFE's wrapper. Preserve BOTH byte hashes; no ambiguous owner relaxation for any other name.
  const reviewed=['c1eb5267d77c0b6571da16fc9efa91362525f1ba4e49ab40f42c2d629fbb05f0','a9b241dfa495da56023cdcaed45f38f6b4c8d3f5127aeaa2afb3cc498a1da6cf'].sort();
  const hashes=found.map(n=>sha256(index.source.slice(n.protectedStart,n.protectedEnd))).sort();
  if(owner!=='loadFreshAdminAuthorization'||found.length!==2||hashes.join(',')!==reviewed.join(','))throw Error('Protected owner absent or ambiguous: '+owner);
  return {owner,shape:'exact-two-reviewed',sha256:sha256(hashes.join(',')),reviewedHashes:hashes};
 }
 return {owner,shape:found[0].shape,sha256:sha256(index.source.slice(found[0].protectedStart,found[0].protectedEnd))};
}
function manifest(index,{anchors=[],preserveOwners=[]}){
 if(!Array.isArray(anchors)||!Array.isArray(preserveOwners)||anchors.length>100||preserveOwners.length>100||
  new Set(anchors.map(a=>a.id)).size!==anchors.length)throw Error('Invalid anchor manifest');
 return {anchors:anchors.map(a=>({id:a.id,matches:pattern(index,a)})),preserved:preserveOwners.map(o=>ownerPin(index,o))};
}
/* Read-only inspection returns only offsets/counts/hashes/owner shape. Never source text. */
export function inspectActiveBundle(source,{beforeSha,anchors,preserveOwners=[],ownerWrapperCallees=[]}){
 validatePin(source,beforeSha);
 const report=manifest(indexSource(source,ownerWrapperCallees),{anchors,preserveOwners});
 return {beforeSha,anchors:report.anchors.map(x=>({id:x.id,count:x.matches.length,matches:x.matches})),preserved:report.preserved};
}
/* Edit only after exact SHA and exactly-one contextual anchor. Output is candidate source
 * for a private ephemeral build ONLY. Do not log source or upload raw bundle. 
 * Optional expected afterSha required for approved re-run. Use only explicit reviewed text.
 */
export function patchActiveBundle(source,{beforeSha,afterSha,requireReviewedOutput=false,replacements=[],retainedAnchors=[],preserveOwners=[],ownerWrapperCallees=[]}){
 validatePin(source,beforeSha);
 if(requireReviewedOutput&&!HEX.test(afterSha??''))throw Error('Reviewed output SHA required');
 if(!Array.isArray(replacements)||!replacements.length||replacements.length>50||
    new Set(replacements.map(a=>a.id)).size!==replacements.length)throw Error('Explicit unique replacement anchors required');
 const index=indexSource(source,ownerWrapperCallees),kept=manifest(index,{anchors:retainedAnchors,preserveOwners});
 for(let i=0;i<kept.anchors.length;i++){
  const n=kept.anchors[i].matches.length,expected=retainedAnchors[i].expectedCount??n;
  if(n<1||n!==expected)throw Error('Retained anchor missing/ambiguous: '+kept.anchors[i].id);
 }
 const edits=replacements.map(a=>{
  const matches=pattern(index,a);if(matches.length!==1)throw Error('Anchor not unique in required owner: '+a.id+' ('+matches.length+')');
  const m=matches[0],mode=a.edit?.mode,text=a.edit?.text;
  if(!['replace','insert-before','insert-after'].includes(mode)||typeof text!=='string'||!text)throw Error('Explicit edit required: '+a.id);
  const start=mode==='insert-after'?m.end:m.start,end=mode==='insert-before'?m.start:m.end;
  return {id:a.id,start,end,text,matched:m};
 }).sort((a,b)=>a.start-b.start||a.end-b.end);
 // Reject intersecting matching spans, not just final edit ranges. Prevent order-dependent insertions.
 const byAnchor=[...edits].sort((a,b)=>a.matched.start-b.matched.start);
 if(byAnchor.some((x,i)=>i>0&&x.matched.start<byAnchor[i-1].matched.end))throw Error('Overlapping source anchors');
 if(edits.some((x,i)=>i>0&&(x.start<edits[i-1].end||x.start===edits[i-1].start)))throw Error('Overlapping or coincident edits');
 let out='',cursor=0;
 for(const e of edits){out+=source.slice(cursor,e.start)+e.text;cursor=e.end;}out+=source.slice(cursor);
 // Parse entire output and verify retained behaviors/protected authorization function bytes.
 const next=indexSource(out,ownerWrapperCallees),nextKept=manifest(next,{anchors:retainedAnchors,preserveOwners});
 for(let i=0;i<kept.anchors.length;i++){
  if(kept.anchors[i].matches.length!==nextKept.anchors[i].matches.length||
    kept.anchors[i].matches.map(m=>m.sha256).sort().join(',')!==nextKept.anchors[i].matches.map(m=>m.sha256).sort().join(','))
   throw Error('Retained exact behavior anchor changed: '+kept.anchors[i].id);
 }
 for(let i=0;i<kept.preserved.length;i++)if(kept.preserved[i].sha256!==nextKept.preserved[i].sha256)
  throw Error('Protected owner content changed: '+kept.preserved[i].owner);
 const hash=sha256(out);if(afterSha!=null&&hash!==afterSha)throw Error('Reviewed output hash mismatch');
 return {candidateSource:out,report:{beforeSha,afterSha:hash,replacementCount:edits.length,edits:edits.map(e=>({id:e.id,start:e.start,end:e.end,anchor:e.matched})),preserved:kept.preserved,retained:kept.anchors.map(x=>({id:x.id,count:x.matches.length}))}};
}

/* Narrow read-only discovery for known RPC/action literals and reviewer-selected owner-name words.
 * No source or arbitrary literal values emitted; input literals are already known to caller.
 */
export function discoverActiveAnchorOwners(source,{beforeSha,literals=[],ownerWords=[],ownerWrapperCallees=[],knownIdentifiers=[],knownCalls=[]}){
 validatePin(source,beforeSha);
 if(!Array.isArray(literals)||literals.length>100||literals.some(x=>typeof x!=='string'||!x||x.length>160)||
    !Array.isArray(ownerWords)||ownerWords.length>20||ownerWords.some(x=>typeof x!=='string'||!x||x.length>40))throw Error('Invalid discovery scope');
 if(!Array.isArray(knownIdentifiers)||knownIdentifiers.length>100||knownIdentifiers.some(x=>typeof x!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(x))||
 !Array.isArray(knownCalls)||knownCalls.length>50||knownCalls.some(x=>typeof x!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(x)))throw Error('Invalid known identifiers/calls scope');
 const index=indexSource(source,ownerWrapperCallees);
 const scope=(start,end)=>owningChain(index,start,end).map(n=>({names:n.names.length?n.names:['<anonymous>'],shape:n.shape}));
 const results=literals.map(literal=>{
  const matches=index.tokens.filter(x=>x.type.label==='string'&&x.value===literal).map(x=>{
   const owner=ownerAt(index,x.start,x.end,true);
   return {start:x.start,end:x.end,owner:owner.names,shape:owner.shape,ownerChain:scope(x.start,x.end),sha256:sha256(source.slice(x.start,x.end))};
  });return {literal,count:matches.length,matches};
 });
 const relevant=n=>n.names.some(name=>knownIdentifiers.includes(name)||ownerWords.some(w=>name.toLowerCase().includes(w.toLowerCase())));
 const named=index.ownerNodes.filter(relevant).map(n=>({names:n.names,shape:n.shape,ownerChain:scope(n.start,n.end),sha256:sha256(source.slice(n.protectedStart,n.protectedEnd))}));
 const callSites=[];function walk(n){if(!n||typeof n!=='object'||!n.type)return;
  if(n.type==='CallExpression'){const name=n.callee.type==='Identifier'?n.callee.name:n.callee.type==='MemberExpression'?propertyName(n.callee.property):null;
   if(knownCalls.includes(name)){const chain=scope(n.start,n.end);if(chain.some(o=>o.names.some(x=>knownIdentifiers.includes(x))))callSites.push({callee:name,ownerChain:chain,argumentCount:n.arguments.length,knownLiteralArguments:n.arguments.map((arg,index)=>arg.type==='Literal'&&literals.includes(arg.value)?{index,literal:arg.value}:null).filter(Boolean)});}
  }
  for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(walk);else if(v?.type)walk(v);}
 }
 walk(index.ast);
 const defaultExports=[];for(const n of index.ast.body){if(n.type==='ExportDefaultDeclaration')defaultExports.push({shape:n.declaration.type,binding:n.declaration.type==='Identifier'?n.declaration.name:null});
 if(n.type==='ExportNamedDeclaration'&&!n.source)for(const e of n.specifiers??[])if(propertyName(e.exported)==='default')defaultExports.push({shape:e.type,binding:e.local?.type==='Identifier'?e.local.name:null});}
 return {beforeSha,literals:results,ownerCandidates:named,callSites,defaultExports};
}

/* Narrow bounded static composition references. Does not execute source and cannot prove
 * dynamic call reachability. Output identifiers and relation types only, not values/code. */
export function discoverCompositionPaths(source,{beforeSha,defaultBinding,targets=[]}){
 validatePin(source,beforeSha);
 if(!/^[A-Za-z_$][\w$]{0,159}$/.test(defaultBinding??'')||!Array.isArray(targets)||targets.length>24||
 targets.some(t=>typeof t!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(t)))throw Error('Explicit bounded composition scope required');
 const ast=parse(source,opts),bindings=new Map(),defaults=[];
 function add(name,node){if(!name||!node)return;const list=bindings.get(name)??[];list.push(node);bindings.set(name,list);}
 for(const e of ast.body){
  if(e.type==='ExportDefaultDeclaration'&&e.declaration.type==='Identifier')defaults.push(e.declaration.name);
  if(e.type==='ExportNamedDeclaration'&&!e.source)for(const n of e.specifiers??[])if(propertyName(n.exported)==='default'&&n.local.type==='Identifier')defaults.push(n.local.name);
  const n=e.type==='ExportNamedDeclaration'?e.declaration:e;
  if(n?.type==='VariableDeclaration')for(const d of n.declarations)if(d.id.type==='Identifier')add(d.id.name,d.init);
  if(n?.type==='FunctionDeclaration'||n?.type==='ClassDeclaration')add(n.id?.name,n);
 }
 if(defaults.length!==1||defaults[0]!==defaultBinding||bindings.get(defaultBinding)?.length!==1)throw Error('Exact reviewed default binding absent/ambiguous');
 const graph=new Map();
 // Ignore literal/property keys and declaration names. Static names may still be shadowed;
 // every relation is only evidence to guide private semantic review, not active runtime proof.
 function refs(node,parent,field,out){
  if(!node||typeof node.type!=='string')return;
  if(node.type==='Identifier'&&bindings.has(node.name)){
   const declaration=parent&&(field==='id'||field==='params')&&['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression','VariableDeclarator','ClassDeclaration'].includes(parent.type);
   const property=parent&&(field==='property'&&parent.type==='MemberExpression'&&!parent.computed||field==='key'&&['Property','MethodDefinition','PropertyDefinition'].includes(parent.type)&&!parent.computed);
   if(!declaration&&!property){
    const kind=parent?.type==='CallExpression'&&field==='callee'?'call':parent?.type==='NewExpression'&&field==='callee'?'construct':'reference';
    if(!out.has(node.name))out.set(node.name,new Set());out.get(node.name).add(kind);
   }
  }
  for(const key of Object.keys(node)){const v=node[key];if(Array.isArray(v))for(const child of v)refs(child,node,key,out);else if(v?.type)refs(v,node,key,out);}
 }
 const edgeList=name=>{if(graph.has(name))return graph.get(name);const out=new Map();const nodes=bindings.get(name);
  if(nodes?.length===1)refs(nodes[0],null,'',out);out.delete(name);const edges=[...out.entries()].map(([to,kinds])=>({to,kinds:[...kinds].sort()}));graph.set(name,edges);return edges;};
 const paths=new Map([[defaultBinding,[]]]),queue=[defaultBinding],depth=new Map([[defaultBinding,0]]);let bounded=false;
 for(let i=0;i<queue.length;i++){
  const from=queue[i],d=depth.get(from);
  if(d>=18){if(edgeList(from).some(e=>!paths.has(e.to)))bounded=true;continue;}
  for(const e of edgeList(from)){if(paths.has(e.to))continue;if(queue.length>=7000){bounded=true;continue;}
   paths.set(e.to,[...paths.get(from),{from,to:e.to,kinds:e.kinds}]);depth.set(e.to,d+1);queue.push(e.to);}
 }
 const results=targets.map(target=>({target,declaredBindings:bindings.get(target)?.length??0,staticReachable:paths.has(target),shortestReferencePath:paths.get(target)??null,knownTargetRefs:edgeList(target).filter(e=>targets.includes(e.to))}));
 return {beforeSha,defaultBinding,method:'bounded-static-reference-candidates-not-runtime-proof',visitedBindings:queue.length,bounded,targets:results};
}

/* Narrow shape-only probe. Caller supplies reviewed owner and callee names. Source literals
 * not in allowlist are represented by type only; no literal value or source excerpt emitted. */
export function discoverScopedCallShapes(source,{beforeSha,owners=[],callees=[],allowedLiterals=[],ownerWrapperCallees=['__name']}){
 validatePin(source,beforeSha);
 if(!Array.isArray(owners)||owners.length>20||owners.some(x=>typeof x!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(x))||
 !Array.isArray(callees)||callees.length>40||callees.some(x=>typeof x!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(x))||!Array.isArray(allowedLiterals)||allowedLiterals.length>30)throw Error('Explicit bounded shape scope required');
 const index=indexSource(source,ownerWrapperCallees);
 function shape(n,d=0){
  if(!n)return null;if(d>=4)return {type:n.type};
  const ty=n.type;
  if(ty==='Identifier')return {type:ty,name:n.name};
  if(ty==='Literal')return {type:ty,kind:n.value===null?'null':typeof n.value,...(n.value===null||n.value===''||typeof n.value==='boolean'||allowedLiterals.includes(n.value)?{value:n.value}:{})};
  if(ty==='MemberExpression')return {type:ty,object:shape(n.object,d+1),property:n.computed?shape(n.property,d+1):{type:'Identifier',name:propertyName(n.property)},computed:n.computed,optional:!!n.optional};
  if(ty==='ObjectExpression')return {type:ty,properties:n.properties.slice(0,30).map(p=>({type:p.type,key:p.computed?null:propertyName(p.key),value:shape(p.value??p.argument,d+1)})),truncated:n.properties.length>30};
  if(ty==='ArrayExpression')return {type:ty,length:n.elements.length,items:n.elements.slice(0,8).map(e=>shape(e,d+1))};
  if(ty==='CallExpression'||ty==='NewExpression')return {type:ty,callee:shape(n.callee,d+1),argumentCount:n.arguments.length,args:n.arguments.slice(0,8).map(a=>shape(a,d+1))};
  if(ty==='AwaitExpression'||ty==='ChainExpression'||ty==='SpreadElement'||ty==='UnaryExpression')return {type:ty,operator:n.operator,argument:shape(n.argument??n.expression,d+1)};
  if(ty==='LogicalExpression'||ty==='BinaryExpression'||ty==='AssignmentExpression')return {type:ty,operator:n.operator,left:shape(n.left,d+1),right:shape(n.right,d+1)};
  if(ty==='ConditionalExpression')return {type:ty,test:shape(n.test,d+1),consequent:shape(n.consequent,d+1),alternate:shape(n.alternate,d+1)};
  return {type:ty};
 }
 const result=[];function walk(n,parents){if(!n||typeof n.type!=='string')return;
  if(n.type==='CallExpression'){
   const name=n.callee.type==='Identifier'?n.callee.name:n.callee.type==='MemberExpression'?propertyName(n.callee.property):null;
   if(callees.includes(name)){
    const chain=owningChain(index,n.start,n.end);
    const nearestNamed=chain.find(x=>x.names.length);
    if(nearestNamed?.names.some(x=>owners.includes(x))){
     const enclosing=parents.slice().reverse();
     const stmt=enclosing.find(p=>['ReturnStatement','VariableDeclarator','ExpressionStatement','IfStatement'].includes(p.type));
     const branch=enclosing.find(p=>p.type==='IfStatement');
     const response=enclosing.find(p=>p.type==='ReturnStatement');
     result.push({callee:name,ownerChain:chain.map(x=>({names:x.names.length?x.names:['<anonymous>'],shape:x.shape})),args:n.arguments.map(a=>shape(a)),statement:stmt?.type,
      variable:stmt?.type==='VariableDeclarator'?shape(stmt.id):null,branchTest:branch?shape(branch.test):null,returnShape:response?shape(response.argument):null,
      callSha256:sha256(source.slice(n.start,n.end))});
    }
   }
  }
  const next=[...parents,n];for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(c=>walk(c,next));else if(v?.type)walk(v,next);}
 }
 walk(index.ast,[]);
 // Report only the named scopes/calls requested; no source, body, tokens or unapproved values.
 return {beforeSha,calls:result.slice(0,160),truncated:result.length>160};
}

/* Resolve a private AST call site without exposing source. Used only in hash-pinned composition.
 * A reviewed selector requires exact owner ancestry, callee, argument count and optional known
 * literal argument or object key set. Every match must be exactly one. */
export function resolveScopedCall(source,{beforeSha,owner,ownerParents=[],callee,argumentCount,literalArgument,objectKeys,memberCallee=false,ownerWrapperCallees=['__name']}){
 validatePin(source,beforeSha);
 if(!/^[A-Za-z_$][\w$]{0,159}$/.test(owner??'')||!/^([A-Za-z_$][\w$]*\.)?[A-Za-z_$][\w$]*$/.test(callee??'')||!Number.isInteger(argumentCount)||argumentCount<0||argumentCount>30||!Array.isArray(ownerParents))throw Error('Explicit exact private call selector required');
 const index=indexSource(source,ownerWrapperCallees),matches=[];
 function name(n){if(n.type==='Identifier')return n.name;if(n.type==='MemberExpression'&&!n.computed&&n.object.type==='Identifier')return n.object.name+'.'+propertyName(n.property);return null;}
 function walk(n,parents){if(!n?.type)return;
  if(n.type==='CallExpression'&&(memberCallee?n.callee.type==='MemberExpression'&&!n.callee.computed&&propertyName(n.callee.property)===callee:name(n.callee)===callee)&&n.arguments.length===argumentCount){
   const chain=owningChain(index,n.start,n.end).filter(x=>x.names.length);
   const own=chain[0];
   if(own?.names.includes(owner)&&ownerParents.every((p,i)=>chain[i+1]?.names.includes(p))&&
    (!literalArgument||(n.arguments[literalArgument.index]?.type==='Literal'&&n.arguments[literalArgument.index].value===literalArgument.value))&&
    (!objectKeys||(n.arguments[0]?.type==='ObjectExpression'&&objectKeys.every(k=>n.arguments[0].properties.some(p=>!p.computed&&propertyName(p.key)===k))))){
    const ancestors=parents.slice().reverse(),decl=ancestors.find(p=>p.type==='VariableDeclarator'),ret=ancestors.find(p=>p.type==='ReturnStatement');
    const branch=ancestors.find(p=>p.type==='IfStatement');
    matches.push({node:n,variable:decl?.id.type==='Identifier'?decl.id.name:null,returnStatement:ret??null,branchStatement:branch??null,ancestors,ownerChain:chain.map(x=>x.names)});
   }
  }
  for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(c=>walk(c,[...parents,n]));else if(v?.type)walk(v,[...parents,n]);}
 }
 walk(index.ast,[]);
 if(matches.length!==1)throw Error('Private call selector not unique '+owner+'/'+callee+' ('+matches.length+')');
 return matches[0];
}

/* Private instrumentation for a no-network VM diagnostic only; never deployed. Insertion
 * is at an exact unique reviewed function body's opening brace and does not replace behavior. */
export function instrumentDispatchProbe(source,{beforeSha,selectors=[],ownerWrapperCallees=['__name']}){
 validatePin(source,beforeSha);
 if(!Array.isArray(selectors)||!selectors.length||selectors.length>12)throw Error('Bounded dispatch selectors required');
 const index=indexSource(source,ownerWrapperCallees),edits=[];
 function walk(n){if(!n?.type)return;
  if(FUN.has(n.type)&&n.body?.type==='BlockStatement'){
   const chain=owningChain(index,n.start,n.end).filter(x=>x.names.length);
   for(const a of selectors){
    if(chain[0]?.names.includes(a.owner)&&(a.parents??[]).every((p,i)=>chain[i+1]?.names.includes(p))){
     if(typeof a.id!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(a.id))throw Error('Invalid trace label');
     edits.push({id:a.id,offset:n.body.start+1,text:';globalThis.__BL_DISPATCH_TRACE__.push('+JSON.stringify(a.id)+');'});
    }
   }
  }
  for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(walk);else if(v?.type)walk(v);}
 }
 walk(index.ast);
 for(const a of selectors)if(edits.filter(e=>e.id===a.id).length!==1)throw Error('Dispatch probe owner absent or ambiguous: '+a.id);
 if(new Set(edits.map(e=>e.offset)).size!==edits.length)throw Error('Coincident trace probes');
 let out=source;for(const e of edits.sort((a,b)=>b.offset-a.offset))out=out.slice(0,e.offset)+e.text+out.slice(e.offset);
 parse(out,opts);return {source:out,probeSha:sha256(out),selectorIds:selectors.map(a=>a.id)};
}

/* Use a verified receipt-call anchor to identify its enclosing handle body. This avoids
 * duplicate compiler aliases for a named function. Instrumentation is in-memory VM only. */
export function instrumentDispatchProbeByCall(source,{beforeSha,selectors=[]}){
 validatePin(source,beforeSha);
 if(!Array.isArray(selectors)||!selectors.length||selectors.length>6)throw Error('Invalid private dispatch call selector list');
 const edits=[];
 for(const a of selectors){
  if(typeof a.id!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(a.id))throw Error('Invalid trace label');
  const match=resolveScopedCall(source,{beforeSha,owner:a.owner,ownerParents:a.parents,callee:a.callee,memberCallee:true,argumentCount:1});
  if(a.callSha&&sha256(source.slice(match.node.start,match.node.end))!==a.callSha)throw Error('Dispatch receipt call SHA mismatch: '+a.id);
  const fn=match.ancestors.find(n=>FUN.has(n.type));
  if(!fn||fn.body?.type!=='BlockStatement')throw Error('Dispatch receipt enclosing block unavailable: '+a.id);
  edits.push({id:a.id,offset:fn.body.start+1,text:';globalThis.__BL_DISPATCH_TRACE__.push('+JSON.stringify(a.id)+');'});
 }
 if(new Set(edits.map(e=>e.offset)).size!==edits.length)throw Error('Coincident trace probes');
 let out=source;for(const e of edits.sort((a,b)=>b.offset-a.offset))out=out.slice(0,e.offset)+e.text+out.slice(e.offset);
 parse(out,opts);return {source:out,probeSha:sha256(out),selectorIds:selectors.map(a=>a.id)};
}

/* Exact default export dispatch shape only. No source body or arbitrary literal values.
 * This identifies which wrapped fetch receiver is actually selected and under what guard. */
export function discoverDefaultFetchShape(source,{beforeSha,binding,allowedLiterals=[]}){
 validatePin(source,beforeSha);
 if(!/^[A-Za-z_$][\w$]{0,159}$/.test(binding??'')||!Array.isArray(allowedLiterals)||allowedLiterals.length>30)throw Error('Explicit default binding required');
 const ast=parse(source,opts),decls=[];
 for(const top of ast.body){const n=top.type==='ExportNamedDeclaration'?top.declaration:top;if(n?.type==='VariableDeclaration')for(const d of n.declarations)if(d.id.type==='Identifier'&&d.id.name===binding)decls.push(d);}
 if(decls.length!==1||decls[0].init?.type!=='ObjectExpression')throw Error('Default binding initializer not unique object');
 const fetch=decls[0].init.properties.filter(p=>p.type==='Property'&&!p.computed&&propertyName(p.key)==='fetch');
 if(fetch.length!==1||!FUN.has(fetch[0].value.type))throw Error('Default fetch function unavailable');
 function sh(n,d=0){
  if(!n||d>7)return n?{type:n.type}:null;
  switch(n.type){
   case 'Identifier':return {type:n.type,name:n.name};
   case 'Literal':return {type:n.type,kind:n.value===null?'null':typeof n.value,...(n.value===null||n.value===''||typeof n.value==='boolean'||allowedLiterals.includes(n.value)?{value:n.value}:{})};
   case 'MemberExpression':return {type:n.type,object:sh(n.object,d+1),property:n.computed?sh(n.property,d+1):{type:'Identifier',name:propertyName(n.property)},computed:n.computed,optional:!!n.optional};
   case 'CallExpression':case 'NewExpression':return {type:n.type,callee:sh(n.callee,d+1),args:n.arguments.slice(0,8).map(x=>sh(x,d+1))};
   case 'UnaryExpression':case 'AwaitExpression':case 'ChainExpression':return {type:n.type,operator:n.operator,arg:sh(n.argument??n.expression,d+1)};
   case 'BinaryExpression':case 'LogicalExpression':return {type:n.type,operator:n.operator,left:sh(n.left,d+1),right:sh(n.right,d+1)};
   case 'ConditionalExpression':return {type:n.type,test:sh(n.test,d+1),consequent:sh(n.consequent,d+1),alternate:sh(n.alternate,d+1)};
   default:return {type:n.type};
  }
 }
 const out={localBindings:[],returns:[],calls:[]};
 function walk(n,parents){if(!n?.type)return;
  if(n!==fetch[0].value&&FUN.has(n.type))return; // only default fetch direct lexical body
  if(n.type==='VariableDeclarator'&&n.id.type==='Identifier')out.localBindings.push({name:n.id.name,init:sh(n.init)});
  if(n.type==='ReturnStatement'){
   const branch=parents.slice().reverse().find(p=>p.type==='IfStatement');
   out.returns.push({argument:sh(n.argument),guard:branch?sh(branch.test):null});
  }
  if(n.type==='CallExpression'&&(n.callee.type==='Identifier'||n.callee.type==='MemberExpression')){
   const name=n.callee.type==='Identifier'?n.callee.name:propertyName(n.callee.property);
   if(['fetch','defineProperty','startsWith','has','get','validMode','validMode2','create'].includes(name))out.calls.push({callee:sh(n.callee),args:n.arguments.map(a=>sh(a))});
  }
  for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(c=>walk(c,[...parents,n]));else if(v?.type)walk(v,[...parents,n]);}
 }
 walk(fetch[0].value,[]);
 return {beforeSha,binding,fetchShape:fetch[0].value.type,...out};
}

/* RPC literal scoped metadata for independently reviewed Coser review/finance overlay.
 * Only fixed known literal names, callee identifiers and structural metadata. */
export function discoverRpcLiteralShapes(source,{beforeSha,literals=[],ownerWrapperCallees=['__name']}){
 validatePin(source,beforeSha);
 if(!Array.isArray(literals)||literals.length>30||literals.some(x=>typeof x!=='string'||!/^[a-z][a-z0-9_]{0,100}$/.test(x)))throw Error('Explicit reviewed RPC literal list required');
 const index=indexSource(source,ownerWrapperCallees),out=[];
 function sh(n,d=0){if(!n||d>5)return n?{type:n.type}:null;
  if(n.type==='Identifier')return {type:n.type,name:n.name};
  if(n.type==='Literal')return {type:n.type,kind:n.value===null?'null':typeof n.value,...(n.value===null||typeof n.value==='boolean'||n.value===''||literals.includes(n.value)?{value:n.value}:{})};
  if(n.type==='MemberExpression')return {type:n.type,object:sh(n.object,d+1),property:n.computed?sh(n.property,d+1):{type:'Identifier',name:propertyName(n.property)},computed:n.computed,optional:!!n.optional};
  if(n.type==='ObjectExpression')return {type:n.type,properties:n.properties.slice(0,30).map(p=>({type:p.type,key:p.computed?null:propertyName(p.key),value:sh(p.value??p.argument,d+1)}))};
  if(n.type==='CallExpression')return {type:n.type,callee:sh(n.callee,d+1),argCount:n.arguments.length,args:n.arguments.slice(0,8).map(x=>sh(x,d+1))};
  if(['AwaitExpression','ChainExpression','UnaryExpression'].includes(n.type))return {type:n.type,operator:n.operator,argument:sh(n.argument??n.expression,d+1)};
  if(['LogicalExpression','BinaryExpression'].includes(n.type))return {type:n.type,operator:n.operator,left:sh(n.left,d+1),right:sh(n.right,d+1)};
  if(n.type==='ConditionalExpression')return {type:n.type,test:sh(n.test,d+1),consequent:sh(n.consequent,d+1),alternate:sh(n.alternate,d+1)};
  return {type:n.type};
 }
 function walk(n,parents){if(!n?.type)return;if(n.type==='CallExpression'){
  const literal=n.arguments.find(a=>a.type==='Literal'&&literals.includes(a.value));if(literal){
   const chain=owningChain(index,n.start,n.end).map(x=>({names:x.names.length?x.names:['<anonymous>'],shape:x.shape}));
   const enclosing=parents.slice().reverse(),branch=enclosing.find(p=>p.type==='IfStatement'),ret=enclosing.find(p=>p.type==='ReturnStatement'),variable=enclosing.find(p=>p.type==='VariableDeclarator');
   const outer=branch&&branch.consequent?.type==='BlockStatement'?branch.consequent.body.filter(p=>p.type==='ReturnStatement').map(p=>({shape:sh(p.argument),sha256:sha256(source.slice(p.start,p.end))})):null;
   out.push({literal:literal.value,ownerChain:chain,callee:sh(n.callee),args:n.arguments.map(a=>sh(a)),callSha256:sha256(source.slice(n.start,n.end)),variable:variable?.id.type==='Identifier'?variable.id.name:null,branch:branch?{test:sh(branch.test),sha256:sha256(source.slice(branch.start,branch.end)),directReturns:outer}:null,returnShape:ret?sh(ret.argument):null});
  }
 }
 for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(c=>walk(c,[...parents,n]));else if(v?.type)walk(v,[...parents,n]);}}
 walk(index.ast,[]);return {beforeSha,results:out};
}

/* Known public-safe projection metadata only: object key names, identifier/member shapes,
 * no values except null/bool, no source text. Used for native registrationId mapping. */
export function discoverProjectionShapes(source,{beforeSha,owners=[]}){
 validatePin(source,beforeSha);
 if(!Array.isArray(owners)||owners.length>10||owners.some(n=>typeof n!=='string'||!/^[A-Za-z_$][\w$]{0,159}$/.test(n)))throw Error('Explicit projection owners required');
 const index=indexSource(source,['__name']);const output=[];
 function sh(n,d=0){if(!n||d>4)return n?{type:n.type}:null;
  if(n.type==='Identifier')return {type:n.type,name:n.name};
  if(n.type==='Literal')return {type:n.type,kind:n.value===null?'null':typeof n.value,...(n.value===null||typeof n.value==='boolean'?{value:n.value}:{})};
  if(n.type==='MemberExpression')return {type:n.type,object:sh(n.object,d+1),property:n.computed?sh(n.property,d+1):{type:'Identifier',name:propertyName(n.property)},computed:n.computed};
  if(n.type==='CallExpression')return {type:n.type,callee:sh(n.callee,d+1),args:n.arguments.slice(0,5).map(a=>sh(a,d+1))};
  if(n.type==='ObjectExpression')return {type:n.type,properties:n.properties.slice(0,35).map(p=>({type:p.type,key:p.computed?null:propertyName(p.key),value:sh(p.value??p.argument,d+1)}))};
  if(n.type==='ConditionalExpression')return {type:n.type,test:sh(n.test,d+1),consequent:sh(n.consequent,d+1),alternate:sh(n.alternate,d+1)};
  if(n.type==='ChainExpression'||n.type==='UnaryExpression')return {type:n.type,operator:n.operator,argument:sh(n.argument??n.expression,d+1)};
  if(n.type==='BinaryExpression'||n.type==='LogicalExpression')return {type:n.type,operator:n.operator,left:sh(n.left,d+1),right:sh(n.right,d+1)};
  return {type:n.type};
 }
 function walk(n){if(!n?.type)return;
  if(n.type==='ObjectExpression'){
   const chain=owningChain(index,n.start,n.end).filter(x=>x.names.length),own=chain[0];if(own?.names.some(x=>owners.includes(x))){
    output.push({owner:own.names,parents:chain.slice(1).map(x=>x.names),objectSha:sha256(source.slice(n.start,n.end)),shape:sh(n)});
   }
  }
  for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(walk);else if(v?.type)walk(v);}
 }
 walk(index.ast);return {beforeSha,objects:output};
}
