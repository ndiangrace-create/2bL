import {publicStore,kinds} from './public-map.mjs';

// Server-only candidate adapter. No writes, network calls, AI costs or publication.
// canonicalUrl must come from the verified store route, never the applicant.
const tenant='tuibile';
const clean=(value,max=300)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
function canonical(value){
  try{const u=new URL(value);return u.origin==='https://2b-love.com'&&!u.username&&!u.password&&u.pathname!=='/'&&!u.hash?u.href:null;}catch{return null;}
}
export function makeSocialDraft(row,canonicalUrl,now=new Date()){
  const today=now.toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
  if(!row||row.tenant_id!==tenant||!row.id)return null;
  const s=publicStore(row,today),url=canonical(canonicalUrl);
  if(!s||!url||!clean(s.name,120)||!s.offers.length)return null;
  const name=clean(s.name,120),city=clean(s.city,40),types=[...new Set(s.offers.map(o=>kinds[o.kind]))].sort().join('、');
  const title='全台友善店家｜'+name;
  // Avoid publishing time-limited offers and unreviewed free-text descriptions to social feeds.
  const body=[title,city?'所在地：'+city:'','合作方式：'+types,'合作條件及申請方式請見店家介紹。',url].filter(Boolean).join('\n');
  const image=s.photos[0]||null;
  const campaign={sourceType:'manual',requestedMode:'1',title,location:city,description:body,organizer:'兔彼樂共創活動有限公司'};
  return {tenant_id:tenant,store_id:s.id,event_key:'first_activation',state:'draft',requires_review:true,body,canonical_url:url,cover_url:image,og:{title,description:[city,types].filter(Boolean).join('｜'),url,image},campaign,group_share_url:'https://www.facebook.com/sharer/sharer.php?u='+encodeURIComponent(url)};
}
// Rebuild from current authorized data before handing off to the existing scheduler.
// This check does not replace transactional idempotency or global daily quota enforcement.
export function draftStillCurrent(previous,row,canonicalUrl,now=new Date()){
  if(!previous||previous.state!=='draft')return false;
  const current=makeSocialDraft(row,canonicalUrl,now);
  return current!==null&&JSON.stringify(previous)===JSON.stringify(current);
}
