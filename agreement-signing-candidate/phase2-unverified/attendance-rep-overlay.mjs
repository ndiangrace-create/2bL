// Exact active additive attendance routes. Source spans only; no deployment.
import {parse} from 'acorn';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const ACTIVE='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165',AST={ecmaVersion:'latest',sourceType:'module'};
const sha=s=>createHash('sha256').update(s).digest('hex');
function walk(n,fn,p=[]){if(!n?.type)return;fn(n,p);for(const [k,v] of Object.entries(n)){if(['start','end','loc'].includes(k))continue;if(Array.isArray(v))for(const x of v)walk(x,fn,[...p,n]);else if(v?.type)walk(v,fn,[...p,n]);}}
function one(ast,f,label){const out=[];walk(ast,(x,p)=>{if(f(x,p))out.push({x,p});});if(out.length!==1)throw Error('ATTENDANCE_UNIQUE_'+label);return out[0];}
const HELPER=String.raw`
function __blNativeAttendanceEnabled(env){return __blNativeCoserDateEnabled(env)&&env.COSER_NATIVE_ATTENDANCE_READY==='true';}
function __blNativeCoserPhotoWorkdaysProjection(x,d){
 const o={availability:d};if(!Object.hasOwn(x,'workDates')||!Object.hasOwn(x,'workRevision'))return o;
 if(!Array.isArray(x.workDates)||x.workDates.length>31||new Set(x.workDates).size!==x.workDates.length||!x.workDates.every(v=>__blCoserDateValid(v)&&d.includes(v))||!__blAttendanceRev(x.workRevision)||(!x.workRevision&&x.workDates.length))return o;
 return {...o,workDates:[...x.workDates],workRevision:x.workRevision};
}
function __blAttendanceRev(x){return x===null||(typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x));}
function __blAttendanceReg(x){return typeof x==='string'&&/^REG-COSER-[a-f0-9]{32}-(solo|duo|talent|debut|photographer)$/.test(x);}
function __blAttendanceRole(k,r){return k==='duo'?r==='duo-1'||r==='duo-2':r===k;}
function __blAttendanceRoster(raw,date){
 if(raw?.ok!==true||!Array.isArray(raw.rows)||raw.rows.length>10000)return null;
 const seen=new Set(),ids=new Set(),rows=[];
 for(const x of raw.rows){
  if(!x||!__blAttendanceReg(x.registrationId)||!__blCoserKinds.includes(x.kind)||!__blAttendanceRole(x.kind,x.role)||typeof x.receipt!=='string'||!__blAttendanceRev(x.receipt)||x.receipt===null||x.registrationId!=='REG-COSER-'+x.receipt.replace(/-/g,'')+'-'+x.kind||x.activityDate!==date||!__blAttendanceRev(x.attendanceRevision)||!['checkedIn','identityVerified','onsiteSignatureVerified','overallCheckedIn','feeReady'].every(k=>typeof x[k]==='boolean')||x.checkedIn&&x.attendanceRevision===null)return null;
  const k=x.registrationId+'|'+x.role;if(seen.has(k))return null;seen.add(k);ids.add(x.registrationId);
  const rep=x.duoRepresentativeConsent?__blDuoRepProject(x):{};if(x.duoRepresentativeConsent&&(!rep.duoRepresentativeConsent||x.kind!=='duo'||typeof x.guardianRequiredForRole!=='boolean'||typeof x.guardianPaperVerified!=='boolean'||x.guardianPaperVerified&&!x.guardianRequiredForRole||x.checkedIn&&x.guardianRequiredForRole&&!x.guardianPaperVerified))return null;
  rows.push({...(rep.duoRepresentativeConsent?{...rep,guardianRequiredForRole:x.guardianRequiredForRole,guardianPaperVerified:x.guardianPaperVerified,representativeSupplied:x.role==='duo-2'}:{}),registrationId:x.registrationId,receipt:x.receipt,kind:x.kind,role:x.role,activityDate:date,checkedIn:x.checkedIn,attendanceRevision:x.attendanceRevision,identityVerified:x.identityVerified,onsiteSignatureVerified:x.onsiteSignatureVerified,overallCheckedIn:x.overallCheckedIn,feeReady:x.feeReady});
 }
 const checkedInCount=rows.filter(r=>r.checkedIn).length;
 if(raw.registrationCount!==ids.size||raw.personCount!==rows.length||raw.checkedInCount!==checkedInCount||!['unassignedRegistrationCount','unassignedPersonCount'].every(k=>Number.isSafeInteger(raw[k])&&raw[k]>=0&&raw[k]<=20000))return null;
 return {ok:true,rows,registrationCount:ids.size,personCount:rows.length,checkedInCount,unassignedRegistrationCount:raw.unassignedRegistrationCount,unassignedPersonCount:raw.unassignedPersonCount};
}
async function __blNativeAttendanceRoute(action,req,env){
 const origin=req.headers.get('origin'),h=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'});
 if(origin&&origin!=='https://2b-love.com'&&origin!=='https://www.2b-love.com')return new Response(JSON.stringify({ok:false,error:'沒有權限'}),{status:403,headers:h});
 if(origin){h.set('Access-Control-Allow-Origin',origin);h.set('Access-Control-Allow-Methods','POST, OPTIONS');h.set('Access-Control-Allow-Headers','Content-Type');}
 const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:h});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:h});if(req.method!=='POST')return reply(405,{ok:false,error:'不支援此方法'});
 if(!__blNativeAttendanceEnabled(env))return reply(503,{ok:false,error:'日期報到功能尚未開放'});
 try{
  const b=await req.json(),roster=action==='coserNativeDateRoster',mark=action==='coserNativeMarkArrival',photo=action==='coserNativePhotoWorkdays';
  if(b?.tenant!=='tuibile'||b?.sessionId!=='SES_46f5567c897d42a181d6'||!roster&&!mark&&!photo)return reply(400,{ok:false,error:'請確認活動場次'});
  if((roster||mark)&&!__blCoserDateValid(b.activityDate))return reply(400,{ok:false,error:'請確認活動日期'});
  if(!roster&&(!__blAttendanceReg(b.registrationId)||!Object.hasOwn(b,'expectedRevision')||!__blAttendanceRev(b.expectedRevision)))return reply(400,{ok:false,error:'請重新整理報到資料'});
  if(mark&&(!__blAttendanceRole(b.registrationId.split('-').at(-1),b.role)||!['checked','identityVerified','onsiteSignatureVerified'].every(k=>typeof b[k]==='boolean')||(b.guardianVerified!==undefined&&typeof b.guardianVerified!=='boolean')))return reply(400,{ok:false,error:'請確認報到身分與人員查驗'});
  if(photo&&(!b.registrationId.endsWith('-photographer')||!Array.isArray(b.workDates)||b.workDates.length>31||new Set(b.workDates).size!==b.workDates.length||!b.workDates.every(__blCoserDateValid)))return reply(400,{ok:false,error:'請確認攝影出勤日期'});
  const staff=await loadFreshAdminAuthorization(env,b.email,b.token,b.tenant);
  if(!staff?.staffId||staff.tenantId!==b.tenant||!_authAllowsSession(staff,b.sessionId))return reply(403,{ok:false,error:'沒有此場次權限'});
  const coordinator=staff.role==='session_coordinator';
  if(coordinator&&(!Array.isArray(staff.allowedSessionIds)||!staff.allowedSessionIds.includes(b.sessionId)))return reply(403,{ok:false,error:'沒有此場次權限'});
  const canReview=coordinator?staff.coordinatorCanReview===true:staff.capabilities?.canManageRegistrations===true;
  const canOnsite=staff.capabilities?.canManageOnsite===true;
  if((roster&&!canReview&&!canOnsite)||(mark&&!canOnsite)||(photo&&!canReview))return reply(403,{ok:false,error:'沒有此項操作權限'});
  const scope={p_t:b.tenant,p_s:b.sessionId},actor=String(staff.staffId);
  if(roster){
   const r=await dbRpc(env,env.COSER_DUO_REPRESENTATIVE_SCHEMA_READY==='true'?'coser_native_date_roster_rep':'coser_native_date_roster',{...scope,p_date:b.activityDate}),view=__blAttendanceRoster(r,b.activityDate);
   return view?reply(200,view):reply(409,{ok:false,error:'無法確認當日完整名單'});
  }
  let r;
  if(mark){
   const repSchema=env.COSER_DUO_REPRESENTATIVE_SCHEMA_READY==='true';r=await dbRpc(env,repSchema?'coser_native_mark_arrival_rep':'coser_native_mark_arrival',{...scope,p_reg:b.registrationId,p_role:b.role,p_date:b.activityDate,p_checked:b.checked,p_expected:b.expectedRevision,p_actor:actor,p_identity:b.identityVerified,p_onsite_signature:b.onsiteSignatureVerified,...(repSchema?{p_guardian_verified:b.guardianVerified===true}:{})});
   if(r?.ok===true&&r.checkedIn===b.checked&&typeof r.overallCheckedIn==='boolean'&&__blAttendanceRev(r.attendanceRevision)&&(!r.checkedIn||r.attendanceRevision!==null))return reply(200,{ok:true,checkedIn:r.checkedIn,attendanceRevision:r.attendanceRevision,overallCheckedIn:r.overallCheckedIn,replayed:r.replayed===true,...(typeof r.guardianPaperVerified==='boolean'?{guardianPaperVerified:r.guardianPaperVerified}:{})});
  }else{
   const requested=[...b.workDates].sort();r=await dbRpc(env,'coser_native_photo_workdays',{...scope,p_reg:b.registrationId,p_dates:requested,p_expected:b.expectedRevision,p_actor:actor});
   if(r?.ok===true&&Array.isArray(r.workDates)&&JSON.stringify(r.workDates)===JSON.stringify(requested)&&__blAttendanceRev(r.workRevision)&&(!r.workDates.length||r.workRevision!==null))return reply(200,{ok:true,workDates:r.workDates,workRevision:r.workRevision,replayed:r.replayed===true});
  }
  const codes=['stale','not-accepted','availability-missing','invalid-date','date-not-assigned','role','payment-required','guardian-paper-required','door-verification-required','attendance-exists','overall-history-unverified','protected-transition-rejected','native-mapping-missing'];
  return reply(409,{ok:false,code:codes.includes(r?.code)?r.code:'unconfirmed',error:r?.code==='guardian-paper-required'?'請先核對未成年法定代理人同意文件':'未變更報到或日期，請重新整理並確認資料'});
 }catch{return reply(503,{ok:false,error:'暫時無法確認資料，請重新整理'});}
}
`;
export function coserAttendanceEdits(source,{fixture=false,onEdits=null}={}){
 if(!fixture&&sha(source)!==ACTIVE)throw Error('ATTENDANCE_PIN');
 if(source.includes('__blNativeAttendanceRoute'))throw Error('ATTENDANCE_ALREADY');
 const ast=parse(source,AST),edits=[];
 const add=(label,start,end,replacement)=>edits.push({label,start,end,original:source.slice(start,end),replacement});
 const root=one(ast,x=>x.type==='VariableDeclarator'&&x.id?.name==='huanri_entry_122fdb43_76c4_430c_a3e8_9a03ebd6c1c4_default','ROOT').x.init;
 const f=one(root,x=>x.type==='IfStatement'&&x.test?.type==='BinaryExpression'&&x.test.left?.name==='action'&&x.test.right?.value==='coserAssignDate'&&x.consequent?.argument?.callee?.name==='__blNativeCoserAssign','ASSIGN').x;
 if(f.consequent.argument.arguments.length!==2)throw Error('ATTENDANCE_ASSIGN_SHAPE');
 const [rq,en]=f.consequent.argument.arguments.map(x=>x.name);if(!rq||!en)throw Error('ATTENDANCE_SCOPE');
 add('date-attendance-routes',f.end,f.end,`\nif(['coserNativeDateRoster','coserNativeMarkArrival','coserNativePhotoWorkdays'].includes(action))return __blNativeAttendanceRoute(action,${rq},${en});\n`);
 const helper=one(ast,x=>x.type==='FunctionDeclaration'&&x.id?.name==='__blNativeCoserAssign','ASSIGN_HELPER').x;
 add('date-attendance-helpers',helper.start,helper.start,HELPER+'\n');
 const project=one(ast,x=>x.type==='FunctionDeclaration'&&x.id?.name==='__blNativeCoserDateProjection','DATE_PROJECTION').x;
 const raw="return x.assignedDate==null?{availability:d}:{};",p=source.indexOf(raw,project.start);
 if(p<project.start||p+raw.length>project.end||source.indexOf(raw,p+1)>=0)throw Error('ATTENDANCE_DATE_PROJECTION');
 add('date-photographer-projection',p,p+raw.length,"return x.assignedDate==null?__blNativeCoserPhotoWorkdaysProjection(x,d):{};");
 edits.sort((a,b)=>a.start-b.start);let out='',pos=0,delta=0;const inverse=[];
 for(const e of edits){if(e.start<pos||source.slice(e.start,e.end)!==e.original)throw Error('ATTENDANCE_OVERLAP');out+=source.slice(pos,e.start)+e.replacement;inverse.push({...e,start:e.start+delta,end:e.start+delta+e.replacement.length});delta+=e.replacement.length-(e.end-e.start);pos=e.end;}
 out+=source.slice(pos);parse(out,AST);let back=out;for(const e of inverse.reverse())back=back.slice(0,e.start)+e.original+back.slice(e.end);if(back!==source)throw Error('ATTENDANCE_INVERSE');
 if(onEdits)onEdits(edits);return {candidate:out,edits,report:{beforeSha:sha(source),afterSha:sha(out),editCount:edits.length,exactInverse:true}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){try{const [,,input,output]=process.argv;const r=coserAttendanceEdits(readFileSync(input,'utf8'));if(output)writeFileSync(output,r.candidate,{flag:'wx',mode:0o600});console.log(JSON.stringify(r.report));}catch(e){console.log(JSON.stringify({passed:false,diagnostic:/^ATTENDANCE_[A-Za-z0-9_]+$/.test(e?.message||'')?e.message:'ATTENDANCE_BLOCKED'}));process.exitCode=2;}}
