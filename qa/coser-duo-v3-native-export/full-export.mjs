// Isolated, server-only full export candidate. Do not enable in production before schema/key/role verification.
// Existing ordinary roster and onsite endpoints must not call this module.
const T='tuibile', S='SES_46f5567c897d42a181d6';
const KINDS=['duo','solo','debut','talent','photographer'], STATES=['pending','supplement','accepted','rejected','cancelled'];
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const validId=x=>typeof x==='string'&&UUID.test(x);
const text=(x,max=2500)=>typeof x==='string'&&x.length<=max?x:'';
const int=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const copy=(obj,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(obj??{},k)).map(k=>[k,obj[k]]));
const utf8=x=>new TextEncoder().encode(JSON.stringify(x));
const hex=x=>Uint8Array.from(x.match(/../g),c=>parseInt(c,16));
function link(x){if(typeof x!=='string'||x.length>2048||/[\x00-\x20\x7f\\]/.test(x))return '';try{let u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password?u.href:''}catch{return ''}}
const REP_VERSION='duo-representative-v3-20261231';
function repMarker(x){return !!x&&Object.keys(x).sort().join(',')==='accepted,acceptedAt,guardianPaperRequired,version'&&x.accepted===true&&x.version===REP_VERSION&&typeof x.acceptedAt==='string'&&/(?:Z|[-+]\d{2}:?\d{2})$/i.test(x.acceptedAt)&&Number.isFinite(Date.parse(x.acceptedAt))&&typeof x.guardianPaperRequired==='boolean';}
function minimalTeammate(x){if(!x||Object.keys(x).sort().join(',')!=='age,character,email,mobile,name'||typeof x.name!=='string'||!x.name.trim()||x.name.length>160||typeof x.character!=='string'||!x.character.trim()||x.character.length>180||!Number.isInteger(x.age)||x.age<1||x.age>120||typeof x.mobile!=='string'||!/^\+?[0-9]{7,15}$/.test(x.mobile)||typeof x.email!=='string'||x.email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(x.email)||/[\x00-\x1f\x7f]/.test(x.name+x.character+x.email))return null;return {name:x.name,character:x.character,age:x.age,phone:x.mobile,email:x.email};}
const player=p=>Object.fromEntries(['name','alias','birth','mobile','email','work','character','publicAs'].map(k=>[k,text(p?.[k],k==='email'?254:160)]));
function validPlayer(p){return p?.name&&p.mobile&&p.email&&p.birth&&p.work&&p.character}
const cleanContact=(c={})=>({name:text(c.name,160),nickname:text(c.nickname,160),phone:text(c.phone,50),email:text(c.email,254)});
async function openEnvelope(row,readKey,now){
 const q=row.envelope;
 if(!q||typeof q.keyId!=='string'||!Number.isSafeInteger(q.expiry)||q.expiry<=now||!/^([a-f0-9]{2}){12}$/.test(q.iv??'')||typeof q.cipher!=='string'||q.cipher.length>24000)return null;
 if(!row.memberId||!validId(row.requestId)||!row.ruleVersion||!validId(row.ref))return null;
 try{
  const kb=await readKey(q.keyId);
  if(!(kb instanceof Uint8Array)||kb.length!==32)return null;
  const key=await crypto.subtle.importKey('raw',kb,'AES-GCM',false,['decrypt']);
  const input=row.kind==='duo'?['coser-team-once-1',T,S,row.memberId,row.requestId,row.ruleVersion,row.ref,q.expiry,q.keyId]:['2BL-solo-profile-v1',T,S,row.memberId,row.requestId,row.ruleVersion,q.keyId,q.expiry];
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:hex(q.iv),additionalData:utf8(input)},key,Uint8Array.from(atob(q.cipher),c=>c.charCodeAt(0)));
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain));
  if(row.kind==='duo'){
    if(!Array.isArray(value)||value.length!==2)return null;
    if(row.duoRepresentativeConsent!=null){const teammate=minimalTeammate(value[1]);if(!repMarker(row.duoRepresentativeConsent)||!teammate||!validPlayer(player(value[0]))||(teammate.age<18&&!row.duoRepresentativeConsent.guardianPaperRequired))return null;return {players:[player(value[0])],teammate};}
    if(minimalTeammate(value[1])||Object.hasOwn(value[1]??{},'age')&&!value[1]?.birth)return null;
    return {players:value.map(player)};
  }
  return value&&typeof value==='object'&&!Array.isArray(value)?{players:[player(value)]}:null;
 }catch{return null;}
}
// Each row is projected via an explicit whitelist. Missing historic fields stay blank and are marked.
// Never infer participant identity from a public stage name, or an agreement version from a per-kind rule version.
export async function projectFullSnapshot(snapshot,{readKey,readContact=async()=>null,clock=Date.now}){
 if(snapshot?.tenant!==T||snapshot.sessionId!==S||snapshot.complete!==true||!Array.isArray(snapshot.rows)||!Number.isSafeInteger(snapshot.total)||snapshot.total!==snapshot.rows.length||snapshot.total<0)throw Error('snapshot incomplete');
 const seen=new Set(),entries=[];
 for(const row of snapshot.rows){
  if(!row||!validId(row.receipt)||!KINDS.includes(row.kind)||!STATES.includes(row.status)||row.tenant!==T||row.sessionId!==S)throw Error('row scope invalid');
  const id=row.receipt.toLowerCase()+':'+row.kind;if(seen.has(id))throw Error('duplicate row');seen.add(id);
  const source=row.payloadAvailable===true&&row.payload&&typeof row.payload==='object'&&!Array.isArray(row.payload)?row.payload:{};
  let data={},missing=[];let c=cleanContact();let contactSource='無可核實資料';
  if(row.kind==='duo'||row.kind==='solo'){
   const opened=row.payloadAvailable===true?await openEnvelope(row,readKey,clock()):null;
   const players=opened?.players??null;
   if(row.duoRepresentativeConsent!=null&&(!repMarker(row.duoRepresentativeConsent)||row.kind!=='duo'||row.payloadAvailable!==true||!opened?.teammate||row.agreementVersion!=='261231-1'))throw Error('representative evidence incomplete');
   if(opened?.teammate)data.teammate=opened.teammate;
   data.players=players??[];if(!players||players.some(p=>!validPlayer(p)))missing.push('選手受保護資料未完整保存或已逾保留期限');
   if(row.kind==='duo'){
    const raw=copy(source,['performance','intro','workType','props','propsDetail','audio','audioDetail','photoMode','photoExpected']);
    for(const [key,value] of Object.entries(raw))data[key]=text(value);
    data.times=Object.fromEntries(['setup','show','clear'].map(k=>[k,int(source.times?.[k])]));
    const suffix='｜'+data.performance;const summary=text(row.summary,1000);
    // Original adapter safe_summary is exactly team + separator + performance; only derive when the suffix is certain.
    if(data.performance&&summary.endsWith(suffix))data.team=summary.slice(0,-suffix.length);
    if(!data.team)missing.push('隊名未有獨立保留欄位');
    if(opened?.teammate)data.primary=1;else if([1,2].includes(source.primary))data.primary=source.primary;else missing.push('主要聯絡人未有獨立保留欄位');
    if(typeof source.nonRestricted==='boolean')data.nonRestricted=source.nonRestricted;else missing.push('非限制級獨立勾選未保留');
    if(opened?.teammate)data.acceptDoor=true;else if(typeof source.acceptDoor==='boolean')data.acceptDoor=source.acceptDoor;else missing.push('報到方式獨立勾選未保留');
    data.photoUrl=link(source.externalPhotoUrl);
    if(data.primary&&players?.[data.primary-1]){let p=players[data.primary-1];c=cleanContact({name:p.name,nickname:p.alias,phone:p.mobile,email:p.email});contactSource='報名時主要聯絡人';}
   }else{
    data.performance=text(source.performance,180);data.intro=text(source.intro,2500);data.photoUrl=link(source.externalPhotoUrl);
    if(players?.[0]){let p=players[0];c=cleanContact({name:p.name,nickname:p.alias,phone:p.mobile,email:p.email});contactSource='報名時選手資料';}
    if(players?.[0]&&!players[0].publicAs)missing.push('公開稱呼選項未獨立保存');
   }
  }else if(row.kind==='photographer'){
   data.availability=Array.isArray(source.availability)?source.availability.filter(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)).slice(0,31):[];
   data.experience=text(source.experience,6500);data.photoUrl=link(source.externalPhotoUrl);if(!data.photoUrl||!data.availability.length)missing.push('原攝影作品集或出勤日期未核實');
  }else{
   for(const k of ['performer','character','social','title','description','needs'])data[k]=text(source[k],2500);
   data.duration=int(source.duration)??text(source.duration,40);data.photoUrl=link(source.externalPhotoUrl);
   if(!data.character)missing.push('角色資料未保留');
  }
  if(!c.name||!c.phone||!c.email){
   // Contact adapter must resolve exactly one scoped member. Do not guess from receipt ID or public output.
   const trusted=row.payloadAvailable===true?(row.memberContact??await readContact({tenant:T,sessionId:S,memberId:row.memberId,receipt:row.receipt,kind:row.kind})):null;
   if(trusted?.tenant===T&&trusted.memberId===row.memberId&&trusted.verified===true){c=cleanContact(trusted.contact);contactSource=trusted.historical===true?'報名時保存聯絡資料':'現行會員資料（非報名時快照）';if(trusted.historical!==true)missing.push('聯絡資料為目前會員狀態，非舊件快照');}
   if(!c.name||!c.phone||!c.email)missing.push('聯絡資料未核實');
  }
  if(!row.payload||row.payloadAvailable!==true)missing.push('原始填寫資料未保留或已逾期限');
  
  // Date preference and actual organizer assignment have distinct semantics. Never infer historical dates.
  if(!Object.hasOwn(row,'availability')||!Object.hasOwn(row,'assignedDate'))throw Error('date snapshot unavailable');
  const allowedDate=d=>d==='2027-03-13'||d==='2027-03-14';
  const availability=Array.isArray(row.availability)&&row.availability.length>0&&row.availability.length<=2&&new Set(row.availability).size===row.availability.length&&row.availability.every(allowedDate)?[...row.availability].sort():null;
  const assignedDate=row.assignedDate===null?null:row.assignedDate;
  if(assignedDate!==null&&(row.kind==='photographer'||!allowedDate(assignedDate)||!availability?.includes(assignedDate)))throw Error('assigned date inconsistent');
  if(!availability)missing.push('可配合日期未保留或無法核實');
  const agreementVersion=text(row.agreementVersion,100);if(!agreementVersion)missing.push('未有獨立總合約版本快照');
  entries.push({receipt:row.receipt,kind:row.kind,status:row.status,registeredAt:text(row.registeredAt,50),stageOrder:int(row.stageOrder),checkedInAt:text(row.checkedInAt,50)||null,contestFeeTwd:int(row.contestFeeTwd),summary:text(row.summary,1000),agreementVersion,...(row.submissionPending===true?{submissionPending:true}:{}),...(data.teammate?{duoRepresentativeConsent:copy(row.duoRepresentativeConsent,['accepted','version','acceptedAt','guardianPaperRequired'])}:{}),contact:c,contactSource,dataState:missing.length?'legacy_partial':'complete',missing:[...new Set(missing)],data,availability,assignedDate});
 }
 return {ok:true,complete:true,total:snapshot.total,entries};
}
async function smallBody(req,max=12000){if(!req.body||Number(req.headers.get('content-length')||0)>max)return null;const r=req.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});let len=0,txt='';try{for(;;){const {done,value}=await r.read();if(done)break;len+=value.length;if(len>max){await r.cancel();return null}txt+=d.decode(value,{stream:true})}return JSON.parse(txt+d.decode())}catch{return null}finally{r.releaseLock()}}
export function wrapCoserFullExport(base,{loadFreshAdminAuthorization,authAllowsSession,readSnapshot,readContact,readKey,clock=Date.now}){
 if([loadFreshAdminAuthorization,authAllowsSession,readSnapshot,readKey].some(x=>typeof x!=='function'))throw TypeError('missing trusted integration');
 const result=(body,status=200,origin='')=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin',...(origin?{'Access-Control-Allow-Origin':origin}:{})}});
 const failure=(status,error,origin)=>result({ok:false,error},status,origin);
 return {...base,async fetch(request,env,ctx){
  const u=new URL(request.url);if(u.searchParams.get('action')!=='coserFullExport')return base.fetch(request,env,ctx);
  const origin=request.headers.get('origin')??'';
  if(origin&&!['https://2b-love.com','https://www.2b-love.com'].includes(origin))return failure(403,'沒有此場次權限','');
  if(request.method==='OPTIONS'&&origin)return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','Vary':'Origin'}});
  if(request.method!=='POST'||u.searchParams.has('token')||u.searchParams.has('email'))return failure(400,'請核對操作方式',origin);
  if(env?.COSER_FULL_EXPORT_READY!=='true')return failure(503,'完整報名資料匯出尚未啟用',origin);
  try{
   if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return failure(400,'請核對資料',origin);
   const p=await smallBody(request);
   if(!p||Array.isArray(p)||Object.keys(p).some(k=>!['action','tenant','sessionId','email','token','kind'].includes(k))||p.action!==undefined&&p.action!=='coserFullExport'||!['all',...KINDS].includes(p.kind??'all')||p.tenant!==T||p.sessionId!==S||typeof p.email!=='string'||typeof p.token!=='string'||p.token.length>8192)return failure(403,'沒有此場次權限',origin);
   const auth=await loadFreshAdminAuthorization(env,p.email,p.token,T);
   if(!auth||auth.tenantId!==T||!['platform_super_admin','organizer_owner'].includes(auth.role)||auth.capabilities?.canManageRegistrations!==true||!auth.staffId||!authAllowsSession(auth,S))return failure(403,'沒有完整名單權限',origin);
   const snapshot=await readSnapshot({env,tenant:T,sessionId:S,kind:p.kind??'all',actorId:auth.staffId});
   if((p.kind??'all')!=='all'&&snapshot?.rows?.some(r=>r.kind!==p.kind))return failure(503,'名單範圍無法確認',origin);
   const exported=await projectFullSnapshot(snapshot,{readKey:k=>readKey(env,k),readContact:v=>readContact?.(env,v),clock});
   // Auth is checked again before disclosing the snapshot.
   const again=await loadFreshAdminAuthorization(env,p.email,p.token,T);
   if(!again||again.tenantId!==T||again.staffId!==auth.staffId||again.role!==auth.role||again.capabilities?.canManageRegistrations!==true||!authAllowsSession(again,S))return failure(403,'權限已變更，未匯出',origin);
   return result(exported,200,origin);
  }catch{return failure(503,'無法核實完整名單，未匯出',origin);}
 }};
}
