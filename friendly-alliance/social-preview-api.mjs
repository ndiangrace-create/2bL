// Preview and explicit draft persistence. No AI, scheduling or external publication.
import {authorizeFriendlyStoreOwner} from './store-review-api.mjs';
import {loadSocialSource} from './social-source.mjs';
import {allianceSource} from './social-review-gate.mjs';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const canonicalForSlug=slug=>{const u=new URL('https://2b-love.com/alliance/');u.searchParams.set('shop',slug);return u.href;};
const fingerprint=async source=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(source)))),b=>b.toString(16).padStart(2,'0')).join('');
const unavailable={ok:false,status:409,error:'店家尚未公開、合作資料不足或資料已變更，請重新確認'};
export async function previewFriendlySocialDraft({env,body,loadFreshAdminAuthorization,dbRpc,resolvePhoto=()=>null}){
 const args={env,body,loadFreshAdminAuthorization,includePlatformCapability:true};
 const auth=await authorizeFriendlyStoreOwner(args);
 if(!auth.ok)return auth;
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||!Number.isSafeInteger(body.revision)||body.revision<1)return {ok:false,status:400,error:'請重新確認店家資料'};
 const load=async()=>{
  const result=await loadSocialSource({env,tenantId:'tuibile',storeId:body.storeId.toLowerCase(),dbRpc,canonicalForSlug});
  if(!result||result.row.review_revision!==body.revision)return null;
  return allianceSource(result.row,result.canonicalUrl,resolvePhoto);
 };
 try{
  const first=await load();if(!first)return unavailable;
  const latest=await load();if(!latest||JSON.stringify(first)!==JSON.stringify(latest))return unavailable;
  const fresh=await authorizeFriendlyStoreOwner(args);if(!fresh.ok)return fresh;
  if(fresh.staffId!==auth.staffId)return {ok:false,status:403,error:'管理身分已變更'};
  return {ok:true,status:200,storeId:first.store_id,revision:first.review_revision,requiresReview:true,canSaveDraft:fresh.canSaveDraft===true,previewFingerprint:await fingerprint(first),
   draft:{title:'全台友善店家｜'+first.name,body:first.body,canonicalUrl:first.canonical_url,coverUrl:first.cover_url,
    coverReady:!!first.cover_url}};
 }catch{return {ok:false,status:503,error:'暫時無法建立社群預覽'};}
}

const invalid={ok:false,status:400,error:'請重新預覽並確認店家素材'};
const denied={ok:false,status:403,error:'沒有社群管理權限'};
const failure={ok:false,status:503,error:'無法確認草稿已儲存，請重新預覽後重試'};
export async function saveFriendlySocialDraft({env,body,loadFreshAdminAuthorization,dbRpc,resolvePhoto=()=>null}){
 // Social writes retain the existing platform-super-admin boundary. Never
 // accept client-authored text, image URL, actor, platform or schedule.
 const args={env,body,loadFreshAdminAuthorization,platformOnly:true};
 const auth=await authorizeFriendlyStoreOwner(args);
 if(!auth.ok)return auth;
 if(Object.keys(body).some(k=>!['_tenantId','email','token','storeId','revision','previewFingerprint'].includes(k))||
    typeof body.storeId!=='string'||!uuid.test(body.storeId)||!Number.isSafeInteger(body.revision)||body.revision<1||body.revision>=2147483647||
    typeof body.previewFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(body.previewFingerprint))return invalid;
 try{
  const id=body.storeId.toLowerCase(),loaded=await loadSocialSource({env,tenantId:'tuibile',storeId:id,dbRpc,canonicalForSlug});
  if(!loaded||loaded.row.review_revision!==body.revision)return unavailable;
  const source=allianceSource(loaded.row,loaded.canonicalUrl,resolvePhoto);
  if(!source||await fingerprint(source)!==body.previewFingerprint)return unavailable;
  const fresh=await authorizeFriendlyStoreOwner(args);if(!fresh.ok)return fresh;
  if(fresh.staffId!==auth.staffId)return denied;
  // The RPC rechecks the exact source under the store lock before inserting.
  // Retrying after a lost response uses the same deterministic IDs and must
  // not overwrite any existing edited/scheduled draft.
  const r=await dbRpc(env,'friendly_create_social_draft',{
   p_store:id,p_revision:body.revision,p_public:loaded.row,p_title:'全台友善店家｜'+source.name,
   p_body:source.body,p_cover:source.cover_url,p_actor:fresh.staffId,p_actor_email:body.email.trim().toLowerCase()
  });
  if(r?.outcome==='stale'||r?.outcome==='conflict')return unavailable;
  const campaignId='FAS_'+id.replace(/-/g,'')+'_'+body.revision,postId=campaignId+'_1';
  if(!['created','existing'].includes(r?.outcome)||r.campaignId!==campaignId||r.postId!==postId||
     !['draft','scheduled','publishing','published','failed','cancelled'].includes(r.postStatus)||(r.outcome==='created'&&r.postStatus!=='draft'))return failure;
  return {ok:true,status:200,outcome:r.outcome,campaignId,postId,postStatus:r.postStatus,requiresReview:true};
 }catch{return failure;}
}
