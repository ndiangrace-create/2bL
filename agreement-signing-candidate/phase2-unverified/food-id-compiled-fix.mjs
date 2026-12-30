// Isolated one-token food attachment fix, not a signature or Coser cutover patch.
// Exact active GET-only source only; never logs or writes original bundle.
import {parse} from 'acorn';import {readFileSync,writeFileSync} from 'node:fs';import {resolve} from 'node:path';
import {sha256} from './active-bundle-anchor.mjs';import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const EXPECTED_CALL='62e8e97c70d48fd563f8c5ea3e4ecafcf3a2990af88a41e96ddb694fadebebb5';
const opts={ecmaVersion:'latest',sourceType:'module'};
const fnTypes=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const id=(n,name)=>n?.type==='Identifier'&&(!name||n.name===name),key=p=>p?.computed?null:p?.key?.name??p?.key?.value;
export function fixFoodRegistrationId(source,{beforeSha=KNOWN_ACTIVE_SHA256,expectedCallHash=EXPECTED_CALL}={}){
 if(sha256(source)!==beforeSha)throw Error('FOOD_ID_ACTIVE_PIN');
 const ast=parse(source,opts),owners=ast.body.filter(n=>n.type==='FunctionDeclaration'&&n.id?.name==='prepareRegistration');
 if(owners.length!==1)throw Error('FOOD_ID_PREPARE_OWNER');
 const root=owners[0],generators=[],calls=[],photo=[],rows=[];
 function walk(n,parent){if(!n?.type)return;if(n!==root&&fnTypes.has(n.type))return;
  if(n.type==='VariableDeclarator'&&id(n.id)&&n.init?.type==='CallExpression'&&id(n.init.callee,'genId')&&n.init.arguments.length===1&&n.init.arguments[0].type==='Literal'&&n.init.arguments[0].value==='REG')generators.push(n);
  if(n.type==='CallExpression'&&id(n.callee,'collectFoodSafetyProof'))calls.push(n);
  if(n.type==='CallExpression'&&id(n.callee,'collectStallDisplayPhoto'))photo.push(n);
  if(n.type==='ObjectExpression'){
   const p=n.properties.filter(p=>p.type==='Property'),keys=new Set(p.map(key));
   if(['id','tenant_id','session_id','email'].every(k=>keys.has(k)))rows.push(p.find(x=>key(x)==='id')?.value);
  }
  for(const k of Object.keys(n)){const v=n[k];if(Array.isArray(v))v.forEach(c=>walk(c,n));else if(v?.type)walk(v,n);}
 }
 walk(root,null);
 if(generators.length!==1||calls.length!==1||photo.length!==1||rows.length!==1)throw Error('FOOD_ID_REVIEWED_UNIQUE_BINDINGS');
 const g=generators[0],c=calls[0],binding=g.id.name,arg=c.arguments[3];
 if(!id(arg,'id')||binding==='id'||c.arguments.length!==7||sha256(source.slice(c.start,c.end))!==expectedCallHash)throw Error('FOOD_ID_CALL_PIN');
 if(!id(rows[0],binding)||!photo[0].arguments.some(x=>id(x,binding))||g.start>=c.start)throw Error('FOOD_ID_ROW_PHOTO_MATCH');
 // Require original local binding before both usages and preserve every byte outside the wrong token.
 if(g.start>=photo[0].start)throw Error('FOOD_ID_LOCAL_ORDER');
 const candidate=source.slice(0,arg.start)+binding+source.slice(arg.end);parse(candidate,opts);
 const reverse=candidate.slice(0,arg.start)+source.slice(arg.start,arg.end)+candidate.slice(arg.start+binding.length);
 if(reverse!==source||sha256(reverse)!==beforeSha)throw Error('FOOD_ID_INVERSE');
 return {candidate,report:{beforeSha,afterSha:sha256(candidate),generationCallSha:sha256(source.slice(g.init.start,g.init.end)),originalCallSha:expectedCallHash,newBinding:binding,rowIdMatch:true,photoIdMatch:true,editCount:1,exactInverse:true}};
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 try{const [mode,input,output]=process.argv.slice(2);if(!['inspect','candidate'].includes(mode))throw Error('FOOD_ID_MODE');
  const source=readFileSync(input,'utf8'),result=fixFoodRegistrationId(source);
  if(mode==='candidate'){if(!output||resolve(output)===resolve(input))throw Error('FOOD_ID_OUTPUT');writeFileSync(output,result.candidate,{flag:'wx',mode:0o600});}
  console.log(JSON.stringify({...result.report,activeVersion:KNOWN_ACTIVE_VERSION}));
 }catch(e){const safe=/^FOOD_ID_[A-Z_]+$/.test(e?.message??'')?e.message:'FOOD_ID_PARSE_OR_INPUT';console.log(JSON.stringify({ok:false,diagnostic:safe}));process.exitCode=2;}
}
