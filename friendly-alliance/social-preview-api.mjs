// Read-only draft preview. No AI, storage writes, scheduler or external publication.
import {authorizeFriendlyStoreOwner} from './store-review-api.mjs';
import {loadSocialSource} from './social-source.mjs';
import {allianceSource} from './social-review-gate.mjs';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const canonicalForSlug=slug=>{const u=new URL('https://2b-love.com/alliance/');u.searchParams.set('shop',slug);return u.href;};
const unavailable={ok:false,status:409,error:'店家尚未公開、合作資料不足或資料已變更，請重新確認'};
export async function previewFriendlySocialDraft({env,body,loadFreshAdminAuthorization,dbRpc,resolvePhoto=()=>null}){
 const args={env,body,loadFreshAdminAuthorization};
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
  return {ok:true,status:200,storeId:first.store_id,revision:first.review_revision,requiresReview:true,
   draft:{title:'全台友善店家｜'+first.name,body:first.body,canonicalUrl:first.canonical_url,coverUrl:first.cover_url,
    coverReady:!!first.cover_url}};
 }catch{return {ok:false,status:503,error:'暫時無法建立社群預覽'};}
}
