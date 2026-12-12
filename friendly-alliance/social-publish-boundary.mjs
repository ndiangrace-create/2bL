// Candidate boundary for the existing Worker socialPublishPlatform, not a scheduler.
// All callbacks are server-only. Never accept a binding or approval from the client.
import {allianceSource,verifyApproval} from './social-review-gate.mjs';
const platforms = new Set(['facebook','instagram','threads']);
const denied = error => ({ok:false,error});
export async function publishBoundary({post,platform,connection,attempt,loadBinding,resolvePhoto,reserve,publish,now=new Date(),clock=()=>now}) {
  if(post?.tenant_id!=='tuibile'||!platforms.has(platform)||!Array.isArray(post.platforms)||!post.platforms.includes(platform)||typeof post.id!=='string'||!post.id||typeof post.campaign_id!=='string'||!post.campaign_id||attempt?.tenant_id!==post.tenant_id||attempt.post_id!==post.id||attempt.platform!==platform||attempt.status!=='processing'||typeof attempt.id!=='string'||!attempt.id||!Number.isInteger(attempt.attempt_count)||attempt.attempt_count<1) return denied('無效的發布作業');
  // The real Worker uses selected account values, not merely post.destinations.
  const target={facebook:connection?.selected_page_id,instagram:connection?.selected_instagram_id,threads:connection?.selected_threads_id}[platform];
  const requested={facebook:post.destinations?.facebookPageId,instagram:post.destinations?.instagramId,threads:post.destinations?.threadsId}[platform];
  if(!target||String(target)!==String(requested))return denied('實際發布帳號與審核目的帳號不一致');
  const checkBinding=async()=>{
    const binding=await loadBinding(post.tenant_id,post.campaign_id,post.id);
    // Explicit legacy classification required. Missing/failed lookup cannot bypass alliance approval.
    if(binding?.kind!=='legacy'&&binding?.kind!=='alliance')return denied('無法確認貼文來源');
    if(binding.kind==='alliance') {
      const {row,approval,canonicalUrl}=binding;
      const source=allianceSource(row,canonicalUrl,resolvePhoto,clock());
      if(!await verifyApproval(approval,source,post,platform))return denied('合作資料或審核內容已變更，請重新審核');
      // Existing Worker sends mentions from mention_status, not partner IDs. First release
      // excludes alliance mentions; add reviewed concrete mention targets before enabling.
      const mentions=typeof post.mention_status==='string'?JSON.parse(post.mention_status):post.mention_status;
      if((mentions!=null&&(typeof mentions!=='object'||Array.isArray(mentions)))||(post.facebook_partner_ids||[]).length||(post.instagram_partner_ids||[]).length||['facebook','instagram'].some(p=>mentions?.[p]?.items!=null&&(!Array.isArray(mentions[p].items)||mentions[p].items.length)))return denied('聯盟貼文尚未支援審核合作帳號標註');
      // Existing Facebook/Instagram/Threads adapters all send images. Only authorized current cover.
      if(!source.cover_url||post.image_url!==source.cover_url)return denied('分享封面未取得授權或已變更');
    }
    return {ok:true,kind:binding.kind};
  };
  try {
    const first=await checkBinding();
    if(!first.ok)return first;
    // All channels, including existing non-alliance campaigns, use the SAME atomic daily budget.
    // reserve must return true ONLY for a new durable reservation (never for a replay).
    if(await reserve({tenant_id:post.tenant_id,platform,attempt_id:attempt.id,attempt_count:attempt.attempt_count,post_id:post.id})!==true)return denied('今日平台發布額度已滿或作業已保留');
    // The quota RPC can wait on a concurrent transaction. Re-read authorization
    // after it returns; do not send if consent or classification changed while waiting.
    const latest=await checkBinding();
    if(!latest.ok)return latest;
    if(latest.kind!==first.kind)return denied('貼文來源已變更，請重新審核');
  } catch {return denied('發布安全驗證失敗，未送往社群平台');}
  // A reservation is not released automatically after a remote error or unknown result.
  // Caller retains existing social_publish_attempts remote result / failure tracking.
  return await publish();
}
