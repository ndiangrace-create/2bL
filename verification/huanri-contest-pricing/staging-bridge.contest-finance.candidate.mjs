import {makeCoserAdapter} from '../2bl-coser-combined/worker-adapter.mjs';
import {bindExisting2BL,TENANT} from '../2bl-coser-combined/identity-2bl.mjs';
import {CONTEST_SESSION} from '../2bl-coser-combined/duo-contract.mjs';
const route=Object.freeze({coserSettings:'settings',coserMine:'mine',coserSubmit:'submit',coserPaymentRead:'contest-payment-read',coserPaymentReport:'contest-payment-report',coserPhoto:'photo',coserDuoStart:'duo-start',coserDuoStatus:'duo-status',coserDuoPrepare:'duo-prepare',coserDuoMailSend:'duo-mail-send',coserDuoMailConfirm:'duo-mail-confirm',coserDuoProof:'duo-proof-upload',coserDuoConfirm:'duo-confirm'});
const ORIGINS=new Set(['https://2b-love.com','https://www.2b-love.com']);
const KINDS=['duo','solo','talent','debut','photographer'];
const MAX=128*1024, PHOTO_BYTES=2*1024*1024;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const isoDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const plain=p=>p&&typeof p==='object'&&!Array.isArray(p);
const text=(x,max)=>typeof x==='string'&&x.length<=max?x:'';
const pn=x=>Number.isSafeInteger(x)&&x>=0?x:0;
const closed=(readiness={})=>({readiness:{enabled:false,identity:false,photoUploads:false,photoLinks:false,protectedProofs:false,receive:false,...readiness},...Object.fromEntries(KINDS.map(k=>[k,{open:false,limit:null,used:0,rule:'',version:''}]))});
const scopeMatches=p=>p.sessionId===CONTEST_SESSION&&['tenant','tenantId','_tenantId','tenant_id'].every(k=>p[k]===undefined||p[k]===TENANT);
const statusText={'400':'請核對報名資料','403':'沒有這個場次的權限','404':'找不到活動','405':'此操作必須使用 POST','413':'資料太大，請不要直接上傳檔案到報名欄位','503':'報名尚未開放'};
const failure=(status)=>({status,body:{ok:false,error:statusText[status]??'無法確認，請稍後再試'}});
function response(result,origin){
 const h=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-site','Vary':'Origin'});
 if(ORIGINS.has(origin))h.set('Access-Control-Allow-Origin',origin);
 return new Response(JSON.stringify(result.body),{status:result.status,headers:h});
}
async function jsonBody(req,max=MAX){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??'')||!req.body)return {error:400};
 if(Number(req.headers.get('content-length')??0)>max)return {error:413};
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,x='';
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;
   n+=value.byteLength;if(n>max){await reader.cancel();return {error:413};}
   x+=decoder.decode(value,{stream:true});
  }
  x+=decoder.decode();const p=JSON.parse(x);return plain(p)?{body:p}:{error:400};
 }catch{return {error:400};}finally{reader.releaseLock();}
}
function decodePhoto(v){
 if(typeof v!=='string'||v.length>Math.ceil(PHOTO_BYTES/3)*4+30)return null;
 const m=/^data:image\/(png|jpeg);base64,([a-z0-9+/]+={0,2})$/i.exec(v);
 if(!m)return null;
 try{
  const b=atob(m[2]);if(b.length<8||b.length>PHOTO_BYTES||btoa(b)!==m[2])return null;
  const bytes=Uint8Array.from(b,c=>c.charCodeAt(0)),image=m[1].toLowerCase();
  const sig=image==='png'?[137,80,78,71,13,10,26,10]:[255,216,255];
  if(!sig.every((x,i)=>bytes[i]===x))return null;
  return {mediaType:'image/'+image,bytes};
 }catch{return null;}
}
function ownMine(raw){
 const items=raw?.entries;
 if(!Array.isArray(items))throw Error('Expected scoped receipt projection');
 return {entries:items.filter(x=>KINDS.includes(x?.kind)&&['pending','supplement','accepted','rejected','cancelled'].includes(x.status)).map(x=>({receipt:text(x.receipt,80),kind:x.kind,status:x.status,registeredAt:text(x.registeredAt,40),summary:text(x.summary,1000)}))};
}
// Use native same-tenant settings and private transport only. No environment grants or migrations here.
export function wireCoserStaging(base,auth,bind){
 if(typeof base?.fetch!=='function'||typeof bind!=='function')throw TypeError('staging bindings missing');
 return {...base,async fetch(request,env,ctx){
  const url=new URL(request.url),key=url.searchParams.get('action');
  if(!Object.hasOwn(route,key))return base.fetch(request,env,ctx);
  const origin=request.headers.get('origin');
  if(origin&&!ORIGINS.has(origin))return response(failure(403),origin);
  if(request.method==='OPTIONS'&&origin){
   return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store',Vary:'Origin'}});
  }
  const action=route[key];
  let p;
  if(request.method==='GET'&&action==='settings'){
   p=Object.fromEntries(url.searchParams);
   if(['memberToken','token','email','idNumber'].some(k=>url.searchParams.has(k)))return response(failure(400),origin);
  }else if(request.method==='POST'){
   const parsed=await jsonBody(request,['photo','duo-proof-upload'].includes(action)?Math.ceil(PHOTO_BYTES/3)*4+24000:MAX);
   if(parsed.error)return response(failure(parsed.error),origin);
   p=parsed.body;
   if(p.action!==undefined&&p.action!==key)return response(failure(400),origin);
  }else return response(failure(405),origin);
  if(!scopeMatches(p))return response(failure(404),origin);
  if(env.COSER_INTEGRATION_MODE!=='staging')return response(action==='settings'?{status:200,body:closed()}:failure(503),origin);
  try{
   const core=await bind(env);
   const wiredIdentity=bindExisting2BL(env,auth);
   if(action==='contest-payment-read'||action==='contest-payment-report'){
    if(typeof core?.contestFinance!=='function')return response(failure(503),origin);
    const body=await core.contestFinance(action==='contest-payment-read'?'read':'report',p.memberToken,p);
    const headers={};
    return response({status:body.ok===true?200:body.code==='login-required'?401:409,body,headers},origin);
   }
   const ready=core?.readiness;
   const isReady=ready?.enabled===true&&ready.identity===true&&ready.receive===true;
   const canPhoto=isReady&&ready.photoUploads===true&&typeof core.uploadPhoto==='function';
   const canLink=isReady&&ready.photoLinks===true;
   const teamOnce=isReady&&ready.teamOnce===true&&['compileTeamOnce','receiveTeamOnce'].every(k=>typeof core?.[k]==='function');
   const legacyDuo=!teamOnce&&isReady&&ready.protectedProofs===true&&typeof core.receiveWithDuoProofs==='function'&&['proof','confirmation','submission','stageTeam'].every(k=>typeof core.duo?.[k]==='function');
   const canDuo=teamOnce||legacyDuo;
   const canSolo=teamOnce&&canLink&&ready.solo===true&&typeof core.compileSolo==='function';
   if(['duo-start','duo-status','duo-prepare','duo-mail-send','duo-mail-confirm','duo-proof-upload','duo-confirm'].includes(action)){
    if(!legacyDuo)return response(failure(503),origin);
    const duoScope={tenant:TENANT,sessionId:CONTEST_SESSION};
    const member=await wiredIdentity.applicant({memberToken:p.memberToken},duoScope);
    if(!member)return response({status:401,body:{ok:false,error:'請先登入自己的 2BL 帳號'}},origin);
    const {requestId,version,role,invite,partnerEmail,proofs,profile,acceptRules,acceptDisplay,challengeId,code}=p;
    const q={...duoScope,requestId,version,role,invite,partnerEmail,proofs,profile,acceptRules,acceptDisplay,challengeId,code,memberToken:p.memberToken};
    if(action!=='duo-proof-upload')return response(await core.duo.confirmation(action.slice(4),q),origin);
    const verified=await auth.verifyMemberSessionToken(env,TENANT,p.memberToken);
    const verifiedEmail=verified?.member?.email;
    if(verified?.member?.member_id!==member.memberId||verified?.member?.tenant_id!==TENANT||typeof verifiedEmail!=='string')return response(failure(403),origin);
    if(!uuid(requestId)||!['idFront','idBack','signature'].includes(p.slot))return response(failure(400),origin);
    const permitted=await core.duo.confirmation('prepare',q);
    if(permitted?.status!==200||permitted?.body?.ok!==true||permitted.body.mailboxRequired===true)return response(failure(403),origin);
    const image=decodePhoto(p.dataUrl);if(!image)return response(failure(400),origin);
    const uploaded=await core.duo.proof({...duoScope,requestId,memberId:member.memberId,verifiedEmail,role,version,invite,slot:p.slot,...image});
    return response(uuid(uploaded?.ref)?{status:200,body:{ok:true,ref:uploaded.ref}}:failure(503),origin);
   }
   if(action==='settings'&&!isReady)return response({status:200,body:closed()},origin);
   if(action==='photo'){
    if(!canPhoto)return response(failure(503),origin);
    const member=await wiredIdentity.applicant({memberToken:p.memberToken},{tenant:TENANT,sessionId:CONTEST_SESSION});
    if(!member)return response({status:401,body:{ok:false,error:'請先登入原 2BL 會員'}},origin);
    if(!uuid(p.requestId)||!KINDS.includes(p.kind)||p.kind==='photographer'||p.kind==='duo'&&!canDuo)return response(failure(400),origin);
    const item=(await core.readPublicSettings({tenant:TENANT,sessionId:CONTEST_SESSION}))?.[p.kind];
    if(item?.open!==true||!item.rule||!item.version||(item.limit!=null&&(!Number.isSafeInteger(item.limit)||item.limit<=pn(item.used))))return response(failure(503),origin);
    const image=decodePhoto(p.dataUrl);if(!image)return response(failure(400),origin);
    let saved;
    if(p.kind==='duo'&&legacyDuo){
     const v=await auth.verifyMemberSessionToken(env,TENANT,p.memberToken);
     if(v?.member?.member_id!==member.memberId||v?.member?.tenant_id!==TENANT||typeof v.member.email!=='string')return response(failure(403),origin);
     const ref=await core.duo.proof({tenant:TENANT,sessionId:CONTEST_SESSION,requestId:p.requestId,memberId:member.memberId,verifiedEmail:v.member.email,role:'owner',version:item.version,slot:'costumePhoto',...image});
     saved={photoRef:ref?.ref};
    }else saved=await core.uploadPhoto({tenant:TENANT,sessionId:CONTEST_SESSION,memberId:member.memberId,requestId:p.requestId,kind:p.kind,...image});
    if(!uuid(saved?.photoRef))return response(failure(503),origin);
    return response({status:200,body:{ok:true,photoRef:saved.photoRef}},origin);
   }
   if(action==='submit'){
    if(!isReady||!plain(p.entries))return response(failure(isReady?400:503),origin);
    const keys=Object.keys(p.entries);
    if(keys.includes('solo')&&!canSolo||keys.includes('duo')&&!canDuo||keys.some(k=>k==='talent'||k==='debut')&&!(canPhoto||canLink)||keys.includes('photographer')&&!canLink)return response(failure(503),origin);
   }
   const adapter=makeCoserAdapter({...core,...wiredIdentity,today:isoDay,...(legacyDuo?{compileDuo:x=>core.duo.submission(x),stageProtected:x=>x.kind==='duo'?core.duo.stageTeam(x):core.stageProtected(x)}:{}),readMine:async s=>ownMine(await core.readMine(s))});
   const result=await adapter(action,{memberToken:p.memberToken},p);
   if(action==='settings'&&result.status===200){
    result.body={...result.body,readiness:{enabled:true,identity:true,photoUploads:canPhoto,photoLinks:canLink,protectedProofs:canDuo,duoBrowserFlow:legacyDuo,teamOnce,receive:true}};
    for(const k of KINDS){const x=result.body[k];x.open=(k==='solo'?canSolo:k==='duo'?canDuo:k==='photographer'?canLink&&x.availableDates.length>0:(canPhoto||canLink))&&x.open===true&&(x.limit==null||(Number.isSafeInteger(x.limit)&&x.limit>pn(x.used)))&&Boolean(x.rule&&x.version);}
   }
   return response(result,origin);
  }catch{return response(action==='settings'?{status:200,body:closed()}:failure(503),origin);}
 }};
}
