// Trusted server-only binding loader for the existing publishBoundary.
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
export function createSocialBindingLoader({env,dbRpc,canonicalForSlug}) {
 return async (tenant,campaign,post)=>{
  if(tenant!=='tuibile'||!valid(campaign)||!valid(post))return null;
  try{
   const result=await dbRpc(env,'friendly_social_binding',{p_tenant:tenant,p_campaign:campaign,p_post:post});
   if(result?.kind==='legacy')return {kind:'legacy'};
   if(result?.kind!=='alliance')return null;
   const {row,approval}=result;
   if(!row||!approval||row.tenant_id!==tenant||row.status!=='active'||row.public_consent!==true||
      approval.tenant_id!==tenant||approval.store_id!==row.id||approval.campaign_id!==campaign||approval.post_id!==post||
      typeof row.slug!=='string'||!row.slug)return {kind:'alliance',row:null,approval:null};
   const url=new URL(canonicalForSlug(row.slug));
   if(url.origin!=='https://2b-love.com'||url.username||url.password||url.hash||url.pathname==='/')return null;
   return {kind:'alliance',row,approval,canonicalUrl:url.href};
  }catch{return null;}
 };
}
