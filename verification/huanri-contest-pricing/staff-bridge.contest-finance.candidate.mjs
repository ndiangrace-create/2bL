import {bindExisting2BL,TENANT} from '../2bl-coser-combined/identity-2bl.mjs';
import {CONTEST_SESSION} from '../2bl-coser-combined/duo-contract.mjs';
const actions=Object.freeze({
 coserOrganizerSettings:'configure-coser',coserOrganizerSaveSettings:'configure-coser',
 coserAdminRoster:'review-registrations',coserReview:'review-registrations',coserStage:'review-registrations',
 coserOnsite:'onsite-checkin',coserCheckin:'onsite-checkin',coserExport:'review-registrations',
 coserOnsiteExport:'onsite-checkin',coserDuoDoorConfirm:'onsite-checkin',coserDuoDoorDetails:'onsite-checkin',coserSoloDoorDetails:'onsite-checkin',coserReviewPhoto:'review-registrations'
});
const firstKinds=['duo','talent','debut'], kinds=[...firstKinds,'solo','photographer'], statuses=['pending','supplement','accepted','rejected','cancelled'];
const origins=['https://2b-love.com','https://www.2b-love.com'];
const limited=(x,n)=>typeof x==='string'&&x.length<=n?x:'';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
function normalizeAvailableDates(x){
 if(!Array.isArray(x)||x.length>31||!x.every(d=>{
  if(typeof d!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(d))return false;
  const dt=new Date(d+'T00:00:00Z');return Number.isFinite(+dt)&&dt.toISOString().slice(0,10)===d;
 })||new Set(x).size!==x.length)return null;
 return [...x].sort();
}
export function normalizeOrganizerOptions(p){
 const date=v=>v===null||typeof v==='string'&&v.length<=40&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)&&Number.isFinite(Date.parse(v));
 const input=p?.options;
 if(!uuid(p?.revision)||typeof p.accepting!=='boolean'||!date(p.startAt)||!date(p.endAt)||
    (p.startAt!==null&&p.endAt!==null&&Date.parse(p.startAt)>=Date.parse(p.endAt))||
    !input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!kinds.includes(k))||firstKinds.some(k=>!Object.hasOwn(input,k)))return null;
 const out={};
 for(const k of Object.keys(input)){
  const o=input[k];
  if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(v=>!['accepting','capacity','rule','displayName'].includes(v)&&!(k==='photographer'&&v==='availableDates'))||
    typeof o.accepting!=='boolean'||!(o.capacity===null||Number.isSafeInteger(o.capacity)&&o.capacity>=1&&o.capacity<=10000)||
    !(o.rule===null||typeof o.rule==='string'&&o.rule.length<=50000))return null;
  const rule=o.rule?.trim()||null;
  if(o.accepting&&!rule)return null;
  out[k]={accepting:o.accepting,capacity:o.capacity,rule};
  if(k==='photographer'&&Object.hasOwn(o,'availableDates')){
   const availableDates=normalizeAvailableDates(o.availableDates);
   if(!availableDates||o.accepting&&!availableDates.length)return null;
   out[k].availableDates=availableDates;
  }
  if(Object.hasOwn(o,'displayName')){
   const name=o.displayName;
   if(!(name===null||typeof name==='string'&&name.trim().length<=120))return null;
   out[k].displayName=name?.trim()||null;
  }
 }
 return out;
}
function httpsPhotoLink(value){
 if(typeof value!=='string'||value.length>2048||!/^https:\/\//i.test(value)||/[\x00-\x20\x7f\\]/.test(value))return '';
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&url.hostname?url.href:'';}catch{return '';}
}
const err=(status,error)=>({status,body:{ok:false,error}});
const noScope=()=>err(403,'沒有這個場次的權限');
const bad=()=>err(400,'請核對活動資料');
const safeRows=(rows,{kind='all',onsite=false,reviewLinks=false}={})=>{
 if(!Array.isArray(rows))throw Error('fixture projection not available');
 return rows.filter(e=>uuid(e?.receipt)&&kinds.includes(e.kind)&&statuses.includes(e.status)
 &&(!onsite||e.status==='accepted'&&e.kind!=='photographer')&&(kind==='all'||e.kind===kind)).map(e=>({
  ...(!onsite&&['solo','duo'].includes(e.kind)&&Number.isSafeInteger(e.contestFeeTwd)&&e.contestFeeTwd>=0&&e.contestFeeTwd<=1000000?{contestFeeTwd:e.contestFeeTwd}:{}),
  ...(reviewLinks&&httpsPhotoLink(e.externalPhotoUrl)?{externalPhotoUrl:httpsPhotoLink(e.externalPhotoUrl)}:{}),
  ...(!onsite&&e.kind==='photographer'?{availability:normalizeAvailableDates(e.availability)??[],experience:limited(e.experience,650)}:{}),
  receipt:e.receipt,registeredAt:limited(e.registeredAt,40),kind:e.kind,status:e.status,summary:limited(e.summary,1000),
  sequence:Number.isSafeInteger(e.sequence)&&e.sequence>0?e.sequence:null,
  stageOrder:Number.isSafeInteger(e.stageOrder)&&e.stageOrder>0?e.stageOrder:null,checkedInAt:limited(e.checkedInAt,40)||null
 }));
};
const response=({status,body},origin)=>{
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
 if(origins.includes(origin))headers['Access-Control-Allow-Origin']=origin;
 return new Response(JSON.stringify(body),{status,headers});
};
async function readSmallJson(request,max=12000){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??'')||!request.body||Number(request.headers.get('content-length')||0)>max)return null;
 const decoder=new TextDecoder('utf-8',{fatal:true}),reader=request.body.getReader();let total=0,txt='';
 try{for(;;){const {value,done}=await reader.read();if(done)break;
  total+=value.byteLength;if(total>max){await reader.cancel();return null;}txt+=decoder.decode(value,{stream:true});}
  const p=JSON.parse(txt+decoder.decode());return p&&typeof p==='object'&&!Array.isArray(p)?p:null;
 }catch{return null;}finally{reader.releaseLock();}
}
export function wireCoserStaffStaging(base,auth,dbRpc,{resolveDuoDoorDetails,resolveSoloDoorDetails,resolveReviewPhoto,readTransferSnapshot}={}){
 if(typeof dbRpc!=='function')throw TypeError('native RPC dependency required');
 return {...base,async fetch(request,env,ctx){
  const url=new URL(request.url),key=url.searchParams.get('action');
  if(!Object.hasOwn(actions,key))return base.fetch(request,env,ctx);
  const origin=request.headers.get('origin');
  if(origin&&!origins.includes(origin))return response(noScope(),origin);
  if(request.method==='OPTIONS'&&origin)return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','Vary':'Origin'}});
  if(request.method!=='POST')return response(err(405,'這個操作只接受 POST'),origin);
  if(env.COSER_INTEGRATION_MODE!=='staging')return response(err(503,'舞台後台尚未啟用'),origin);
  if(['token','email','memberToken'].some(k=>url.searchParams.has(k)))return response(bad(),origin);
  const p=await readSmallJson(request,key==='coserOrganizerSaveSettings'?650000:12000);
  if(!p||p.action!==undefined&&p.action!==key)return response(bad(),origin);
  if(p.sessionId!==CONTEST_SESSION||['tenant','tenantId','_tenantId','tenant_id'].some(k=>p[k]!==undefined&&p[k]!==TENANT))return response(noScope(),origin);
  try{
   const auth2=bindExisting2BL(env,auth);
   const staff=await auth2.authorizeStaff({email:p.email,token:p.token},{tenant:TENANT,sessionId:CONTEST_SESSION,permission:actions[key]});
   if(!staff?.actorId||staff.tenant!==TENANT)return response(noScope(),origin);
   if(key==='coserOrganizerSettings'||key==='coserOrganizerSaveSettings'){
    const scope={p_t:TENANT,p_s:CONTEST_SESSION};
    let result;
    const pricing=env.COSER_PRICING_READY==='true';
    if(key==='coserOrganizerSettings')result=await dbRpc(env,pricing?'coser_pricing_settings_read':'coser_organizer_settings_read',scope);
    else {
     const opts=normalizeOrganizerOptions(p);
     if(!opts)return response(bad(),origin);
     const inputs={...scope,p_revision:p.revision,p_accepting:p.accepting,p_start:p.startAt,p_end:p.endAt,p_options:opts};
     if(pricing){
      const fees=p.competitionFees,valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
      if(!fees||typeof fees!=='object'||Array.isArray(fees)||Object.keys(fees).length!==2||
         !Object.hasOwn(fees,'solo')||!Object.hasOwn(fees,'duo')||!valid(fees.solo)||!valid(fees.duo))
       return response(err(400,'請重新讀取報名設定，並填寫有效的單人及雙人報名費（0 或正整數）'),origin);
      result=await dbRpc(env,'coser_pricing_settings_save',{...inputs,p_fees:{solo:fees.solo,duo:fees.duo}});
     } else {
      if(Object.hasOwn(p,'competitionFees'))return response(err(409,'報名費設定尚未開放，未儲存任何變更'),origin);
      result=await dbRpc(env,'coser_organizer_settings_save',inputs);
     }
    }
    if(result?.ok===true)return response({status:200,body:result},origin);
    const text={stale:'設定已被更新。請重新載入再儲存。','capacity-used':'名額不能少於目前已收件數。',invalid:'請檢查收件期間、名額與各項規則。',missing:'尚未建立這個場次的報名設定。'};
    return response(err(409,text[result?.code]||'暫時無法讀取報名設定'),origin);
   }
   const read=['coserAdminRoster','coserOnsite','coserExport','coserOnsiteExport'].includes(key);
   if(read){
    const onsite=key==='coserOnsite'||key==='coserOnsiteExport', kind=p.kind??'all';
    if(kind!=='all'&&!(onsite?[...firstKinds,'solo']:kinds).includes(kind))return response(bad(),origin);
    const result=await dbRpc(env,'coser_wire_staff_roster',{p_t:TENANT,p_s:CONTEST_SESSION,p_onsite:onsite});
    const entries=safeRows(result?.entries,{kind,onsite,reviewLinks:key==='coserExport'});
    if(key==='coserOnsite'&&entries.some(e=>e.kind==='duo')){
     const door=await dbRpc(env,'coser_duo_door_roster',{p_t:TENANT,p_s:CONTEST_SESSION});
     if(!door?.duoDoors||typeof door.duoDoors!=='object')throw Error('door roster unavailable');
     for(const e of entries)if(e.kind==='duo'){
      const d=door.duoDoors[e.receipt];
      e.door={player1Verified:d?.player1Verified===true,player2Verified:d?.player2Verified===true};
     }
    }
    return response({status:200,body:{ok:true,entries}},origin);
   }
   if(!uuid(p.receipt)||!kinds.includes(p.kind))return response(bad(),origin);
   if(p.kind==='photographer'&&['coserStage','coserCheckin','coserDuoDoorDetails','coserDuoDoorConfirm'].includes(key))return response(bad(),origin);
   const target={p_tenant:TENANT,p_session:CONTEST_SESSION,p_receipt:p.receipt,p_kind:p.kind};
   if(key==='coserReviewPhoto'){
    if(typeof resolveReviewPhoto!=='function')return response(err(503,'照片審閱尚未開放'),origin);
    const img=await resolveReviewPhoto({env,tenant:TENANT,sessionId:CONTEST_SESSION,receipt:p.receipt,kind:p.kind,actorId:staff.actorId});
    if(img?.externalPhotoUrl!=null){
     const externalPhotoUrl=httpsPhotoLink(img.externalPhotoUrl);
     if(!externalPhotoUrl)return response(err(404,'出角照片連結無法使用'),origin);
     return response({status:200,body:{ok:true,externalPhotoUrl}},origin);
    }
    if(!(img?.bytes instanceof Uint8Array)||!['image/jpeg','image/png'].includes(img.mime))return response(err(404,'未提供照片或已逾保存期限'),origin);
    const h=new Headers({'Content-Type':img.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'});
    if(origins.includes(origin))h.set('Access-Control-Allow-Origin',origin);
    return new Response(img.bytes,{headers:h});
   }
   if(key==='coserSoloDoorDetails'){
    if(p.kind!=='solo')return response(bad(),origin);
    if(env.COSER_SOLO_READY!=='true'||typeof resolveSoloDoorDetails!=='function')
     return response(err(503,'單人組現場核對資料尚未開放'),origin);
    const item=await resolveSoloDoorDetails({env,tenant:TENANT,sessionId:CONTEST_SESSION,receipt:p.receipt,actorId:staff.actorId});
    const name=limited(item?.name,160).trim();
    if(!name||typeof item?.minor!=='boolean')return response(err(404,'找不到可核對的單人組資料'),origin);
    return response({status:200,body:{ok:true,player:{name,minor:item.minor}}},origin);
   }
   if(key==='coserDuoDoorDetails'){
    if(p.kind!=='duo')return response(bad(),origin);
    if(typeof resolveDuoDoorDetails!=='function')return response(err(503,'現場核對資料尚未接通'),origin);
    const lookup=await dbRpc(env,'coser_duo_door_roster',{p_t:TENANT,p_s:CONTEST_SESSION});
    if(!lookup?.duoDoors||!Object.hasOwn(lookup.duoDoors,p.receipt))return response(err(404,'找不到已錄取的雙人賽隊伍'),origin);
    const details=await resolveDuoDoorDetails({env,tenant:TENANT,sessionId:CONTEST_SESSION,receipt:p.receipt,actorId:staff.actorId});
    if(!details)return response(err(404,'找不到可核對的資料'),origin);
    const players={};
    for(const k of ['player1','player2']){
      const name=limited(details[k]?.name,120).trim(), minor=details[k]?.minor;
      if(!name||typeof minor!=='boolean')return response(err(409,'選手資料尚未完整，請交由主辦確認'),origin);
      players[k]={name,minor};
    }
    return response({status:200,body:{ok:true,players}},origin);
   }
   let y;
   if(key==='coserReview'){
    if(!statuses.includes(p.expectedStatus)||!statuses.includes(p.status)||typeof (p.note??'')!=='string'||(p.note??'').length>300)return response(bad(),origin);
    if(['solo','duo'].includes(p.kind)&&env.COSER_CONTEST_PAYMENT_READY==='true'){
     const snap=p.status==='accepted'&&typeof readTransferSnapshot==='function'?await readTransferSnapshot(env,TENANT,CONTEST_SESSION):null;
     y=await dbRpc(env,'coser_review_native_transfer',{p_t:TENANT,p_s:CONTEST_SESSION,p_r:p.receipt,p_k:p.kind,
      p_expected:p.expectedStatus,p_next:p.status,p_actor:staff.actorId,p_note:p.note??'',p_profile_id:snap?.payment_profile_id??null,p_snapshot:snap});
    }else y=await dbRpc(env,'coser_review',{...target,p_state:p.expectedStatus,p_next:p.status,p_actor:staff.actorId,p_note:p.note??''});
   }else if(key==='coserDuoDoorConfirm'){
    if(p.kind!=='duo'||![1,2].includes(p.player)||typeof p.verified!=='boolean'||p.verified&&(p.idChecked!==true||p.paperSigned!==true))return response(bad(),origin);
    const {p_kind,...duoTarget}=target;
    y=await dbRpc(env,'coser_duo_door_confirm',{...duoTarget,p_player:p.player,p_verified:p.verified});
   }else{
    const stage=key==='coserStage';
    if(stage?(p.stageOrder!==null&&(!Number.isSafeInteger(p.stageOrder)||p.stageOrder<1||p.stageOrder>10000)):typeof p.checked!=='boolean')return response(bad(),origin);
    if(!stage&&p.kind==='solo'){
     if(env.COSER_SOLO_READY!=='true')return response(err(503,'單人組現場核對尚未開放'),origin);
     if(p.checked&&(p.idChecked!==true||p.paperSigned!==true))return response(err(400,'請先核對本人證件並確認本人親簽'),origin);
     y=await dbRpc(env,'coser_solo_checkin',{p_t:TENANT,p_s:CONTEST_SESSION,p_r:p.receipt,p_checked:p.checked,p_id:p.idChecked===true,p_sign:p.paperSigned===true});
    }else y=await dbRpc(env,'coser_update_stage_or_checkin',{...target,p_action:stage?'stage':'checkin',p_order:stage?p.stageOrder:null,p_checked:stage?null:p.checked});
   }
   const message={'finance-review-required':'已有付款回報，請先從原財務核對後再修改錄取狀態','finance-not-ready':'原收款設定暫時無法驗證，本次未更改審核狀態',duo_door_required:'請先核對兩位選手的證件並確認本人簽名，再完成整組報到',stale:'審核狀態已變更，請先重新整理',missing:'找不到可操作的報名項目',used_stage_order:'此上台順序已使用',capacity:'此項名額已滿',duplicate:'這項報名已存在'};
   return response(y?.ok===true?{status:200,body:{ok:true}}:err(409,message[y?.code]||'未能確認，請先重新整理'),origin);
  }catch{return response(err(503,'暫時不能確認，請先重新整理'),origin);}
 }};
}
