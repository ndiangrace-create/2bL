// Exact AST-only additive representative duo path. No old parser relaxation outside trusted reviewed call.
import {parse} from 'acorn';import {createHash} from 'node:crypto';
const PIN='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165',AST={ecmaVersion:'latest',sourceType:'module'},FUN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const sha=s=>createHash('sha256').update(s).digest('hex'),id=n=>n?.type==='Identifier'?n.name:null,key=n=>n?.name??n?.value,cal=n=>key(n?.callee?.property)??id(n?.callee),pk=p=>p?.computed?null:key(p?.key);
function walk(n,f,p=[]){if(!n?.type)return;f(n,p);for(const[k,v] of Object.entries(n)){if(k==='start'||k==='end')continue;if(Array.isArray(v))v.forEach(x=>walk(x,f,[...p,n]));else if(v?.type)walk(v,f,[...p,n]);}}
function find(n,f){const a=[];walk(n,(x,p)=>{if(f(x,p))a.push({n:x,p});});return a;}
function one(a,l){if(a.length!==1)throw Error('DUO_REP_UNIQUE_'+l+'_'+a.length);return a[0];}
const name=(n,p)=>id(n.id)||id(p.at(-1)?.id)||pk(p.at(-1));
const prop=(n,k)=>n?.type==='ObjectExpression'?n.properties.find(p=>pk(p)===k):null;
const member=(n,o,k)=>n?.type==='MemberExpression'&&!n.computed&&id(n.object)===o&&key(n.property)===k;
export function duoRepresentativeEdits(source){
 if(sha(source)!==PIN)throw Error('DUO_REP_PIN');const ast=parse(source,AST),txt=n=>source.slice(n.start,n.end),edits=[];
 const owner=(nm,hash=null)=>{const x=one(find(ast,(n,p)=>FUN.has(n.type)&&name(n,p)===nm),nm).n;if(hash&&sha(txt(x))!==hash)throw Error('DUO_REP_OWNER_'+nm);return x;};
 const add=(label,start,end,replacement)=>edits.push({label,start,end,original:source.slice(start,end),replacement});const ins=(l,p,x)=>add(l,p,p,x),rep=(l,n,x)=>add(l,n.start,n.end,x);
 const append=(l,obj,code)=>{if(!['ObjectExpression','ObjectPattern'].includes(obj?.type)||!obj.properties.length)throw Error('DUO_REP_OBJECT');const last=obj.properties.at(-1),tail=source.slice(last.end,obj.end-1);if(!/^\s*,?\s*$/.test(tail))throw Error('DUO_REP_OBJECT_TAIL');ins(l,obj.end-1,(tail.includes(',')?'':',')+code);};
 const parser=owner('parseContestApplication2','1387b29cb74b098c74f71ec81faaf552ebcb268d62431ffe94057e8db894bf25'),compiler=owner('compileTeamOnce2','71d88c7905a3ea6339b2d207bd6c9a872d6fb65f8065a81bcee8c9d99f74752b');
 append('duo-rep-parser-option',parser.params[1].left,'representativeOnly=false');append('duo-rep-compiler-option',compiler.params[0],'representativeOnly=false');
 for(const [f,l] of [[parser,'parser'],[compiler,'compiler']]){
  const test=one(find(f.body,n=>n.type==='BinaryExpression'&&n.operator==='!=='&&n.right?.value===2&&n.left?.type==='MemberExpression'&&key(n.left.property)==='length'&&member(n.left.object,'body','players')),l+'_player_count').n;
  rep('duo-rep-'+l+'-count',test.right,'(representativeOnly?1:2)');
 }
 ins('duo-rep-parser-onsite-only',parser.body.start+1,"if(representativeOnly&&!onsiteOnly)throw Error('代表報名僅採現場核對');\n");
 const pc=one(find(compiler.body,n=>n.type==='CallExpression'&&id(n.callee)==='parseContestApplication2'&&prop(n.arguments[1],'onsiteOnly')),'compiler_parser').n;append('duo-rep-propagate-parser',pc.arguments[1],'representativeOnly');
 const wire=owner('wireCoserStaging2'),adapter=owner('makeCoserAdapter2'),bindings=owner('candidateTeamOnceBindings2');
 const wa=one(find(wire,n=>n.type==='CallExpression'&&id(n.callee)==='makeCoserAdapter2'&&prop(n.arguments[0],'nativeRegistration')),'wire_adapter');
 const fetch=one(find(wire,(n,p)=>FUN.has(n.type)&&pk(p.at(-1))==='fetch'&&n.start<wa.n.start&&n.end>wa.n.end),'wire_fetch').n,env=id(fetch.params[1]);if(!env)throw Error('DUO_REP_ENV');
 const core=one(find(fetch,(n,p)=>n.type==='VariableDeclarator'&&id(n.id)==='core'&&n.init?.type==='AwaitExpression'&&p.at(-1)?.type==='VariableDeclaration'),'wire_core');
 ins('duo-rep-wire-readiness',core.p.at(-1).end,`\nconst __blRepDuoRequested=__blDuoRepRequested(${env});const __blRepDuoReady=__blRepDuoRequested&&typeof core?.readPublicSettings==='function'&&await __blDuoRepReady(${env},{dbRpc,readPublicSettings:core.readPublicSettings.bind(core),canonical:__blCoserFormal});\n`);
 const can=one(find(fetch,n=>n.type==='VariableDeclarator'&&id(n.id)==='canDuo'&&n.init?.type==='LogicalExpression'),'wire_can_duo').n;rep('duo-rep-wire-gate',can.init,`(__blRepDuoRequested?__blRepDuoReady&&(${txt(can.init)}):(${txt(can.init)}))`);
 const readiness=one(find(fetch,n=>n.type==='ObjectExpression'&&prop(n,'enabled')&&prop(n,'identity')&&prop(n,'photoUploads')&&prop(n,'photoLinks')&&prop(n,'protectedProofs')&&prop(n,'teamOnce')),'public_readiness').n;append('duo-rep-public-capability',readiness,'duoRepresentativeRegistrationEnabled:__blRepDuoReady&&canDuo');
 const h=one(find(adapter,n=>FUN.has(n.type)&&id(n.id)==='handle'),'adapter_handle').n;
 const requestPayload=find(h,n=>member(n,'p','priceRevision'));if(!requestPayload.length)throw Error('DUO_REP_REQUEST_PAYLOAD_ANCHOR');
 const compile=one(find(h,n=>n.type==='CallExpression'&&member(n.callee,'deps','compileTeamOnce')&&sha(txt(n))==='5116dedc97b05e3a95d1f258eee82acd4d86958e7d0f00fe9e613230a6cd47bc'),'adapter_compile').n;
 rep('duo-rep-validated-compile',compile,`(async()=>{if(deps.blRepDuoRequested!==true)return ${txt(compile)};if(deps.blRepDuoReady!==true||typeof deps.blRepDuoPrepare!=='function')throw Error('雙人代表報名暫未開放');const __blArgs=${txt(compile.arguments[0])};const __blPrepared=await deps.blRepDuoPrepare({scope:__blArgs.scope,body:__blArgs.body,memberToken:p.memberToken,config:await deps.readPublicSettings({tenant:__blArgs.scope.tenant,sessionId:__blArgs.scope.sessionId})});if(!__blPrepared)throw Error('請確認代表本人資料及新版雙人組同意聲明');const __blOut=await deps.compileTeamOnce({...__blArgs,body:__blPrepared.body,representativeOnly:true});if(!__blOut?.record)return __blOut;return {...__blOut,record:{...__blOut.record,players:[...__blOut.record.players,__blPrepared.teammate],duoRepresentativeDeclaration:__blPrepared.declaration}};})()`);
 const check=one(find(h,n=>n.type==='IfStatement'&&n.start>compile.start&&find(n.test,x=>member(x,'ready','pairSubjects')||x.type==='MemberExpression'&&key(x.property)==='pairSubjects').length>0&&find(n.test,x=>x.type==='MemberExpression'&&key(x.property)==='performers').length>0),'adapter_team_check').n;
 rep('duo-rep-exact-one-person',check.test,`(ready?.record?.duoRepresentativeDeclaration?(!__blDuoRepValid(ready.record.duoRepresentativeDeclaration)||!Array.isArray(ready.performers)||ready.performers.length!==1||ready.performers[0]?.memberId!==scope4.memberId||!Array.isArray(ready.pairSubjects)||ready.pairSubjects.length!==1||typeof deps.receiveTeamOnce!=='function'):(${txt(check.test)}))`);
 const pair=one(find(h,n=>n.type==='CallExpression'&&member(n.callee,'deps','pairTag')&&sha(txt(n))==='aef3c0dc488604c872bccbccee906f07a88cf2756868b450d97cfb3f71e69582'),'adapter_pair_tag').n;
 rep('duo-rep-domain-team-tag',pair,`(reviewed[k]?.duoRepresentativeDeclaration?deps.receiptTag({kind:'duo-representative-v3',tenant:scope4.tenant,sessionId:scope4.sessionId,memberId:scope4.memberId}):${txt(pair)})`);
 const stage=one(find(bindings,(n,p)=>FUN.has(n.type)&&name(n,p)==='stage'&&sha(txt(n))==='b560f6dbb70c670b71246a628d43d68473b5fbe57abd6a0904e3017b1e1dde2e'),'bindings_stage').n;
 const rec=one(find(stage,(n,p)=>n.type==='VariableDeclarator'&&id(n.id)==='p'&&member(n.init,'s','record')&&p.at(-1)?.type==='VariableDeclaration'),'stage_record');
 ins('duo-rep-no-fake-player',rec.p.at(-1).end,"\nif(p.duoRepresentativeDeclaration&&(!__blDuoRepValid(p.duoRepresentativeDeclaration)||!Array.isArray(p.players)||p.players.length!==2||!__blDuoRepTeammate(p.players[1])))throw Error('代表或隊友資料無效');\n");
 const rpc=one(find(stage,n=>n.type==='CallExpression'&&sha(txt(n))==='37c3a50740dd2e5f01e4c792ef02e0f09d4863482d2512634364752ec0cfb3cd'),'stage_rpc').n;
 rep('duo-rep-stage-rpc',rpc.arguments[1],"(p.duoRepresentativeDeclaration?'bl_agreement_candidate_duo_rep_stage':'coser_wire_team_once_stage')");
 append('duo-rep-stage-declaration',rpc.arguments[2],"...(p.duoRepresentativeDeclaration?{p_declaration:p.duoRepresentativeDeclaration}:{})");
 return edits;
}
