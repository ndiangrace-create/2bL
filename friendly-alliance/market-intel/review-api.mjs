import {authorizeFriendlyStoreOwner} from '../store-review-api.mjs';
import {eventRange,dateOnly} from './event-contract.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const statuses=['pending','active','paused','rejected'];
const fail=(status,error)=>({ok:false,status,error});
const page=(body)=>({after:body.after??null,limit:body.limit??50});
const pageValid=({after,limit})=>(after===null||uuid(after))&&Number.isInteger(limit)&&limit>=1&&limit<=100;
const pageResult=(rows,limit)=>({ok:true,status:200,rows,next:rows.length===limit?rows.at(-1).id:null});
const validRows=(rows,limit,after=null)=>{
 if(!Array.isArray(rows)||rows.length>limit)return false;
 let last=after?.toLowerCase()||'';
 for(const r of rows){if(!r||!uuid(r.id)||r.id.toLowerCase()<=last)return false;last=r.id.toLowerCase();}
 return true;
};
export async function listMarketInbox({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 const p=page(body);
 if(!pageValid(p)||!statuses.includes(body.reviewStatus))return fail(400,'請確認查詢條件');
 try{
  const rows=await dbRpc(env,'friendly_market_inbox',{p_tenant:'tuibile',p_status:body.reviewStatus,p_after:p.after,p_limit:p.limit});
  if(!validRows(rows,p.limit,p.after))throw Error('invalid inbox response');
  return pageResult(rows,p.limit);
 }catch{return fail(503,'暫時無法讀取待審活動');}
}
// Corrections are restricted to non-identity fields; evidence and source stay immutable.
export function normalizeMarketCorrection(change){
 const keys=Object.keys(change), allowed=['organizer','deadline','application_url','categories','fee'];
 if(!keys.length||keys.some(k=>!allowed.includes(k)))throw Error('invalid correction');
 const out={};
 const clean=(v,n,required=false)=>{if(typeof v!=='string'||v.length>n||/[\u0000-\u001f\u007f]/.test(v)||(required&&!v.trim()))throw Error('invalid text');return v.trim();};
 for(const k of keys){
  const v=change[k];
  if(k==='organizer'||k==='fee')out[k]=clean(v,120,k==='organizer');
  else if(k==='deadline'){if(v!==null&&!dateOnly(v))throw Error('invalid deadline');out[k]=v;}
  else if(k==='categories'){if(!Array.isArray(v)||v.length>20)throw Error('invalid categories');out[k]=[...new Set(v.map(x=>clean(x,60,true)))];}
  else {if(typeof v!=='string'||v.length>2048||/[\u0000-\u0020\u007f\\]/.test(v))throw Error('invalid URL');const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.href.length>2048)throw Error('invalid URL');out[k]=u.href;}
 }
 return out;
}
export async function reviewMarketEvent({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 const {eventId,revision,action,change}=body;
 if(!uuid(eventId)||!Number.isInteger(revision)||revision<0||revision>=2147483647||
 !['approve','pause','reject','correct','reopen'].includes(action)||!change||typeof change!=='object'||Array.isArray(change))return fail(400,'請重新確認活動審核資料');
 const allowed=['public_consent','source_verified','location_verified','application_verified_url','source_verified_url','verified_start_date','verified_end_date','verified_address','verified_city','recruitment_status','latitude','longitude'];
 let normalized=change;
 if(action==='correct'){try{normalized=normalizeMarketCorrection(change);}catch{return fail(400,'請確認修正欄位、日期及網址');}}
 else if(Object.keys(change).some(k=>!allowed.includes(k))||(action!=='approve'&&Object.keys(change).length))return fail(400,'請重新確認活動審核資料');
 try{
  const r=await dbRpc(env,'friendly_market_review',{p_tenant:'tuibile',p_actor:auth.staffId,p_id:eventId,p_revision:revision,p_action:action,p_change:normalized});
  if(r?.outcome==='saved'&&r.revision===revision+1&&r.status===({approve:'active',pause:'paused',reject:'rejected',correct:'pending',reopen:'pending'})[action])return {ok:true,status:200,reviewStatus:r.status,revision:r.revision};
  if(r?.outcome==='no_change')return fail(409,'欄位未變更');
  if(r?.outcome==='not_found')return fail(404,'查無活動');
  if(['stale','invalid_transition'].includes(r?.outcome))return fail(409,'資料已更新或狀態不符，請重新讀取');
  if(r?.outcome==='missing_public_requirements')return fail(422,'請確認來源、公開同意、日期、定位及報名網址');
  return fail(503,'暫時無法確認審核結果');
 }catch(e){
  // The existing Worker dbRpc wraps PostgREST errors in Error.message and drops .code.
  // Recover only the expected SQLSTATE from this exact RPC; never expose DB error details.
  let code=e?.code;
  const prefix='DB RPC friendly_market_review: ';
  if(!code&&typeof e?.message==='string'&&e.message.startsWith(prefix)){
   try{code=JSON.parse(e.message.slice(prefix.length))?.code;}catch{/* unknown transport failure */}
  }
  return code==='22023'?fail(400,'請重新確認活動審核資料'):fail(503,'暫時無法確認審核結果');
 }
}
export async function listPublicMarketEvents({env,query={},dbRpc,now=new Date()}){
 const p=page(query);let range;
 try{range=eventRange(query.kind??'month',now,query.from,query.to);}catch{return fail(400,'請確認日期區間');}
 if(!pageValid(p)||(query.recruiting!==undefined&&typeof query.recruiting!=='boolean'))return fail(400,'請確認查詢條件');
 try{
  const rows=await dbRpc(env,'friendly_market_public',{p_from:range[0],p_to:range[1],p_recruiting:query.recruiting??false,p_after:p.after,p_limit:p.limit+1});
  if(!validRows(rows,p.limit+1,p.after))throw Error('invalid public response');
  const fields=['id','resource_type','origin','name','organizer','city','address','start_date','end_date','deadline','latitude','longitude','application_url','source_url','categories','fee','recruitment_status'];
  // Defense in depth: do not forward unknown columns from the RPC.
  const publicRows=rows.slice(0,p.limit).map(r=>Object.fromEntries(fields.filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]])));
  return {ok:true,status:200,rows:publicRows,next:rows.length>p.limit?publicRows.at(-1).id:null};
 }catch{return fail(503,'暫時無法讀取市集活動');}
}
