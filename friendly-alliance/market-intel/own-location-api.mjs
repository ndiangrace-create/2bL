// Owner-only location management. Does not edit the source session or its registration.
import {authorizeFriendlyStoreOwner} from '../store-review-api.mjs';
import {eventRange,taipeiDay} from './event-contract.mjs';
import {projectOwnSession} from './own-session-map.mjs';
const sid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const fail=(status,error)=>({ok:false,status,error});
const tenant='tuibile';
const sessionFields=['id','name','organizer','venue','region','status','force_cancel','dates_json'];
const locationFields=['enabled','verified','verified_venue','verified_region','city','address','latitude','longitude','revision'];
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(o,k)).map(k=>[k,o[k]]));
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const revisionValid=v=>Number.isInteger(v)&&v>=0&&v<2147483647;
export async function readOwnLocation({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 if(!sid(body.sessionId))return fail(400,'請確認場次編號');
 try{
  const r=await dbRpc(env,'friendly_own_location_read',{p_tenant:tenant,p_session:body.sessionId});
  if(r===null)return fail(404,'查無場次');
  if(!object(r?.session)||r.session.id!==body.sessionId||r.session.tenant_id!==tenant)throw Error('invalid session response');
  const l=r.location;
  if(l!==null&&(!object(l)||l.tenant_id!==tenant||l.session_id!==body.sessionId||l.verified!==true||typeof l.enabled!=='boolean'||!revisionValid(l.revision)||l.revision===0))throw Error('invalid location response');
  return {ok:true,status:200,session:pick(r.session,sessionFields),location:l===null?null:pick(l,locationFields),revision:l?.revision??0};
 }catch{return fail(503,'暫時無法讀取場次定位');}
}
export async function reviewOwnLocation({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 const {sessionId,revision,action,change}=body;
 const allowed=['verified','verified_venue','verified_region','city','address','latitude','longitude'];
 if(!sid(sessionId)||!revisionValid(revision)||!['verify','pause'].includes(action)||!object(change)||
  Object.keys(change).some(k=>!allowed.includes(k))||
  (action==='pause'&&Object.keys(change).length!==0))return fail(400,'請重新確認場次定位資料');
 if(action==='verify'&&(change.verified!==true||typeof change.verified_venue!=='string'||typeof change.verified_region!=='string'||
  typeof change.city!=='string'||typeof change.address!=='string'||!Number.isFinite(change.latitude)||!Number.isFinite(change.longitude)))return fail(422,'請先確認場地、地址及座標');
 try{
  const r=await dbRpc(env,'friendly_own_location_review',{p_tenant:tenant,p_actor:auth.staffId,p_session:sessionId,p_revision:revision,p_action:action,p_change:change});
  if(r?.outcome==='saved'&&r.revision===revision+1&&r.enabled===(action==='verify'))return {ok:true,status:200,revision:r.revision,enabled:r.enabled};
  if(r?.outcome==='not_found')return fail(404,'查無場次');
  if(['stale','invalid_transition'].includes(r?.outcome))return fail(409,'場次或定位已變更，請重新讀取');
  if(r?.outcome==='missing_requirements')return fail(422,'請重新核對公開狀態、場地、地址及座標');
  return fail(503,'暫時無法確認場次定位審核結果');
 }catch{return fail(503,'暫時無法確認場次定位審核結果');}
}

// Public own-session feed is intentionally separate from the external UUID feed.
// A cursor advances over inspected source rows, including filtered-out rows.
// Scan at most three source pages per request, stopping at the first match.
// Reuse the actual Worker registration availability helper. Older schemas or missing
// helpers remain unknown rather than advertising an unverified recruitment opening.
export async function listPublicOwnSessions({env,query={},dbRpc,registrationAvailability,now=new Date()}){
 const after=query.after??null,limit=query.limit??30,recruiting=query.recruiting??false;
 if((after!==null&&!sid(after))||!Number.isInteger(limit)||limit<1||limit>100||typeof recruiting!=='boolean')return fail(400,'請確認查詢條件');
 let range;
 try{range=eventRange(query.kind??'month',now,query.from,query.to);}catch{return fail(400,'請確認日期區間');}
 try{
  const today=taipeiDay(now),from=range[0]>today?range[0]:today,to=range[1];
  if(from>to)return {ok:true,status:200,rows:[],next:null};
  let cursor=after;
  for(let scan=0;scan<3;scan++){
   const page=await dbRpc(env,'friendly_own_location_page',{p_tenant:tenant,p_after:cursor,p_limit:limit,p_from:from,p_to:to});
   if(!Array.isArray(page)||page.length>limit)throw Error('invalid source page');
   let last=cursor??'';
   const rows=[];
   for(const entry of page){
    const s=entry?.session,l=entry?.location;
    if(!object(s)||!object(l)||s.tenant_id!==tenant||l.tenant_id!==tenant||!sid(s.id)||l.session_id!==s.id||s.id<=last)throw Error('invalid source row');
    last=s.id;
    let registrationOpen;
    if(Object.hasOwn(s,'registration_schedule_json')&&typeof registrationAvailability==='function'){
     try{
      const availability=registrationAvailability(s,now.getTime());
      if(typeof availability?.open==='boolean')registrationOpen=availability.open;
     }catch{/* Missing or failing helper must not advertise recruitment. */}
    }
    const row=projectOwnSession({session:s,location:l,registrationOpen,now,range,recruiting});
    if(row)rows.push(row);
   }
   const next=page.length===limit?last:null;
   if(rows.length||next===null||scan===2)return {ok:true,status:200,rows,next};
   cursor=next;
  }
  throw Error('unreachable source scan');
 }catch{return fail(503,'暫時無法讀取自家市集活動');}
}
