// Candidate adapter for the EXISTING social scheduler, not an independent scheduler.
// Inputs are server-loaded rows. Never accept approval records or photo resolution from clients.
import {makeSocialDraft} from './social-draft.mjs';
import {publicStore,httpsUrl} from './public-map.mjs';
const tenant='tuibile';
const platforms=['facebook','instagram','threads'];
const str=v=>typeof v==='string'?v:'';
const strings=v=>Array.isArray(v)&&v.every(x=>typeof x==='string')?v:null;
const date=v=>{if(typeof v!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(v))return null;const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString():null;};
const sorted=a=>[...a].sort((x,y)=>x<y?-1:x>y?1:0);
async function hash(value){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');}

// Resolve photos from authorized object paths only; never trust applicant-provided public_url.
// resolvePhoto must be a trusted server Storage resolver for this tenant/store.
export function allianceSource(row,canonicalUrl,resolvePhoto,now=new Date()){
  if(!row||row.tenant_id!==tenant||!row.id||!Number.isSafeInteger(row.review_revision)||row.review_revision<1||typeof resolvePhoto!=='function')return null;
  const photos=(Array.isArray(row.photos)?row.photos:[]).filter(p=>p.public_consent===true&&typeof p.object_path==='string'&&p.object_path).map(p=>({public_consent:true,sort_order:Number.isFinite(p.sort_order)?p.sort_order:0,public_url:httpsUrl(resolvePhoto(p.object_path,row.id,tenant))})).filter(p=>p.public_url).sort((a,b)=>a.sort_order-b.sort_order||(a.public_url<b.public_url?-1:a.public_url>b.public_url?1:0));
  const vetted={...row,photos};
  const draft=makeSocialDraft(vetted,canonicalUrl,now);
  if(!draft)return null;
  const s=publicStore(vetted,now.toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'}));
  // Explicit stable public facts; unrelated DB columns and order of offers do not affect approval.
  const offers=s.offers.map(o=>[o.kind,o.application_url||'',str(o.public_terms),str(o.benefit)]).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);
  return {version:2,tenant_id:tenant,store_id:s.id,review_revision:row.review_revision,event_key:draft.event_key,canonical_url:draft.canonical_url,body:draft.body,cover_url:draft.cover_url,name:s.name,city:s.city,address:s.address,offers,photos:s.photos};
}

// Normalize the exact stored social_posts payload read by cronSocialPublish.
// Must run AFTER existing scheduler normalization. Unapproved platform/destination changes fail closed.
export function approvedPayload(post){
  if(!post||post.tenant_id!==tenant||!str(post.id)||!str(post.campaign_id))return null;
  const wanted=strings(post.platforms),hashtags=strings(post.hashtags),fbPartners=strings(post.facebook_partner_ids),igPartners=strings(post.instagram_partner_ids),scheduled=date(post.scheduled_at);
  const dest=post.destinations;
  if(!wanted?.length||new Set(wanted).size!==wanted.length||wanted.some(p=>!platforms.includes(p))||!hashtags||!fbPartners||!igPartners||!scheduled||!dest||typeof dest!=='object'||Array.isArray(dest))return null;
  const targets={facebook:str(dest.facebookPageId),instagram:str(dest.instagramId),threads:str(dest.threadsId)};
  const texts={facebook:str(post.facebook_text),instagram:str(post.instagram_text),threads:str(post.threads_text)};
  if(wanted.some(p=>!targets[p]||!texts[p].trim()))return null;
  const image=str(post.image_url),imagePath=str(post.image_storage_path);
  if((image&&!httpsUrl(image))||((wanted.includes('facebook')||wanted.includes('instagram'))&&!image))return null;
  return {version:1,tenant_id:tenant,post_id:post.id,campaign_id:post.campaign_id,scheduled_at:scheduled,platforms:sorted(wanted),targets,texts,hashtags,facebook_partner_ids:fbPartners,instagram_partner_ids:igPartners,image_url:image,image_storage_path:imagePath};
}

// Call only after platform-owner authorization and explicit review of the exact normalized post.
// Persist this record atomically with the existing schedule transaction, keyed by post_id.
export async function makeApproval(source,post,actorId){
  const payload=approvedPayload(post);
  if(!source||source.version!==2||!Number.isSafeInteger(source.review_revision)||source.review_revision<1||source.tenant_id!==tenant||!payload||!str(actorId).trim())return null;
  return {version:2,tenant_id:tenant,store_id:source.store_id,event_key:source.event_key,post_id:payload.post_id,campaign_id:payload.campaign_id,reviewer_id:actorId,source_hash:await hash(source),payload_hash:await hash(payload)};
}

// Call again for every platform attempt immediately before reserving/publishing.
// Missing approval, changed store, withdrawn photo, or edited content => no publish.
// This is a verification gate; the existing DB must separately reserve the global daily quota atomically.
export async function verifyApproval(approval,source,post,platform){
  if(!approval||approval.version!==2||approval.tenant_id!==tenant||!str(approval.reviewer_id).trim()||!source||source.version!==2||!Number.isSafeInteger(source.review_revision)||source.review_revision<1||source.tenant_id!==tenant||!platforms.includes(platform))return false;
  const payload=approvedPayload(post);
  if(!payload||!payload.platforms.includes(platform)||approval.store_id!==source.store_id||approval.event_key!==source.event_key||approval.post_id!==payload.post_id||approval.campaign_id!==payload.campaign_id)return false;
  return approval.source_hash===await hash(source)&&approval.payload_hash===await hash(payload);
}
