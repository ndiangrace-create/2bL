// Exact active date readiness chain metadata and trusted RPC signature, no source text emitted.
import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {parse} from 'acorn';
const src=readFileSync(process.argv[2],'utf8'),sha=x=>createHash('sha256').update(x).digest('hex'),pin='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165';
if(sha(src)!==pin)throw Error('DATE_REAL_PIN');const ast=parse(src,{ecmaVersion:'latest',sourceType:'module'}),FUN=new Set(['FunctionDeclaration','ArrowFunctionExpression','FunctionExpression']);
const known=new Set(['COSER_NATIVE_DATE_READY','COSER_NATIVE_REGISTRATION_READY','COSER_CONTEST_RELEASE_READY','COSER_PRICING_READY','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_KEY','SUPABASE_URL','coser_native_available_settings','availability','dateAvailability','nativeRegistration','p_t','p_s','env','scoped']);
const safe=x=>typeof x==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,90}$/.test(x)?x:null;
const name=(n,p)=>n.id?.name??(p?.type==='VariableDeclarator'?p.id?.name:p?.type==='Property'?p.key?.name??p.key?.value:null);
function walk(n,f,p=[]){if(!n?.type)return;f(n,p);for(const [k,v] of Object.entries(n)){if(['start','end','loc'].includes(k))continue;if(Array.isArray(v))for(const x of v)walk(x,f,[...p,n]);else if(v?.type)walk(v,f,[...p,n]);}}
const byName=n=>{const a=[];walk(ast,(x,p)=>{if(FUN.has(x.type)&&name(x,p.at(-1))===n)a.push(x);});if(a.length!==1)throw Error('DATE_REAL_OWNER_'+n);return a[0];};
const owners=['__blNativeCoserDateEnabled','__blNativeCoserReadDates','__blNativeCoserEnabled','dbRpc','sbHdr','supabaseServiceRoleKey','wireCoserStaging2'];
const result=owners.map(owner=>{const n=byName(owner),calls=[],members=[],props=[];
 walk(n,(x,p)=>{if(x.type==='CallExpression'){const callee=x.callee?.name??x.callee?.property?.name;if(['dbRpc','__blNativeCoserEnabled','__blNativeCoserDateEnabled','__blNativeCoserReadDates','sbHdr','supabaseServiceRoleKey','fetch','json','hasOwn','every'].includes(callee)){calls.push({callee,argc:x.arguments.length,argKinds:x.arguments.map(a=>a.type),rpcName:x.arguments.find(a=>a.type==='Literal'&&a.value==='coser_native_available_settings')?'coser_native_available_settings':null,objectArgKeys:x.arguments.filter(a=>a.type==='ObjectExpression').map(a=>a.properties.map(p=>safe(p.key?.name??p.key?.value)).filter(Boolean))});}}
 if(x.type==='MemberExpression'&&known.has(x.property?.name??x.property?.value)){members.push({field:x.property.name??x.property.value,receiver:safe(x.object?.name),computed:x.computed});}
 if(x.type==='Property'&&known.has(x.key?.name??x.key?.value))props.push({field:x.key.name??x.key.value,valueType:x.value?.type});});
 return {owner,sourceSha:sha(src.slice(n.start,n.end)),params:n.params.map(p=>p.type==='Identifier'?safe(p.name):p.type),calls,members,props};});
let root;walk(ast,x=>{if(x.type==='VariableDeclarator'&&x.id?.name==='huanri_entry_122fdb43_76c4_430c_a3e8_9a03ebd6c1c4_default')root=x.init;});
if(!root)throw Error('DATE_REAL_ROOT');const scope=[];
walk(root,x=>{if(x.type==='VariableDeclarator'&&x.init?.type==='CallExpression'&&x.init.callee?.object?.name==='Object'&&x.init.callee?.property?.name==='create')scope.push({kind:'Object.create',target:safe(x.id?.name),arg:safe(x.init.arguments[0]?.name)});
 if(x.type==='AssignmentExpression'&&x.left?.type==='MemberExpression'&&x.left.object?.name==='scoped')scope.push({kind:'assign',field:safe(x.left.property?.name),rhsType:x.right?.type});
 if(x.type==='CallExpression'&&x.callee?.property?.name==='fetch'&&x.arguments.some(a=>a.type==='Identifier'&&a.name==='scoped'))scope.push({kind:'delegateFetch',object:safe(x.callee.object?.name),argNames:x.arguments.map(a=>safe(a.name))});});
console.log(JSON.stringify({pin,scope,owners:result}));
