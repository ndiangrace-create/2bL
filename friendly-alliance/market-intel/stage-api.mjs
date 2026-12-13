import {previewBatch} from './event-contract.mjs';
import {authorizeFriendlyStoreOwner} from '../store-review-api.mjs';
const blocking=new Set(['missing_identity_or_location','invalid_event_dates','application_url_confirmation','evidence_missing','comment_thread_mismatch','deadline_confirmation']);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// Explicit owner action after preview: no trust in submitted status, keys, or AI approval.
// All rows remain private. Summary and cross-month flags require separate manual review.
export async function stageMarketBatch({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 let rows;
 try{rows=previewBatch(body);}catch{return {ok:false,status:400,error:'請確認原始串文與活動資料'};}
 const invalid=rows.map((r,i)=>({index:i,issues:r.issues.filter(x=>blocking.has(x))})).filter(r=>r.issues.length);
 if(invalid.length)return {ok:false,status:422,error:'請先修正有缺漏的活動',invalid};
 try{
  const result=await dbRpc(env,'friendly_market_stage',{p_tenant:'tuibile',p_actor:auth.staffId,p_month:body.thread_month,p_rows:rows});
  if(!Array.isArray(result)||result.length!==rows.length||!result.every(r=>r&&uuid.test(r.id)&&['staged','duplicate'].includes(r.outcome)))throw Error('unexpected receipt');
  return {ok:true,status:200,rows:result,requiresReview:true};
 }catch{return {ok:false,status:503,error:'暫時無法確認儲存結果，可安全重送同批資料'};}
}
