// Candidate only: explicitly preview and schedule one previously saved alliance draft.
// Use existing reviewed scheduling transaction; never call a social provider.
import {authorizeFriendlyStoreOwner} from './store-review-api.mjs';
import {loadSocialSource} from './social-source.mjs';
import {allianceSource,approvedPayload,makeApproval} from './social-review-gate.mjs';

const tenant='tuibile', platformKeys={facebook:'facebookPageId',instagram:'instagramId',threads:'threadsId'};
const platforms=Object.keys(platformKeys), validTarget=v=>typeof v==='string'&&/^[0-9]{1,40}$/.test(v);
const idPattern=/^FAS_([a-f0-9]{32})_([1-9][0-9]{0,9})$/;
const positive=v=>Number.isSafeInteger(v)&&v>0&&v<2147483647;
const error=(status,error)=>({ok:false,status,error});
const invalid=()=>error(400,'請確認貼文、發布平台、帳號、Hashtag 與排程時間');
const stale=()=>error(409,'素材、帳號或貼文已變更，請重新預覽');
const unavailable=()=>error(503,'無法確認排程結果，請重新讀取原貼文，不要直接重送');
const canonicalForSlug=slug=>{const url=new URL('https://2b-love.com/alliance/');url.searchParams.set('shop',slug);return url.href;};
const json=v=>typeof v==='string'?JSON.parse(v):v;
const one=rows=>Array.isArray(rows)&&rows.length===1?rows[0]:null;
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');

async function prepare({env,body,loadFreshAdminAuthorization,dbGet,dbRpc,resolvePhoto=()=>null,clock=()=>new Date()},confirm){
 const args={env,body,loadFreshAdminAuthorization,platformOnly:true};
 const auth=await authorizeFriendlyStoreOwner(args);if(!auth.ok)return auth;
 const allowed=['_tenantId','email','token','campaignId','postRevision','storeRevision','platforms','destinations','scheduledAt','hashtags',...(confirm?['previewFingerprint']:[])];
 if(Object.keys(body).some(k=>!allowed.includes(k))||typeof body.campaignId!=='string'||!idPattern.test(body.campaignId)||
  !positive(body.postRevision)||!positive(body.storeRevision)||!Array.isArray(body.platforms)||!body.platforms.length||
  new Set(body.platforms).size!==body.platforms.length||body.platforms.some(x=>!platforms.includes(x))||
  !body.destinations||typeof body.destinations!=='object'||Array.isArray(body.destinations)||
  Object.keys(body.destinations).some(k=>!body.platforms.some(p=>platformKeys[p]===k))||
  body.platforms.some(p=>!validTarget(body.destinations[platformKeys[p]]))||
  !Array.isArray(body.hashtags)||!body.hashtags.length||body.hashtags.length>30||new Set(body.hashtags).size!==body.hashtags.length||
  body.hashtags.some(x=>typeof x!=='string'||!/^#[\p{L}\p{N}_]{1,80}$/u.test(x))||
  typeof body.scheduledAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.scheduledAt)||
  !Number.isFinite(Date.parse(body.scheduledAt))||new Date(body.scheduledAt).toISOString()!==body.scheduledAt||
  Date.parse(body.scheduledAt)<=+clock()||
  (confirm&&(typeof body.previewFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(body.previewFingerprint))))return invalid();
 const cid=body.campaignId,pid=cid+'_1',match=cid.match(idPattern);
 const storeId=match[1].replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
 if(Number(match[2])!==body.storeRevision)return stale();
 const campaignFilter='tenant_id=eq.'+tenant+'&id=eq.'+cid+'&select=id,tenant_id,friendly_store_id,archived_at,source_snapshot&limit=2';
 const postFilter='tenant_id=eq.'+tenant+'&id=eq.'+pid+'&campaign_id=eq.'+cid+'&select=id,tenant_id,campaign_id,status,revision,facebook_text,instagram_text,threads_text,image_url,image_storage_path&limit=2';
 const load=async()=>{
  const c=one(await dbGet(env,'social_campaigns',campaignFilter)),p=one(await dbGet(env,'social_posts',postFilter));
  if(!c||!p||c.id!==cid||c.tenant_id!==tenant||c.friendly_store_id!==storeId||c.archived_at!=null||
   json(c.source_snapshot)?.store_revision!==body.storeRevision||
   p.id!==pid||p.tenant_id!==tenant||p.campaign_id!==cid||p.revision!==body.postRevision||p.status!=='draft')return null;
  const loaded=await loadSocialSource({env,tenantId:tenant,storeId,dbRpc,canonicalForSlug});
  if(!loaded||loaded.row.review_revision!==body.storeRevision)return null;
  const source=allianceSource(loaded.row,loaded.canonicalUrl,resolvePhoto,clock());
  // First release schedules only the saved, still-authorized text and cover.
  // Editing, replacing images and rescheduling require a distinct review workflow.
  if(!source?.cover_url||p.image_url!==source.cover_url||p.image_storage_path||
   [p.facebook_text,p.instagram_text,p.threads_text].some(text=>text!==source.body))return null;
  const conn=one(await dbGet(env,'social_meta_connections','tenant_id=eq.'+tenant+'&select=id,tenant_id,status,available_accounts,threads_status,selected_threads_id,selected_threads_username,encrypted_threads_token&limit=2'));
  if(!conn||conn.tenant_id!==tenant)return null;
  const accounts=json(conn.available_accounts)||[],destinations={},labels={};
  for(const platform of platforms.filter(p=>body.platforms.includes(p))){
   const key=platformKeys[platform],id=body.destinations[key];destinations[key]=id;
   if(platform==='threads'){
    if(conn.threads_status!=='connected'||String(conn.selected_threads_id)!==id||!conn.encrypted_threads_token)return null;
    labels[platform]=String(conn.selected_threads_username||id).slice(0,160);
   }else{
    if(conn.status!=='connected'||!Array.isArray(accounts))return null;
    const found=platform==='facebook'?accounts.filter(x=>x&&String(x.pageId)===id).map(page=>({page,label:page.pageName})):
     accounts.flatMap(page=>page&&Array.isArray(page.instagramAccounts)?page.instagramAccounts.filter(x=>x&&String(x.id)===id).map(x=>({page,label:x.username})):[]);
    if(found.length!==1||!found[0].page.encryptedPageToken)return null;
    labels[platform]=String(found[0].label||id).slice(0,160);
   }
  }
  const wanted=platforms.filter(p=>body.platforms.includes(p));
  if(wanted.includes('threads')&&source.body.length+body.hashtags.join(' ').length+2>500)return null;
  const item={id:pid,facebookText:source.body,instagramText:source.body,threadsText:source.body,
   hashtags:body.hashtags,fixedHashtags:[],topicHashtags:body.hashtags,facebookPartnerIds:[],instagramPartnerIds:[],
   mentionStatus:{},scheduledAt:body.scheduledAt,platforms:wanted,destinations,imageUrl:source.cover_url,imageStoragePath:''};
  const post={id:pid,tenant_id:tenant,campaign_id:cid,facebook_text:item.facebookText,instagram_text:item.instagramText,threads_text:item.threadsText,
   hashtags:item.hashtags,facebook_partner_ids:[],instagram_partner_ids:[],scheduled_at:item.scheduledAt,platforms:wanted,destinations,image_url:item.imageUrl,image_storage_path:''};
  const payload=approvedPayload(post);if(!payload)return null;
  const previewFingerprint=await hash({source,payload,postRevision:body.postRevision,labels});
  return {source,item,post,payload,previewFingerprint,labels};
 };
 try{
  const first=await load();if(!first)return stale();
  const current=await load();if(!current||first.previewFingerprint!==current.previewFingerprint)return stale();
  const fresh=await authorizeFriendlyStoreOwner(args);if(!fresh.ok)return fresh;
  if(auth.staffId!==fresh.staffId)return error(403,'管理身分已變更');
  if(Date.parse(body.scheduledAt)<=+clock())return invalid();
  if(!confirm)return {ok:true,status:200,campaignId:cid,postId:pid,postRevision:body.postRevision,storeRevision:body.storeRevision,
   previewFingerprint:current.previewFingerprint,review:{body:current.source.body,coverUrl:current.source.cover_url,platforms:current.item.platforms,
    destinations:current.item.destinations,labels:current.labels,hashtags:current.item.hashtags,scheduledAt:current.item.scheduledAt}};
  if(body.previewFingerprint!==current.previewFingerprint)return stale();
  const approval=await makeApproval(current.source,current.post,fresh.staffId);if(!approval)return stale();
  const result=await dbRpc(env,'friendly_schedule_reviewed_post',{p_campaign:cid,p_item:current.item,p_expected_revision:body.postRevision,
   p_store_revision:body.storeRevision,p_reviewed:current.payload,p_approval:approval,p_actor_email:body.email.trim().toLowerCase()});
  if(result?.ok!==true||result.revision!==body.postRevision+1)return unavailable();
  return {ok:true,status:200,campaignId:cid,postId:pid,revision:result.revision,postStatus:'scheduled'};
 }catch{return unavailable();}
}
export const previewFriendlySocialSchedule=args=>prepare(args,false);
export const scheduleFriendlySocialDraft=args=>prepare(args,true);

// Read current draft revision and selectable accounts. No provider calls,
// credentials or default destination selection. Final preview rechecks all.
export async function readFriendlySocialScheduleOptions({env,body,loadFreshAdminAuthorization,dbGet,dbRpc,resolvePhoto=()=>null}){
 const args={env,body,loadFreshAdminAuthorization,platformOnly:true};
 const auth=await authorizeFriendlyStoreOwner(args);if(!auth.ok)return auth;
 if(Object.keys(body).some(k=>!['_tenantId','email','token','campaignId','storeRevision'].includes(k))||
  typeof body.campaignId!=='string'||!idPattern.test(body.campaignId)||!positive(body.storeRevision))return invalid();
 const cid=body.campaignId,pid=cid+'_1',match=cid.match(idPattern);
 const storeId=match[1].replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
 if(Number(match[2])!==body.storeRevision)return stale();
 try{
  const c=one(await dbGet(env,'social_campaigns','tenant_id=eq.'+tenant+'&id=eq.'+cid+'&select=id,tenant_id,friendly_store_id,archived_at,source_snapshot&limit=2'));
  const p=one(await dbGet(env,'social_posts','tenant_id=eq.'+tenant+'&id=eq.'+pid+'&campaign_id=eq.'+cid+'&select=id,tenant_id,campaign_id,status,revision,facebook_text,instagram_text,threads_text,image_url,image_storage_path&limit=2'));
  if(!c||!p||c.id!==cid||c.tenant_id!==tenant||c.friendly_store_id!==storeId||c.archived_at!=null||
   json(c.source_snapshot)?.store_revision!==body.storeRevision||p.id!==pid||p.tenant_id!==tenant||p.campaign_id!==cid||!positive(p.revision)||p.status!=='draft')return stale();
  const loaded=await loadSocialSource({env,tenantId:tenant,storeId,dbRpc,canonicalForSlug});
  const source=loaded&&allianceSource(loaded.row,loaded.canonicalUrl,resolvePhoto);
  if(!source?.cover_url||source.review_revision!==body.storeRevision||p.image_url!==source.cover_url||p.image_storage_path||
   [p.facebook_text,p.instagram_text,p.threads_text].some(v=>v!==source.body))return stale();
  const conn=one(await dbGet(env,'social_meta_connections','tenant_id=eq.'+tenant+'&select=id,tenant_id,status,available_accounts,threads_status,selected_threads_id,selected_threads_username,encrypted_threads_token&limit=2'));
  const candidates={facebook:[],instagram:[],threads:[]};
  const add=(platform,id,label)=>{if(validTarget(id))candidates[platform].push({id,label:String(label||id).slice(0,160)});};
  if(conn?.tenant_id===tenant){
   const accounts=json(conn.available_accounts)||[];
   if(conn.status==='connected'&&Array.isArray(accounts))for(const page of accounts){
    if(!page?.encryptedPageToken)continue;
    add('facebook',String(page.pageId??''),page.pageName);
    if(Array.isArray(page.instagramAccounts))for(const ig of page.instagramAccounts)if(ig)add('instagram',String(ig.id??''),ig.username);
   }
   if(conn.threads_status==='connected'&&conn.encrypted_threads_token)add('threads',String(conn.selected_threads_id??''),conn.selected_threads_username);
  }
  for(const platform of platforms)candidates[platform]=candidates[platform].filter(a=>candidates[platform].filter(b=>a.id===b.id).length===1).slice(0,100);
  const fresh=await authorizeFriendlyStoreOwner(args);if(!fresh.ok)return fresh;
  if(auth.staffId!==fresh.staffId)return error(403,'管理身分已變更');
  return {ok:true,status:200,campaignId:cid,postId:pid,storeRevision:body.storeRevision,postRevision:p.revision,accounts:candidates};
 }catch{return error(503,'暫時無法讀取排程帳號');}
}
