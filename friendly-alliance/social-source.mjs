// Server-only loader. The public map RPC remains the single public projection.
// canonicalForSlug is the trusted, deployed route builder; never accept a user URL.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function loadSocialSource({env,tenantId,storeId,dbRpc,canonicalForSlug}) {
  if(tenantId!=='tuibile'||typeof storeId!=='string'||!uuid.test(storeId)||typeof canonicalForSlug!=='function')return null;
  try {
    const row=await dbRpc(env,'friendly_social_source',{p_store:storeId});
    if(!row||row.id!==storeId||row.tenant_id!==tenantId||row.status!=='active'||row.public_consent!==true||!Number.isSafeInteger(row.review_revision)||row.review_revision<1||typeof row.slug!=='string'||!row.slug||!Array.isArray(row.offers)||!Array.isArray(row.photos))return null;
    // The RPC masks every unverified application URL. Never use a raw offers table here.
    const canonical=new URL(canonicalForSlug(row.slug));
    if(canonical.origin!=='https://2b-love.com'||canonical.username||canonical.password||canonical.hash||canonical.pathname==='/')return null;
    return {row,canonicalUrl:canonical.href};
  } catch {return null;}
}
