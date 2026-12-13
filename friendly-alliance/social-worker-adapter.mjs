// Candidate adapter for the existing Worker cron; no new scheduler or public route.
// Dependencies must be the trusted server functions, never request-controlled.
import {approvedPayload} from './social-review-gate.mjs';
const tenant='tuibile';
const allowed=new Set(['facebook','instagram','threads']);
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const denied=error=>({ok:false,error});
const parse=v=>typeof v==='string'?JSON.parse(v):v;
export async function runWorkerPublish({env,post,connection,platform,token,dbGet,dbRpc,dbUpdateReturning,beginAttempt,boundary,loadBinding,resolvePhoto,adapters,clock=()=>new Date()}) {
  if(post?.tenant_id!==tenant||!validId(post.id)||!validId(post.campaign_id)||!allowed.has(platform)||!token||!Object.hasOwn(adapters,platform))return denied('無效的發布作業');
  const postFilter=`tenant_id=eq.${tenant}&id=eq.${post.id}&campaign_id=eq.${post.campaign_id}&status=eq.publishing&select=*`;
  let attempt, started=false, remoteId=null;
  const updateAttempt=async(status,message,extra={})=>{
    const t=clock().toISOString();
    const rows=await dbUpdateReturning(env,'social_publish_attempts',`tenant_id=eq.${tenant}&id=eq.${attempt.id}&post_id=eq.${post.id}&platform=eq.${platform}&status=eq.processing&attempt_count=eq.${attempt.attempt_count}`,{status,error_message:message,completed_at:t,updated_at:t,...extra});
    return Array.isArray(rows)&&rows.length===1;
  };
  try {
    const rows=await dbGet(env,'social_posts',postFilter);
    if(!Array.isArray(rows)||rows.length!==1)return denied('貼文已撤回或狀態已變更');
    const raw=rows[0];
    const fresh={...raw};
    if(fresh.id!==post.id||fresh.campaign_id!==post.campaign_id||fresh.tenant_id!==tenant||fresh.status!=='publishing')return denied('貼文已撤回或狀態已變更');
    for(const k of ['platforms','destinations','hashtags','facebook_partner_ids','instagram_partner_ids','mention_status'])fresh[k]=parse(fresh[k]);
    if(!Array.isArray(fresh.platforms)||!fresh.platforms.includes(platform))return denied('貼文發布平台已變更');
    attempt=await beginAttempt(env,fresh,platform);
    if(!attempt){
      const prior=await dbGet(env,'social_publish_attempts',`tenant_id=eq.${tenant}&post_id=eq.${post.id}&platform=eq.${platform}&select=status,remote_id`);
      return prior?.length===1&&prior[0].status==='published'&&prior[0].remote_id?{ok:true,remoteId:prior[0].remote_id,skipped:true}:denied('已有發布作業或需人工確認');
    }
    if(!validId(attempt.id)||attempt.tenant_id!==tenant||attempt.post_id!==post.id||attempt.platform!==platform||attempt.status!=='processing'||!Number.isSafeInteger(attempt.attempt_count)||attempt.attempt_count<1)return denied('無法確認發布作業');
    const result=await boundary({post:fresh,platform,connection,attempt,loadBinding,resolvePhoto,now:clock(),clock,reserve:async r=>await dbRpc(env,'authorize_social_publish',{p_tenant:r.tenant_id,p_campaign:fresh.campaign_id,p_post:r.post_id,p_platform:r.platform,p_attempt:r.attempt_id,p_count:r.attempt_count,p_payload:approvedPayload(fresh),p_target:String(({facebook:connection?.selected_page_id,instagram:connection?.selected_instagram_id,threads:connection?.selected_threads_id})[platform]||'')})===true,publish:async()=>{
      if(started)throw new Error('duplicate invocation');
      // Re-read the entire claimed post after quota and source validation. Even
      // a change to unmodeled fields must not reach the old remote payload.
      const current=await dbGet(env,'social_posts',postFilter);
      const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
      if(!Array.isArray(current)||current.length!==1||stable(current[0])!==stable(raw))throw new Error('claimed post changed before send');
      started=true;
      const r=await adapters[platform](env,fresh,connection,token);
      if(typeof r?.remoteId!=='string'||!r.remoteId)throw new Error('missing remote id');
      remoteId=r.remoteId;
      return {ok:true,remoteId,mentionResult:r.mentionResult};
    }});
    if(!started){
      const msg=typeof result?.error==='string'?result.error:'發布安全驗證未通過';
      await updateAttempt('failed',msg.slice(0,1000));
      return denied(msg);
    }
    if(!remoteId||result?.ok!==true)throw new Error('remote outcome uncertain');
    if(!await updateAttempt('published',null,{remote_id:remoteId}))throw new Error('confirmation not saved');
    return result;
  }catch{
    // Never expose provider error strings (may contain access tokens). Once external
    // API is invoked, conservatively mark unknown and do not release quota or retry.
    if(validId(attempt?.id)&&attempt.tenant_id===tenant&&attempt.post_id===post.id&&attempt.platform===platform&&attempt.status==='processing'&&Number.isSafeInteger(attempt.attempt_count)&&attempt.attempt_count>0){
      try{await updateAttempt(started?'unknown':'failed',started?'遠端發布結果待人工確認，禁止自動重試':'發布前驗證或資料庫作業失敗',remoteId?{remote_id:remoteId}:{});}catch{/* processing remains blocked for reconciliation */}
    }
    return denied(started?'社群發布結果待人工確認，請勿重試':'發布前驗證失敗，未送往社群平台');
  }
}
