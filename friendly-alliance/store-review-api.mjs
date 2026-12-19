// Worker adapter only. Do not mount on a public GET route. Pass only the
// existing Worker authorization function and verified origin at integration.
const tenant = 'tuibile';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const actions = new Set(['status','verify_consignment_url','public_consent','correct_consignment_url','correct_profile','correct_offer','correct_contact','remove_offer','photo_consent']);
const statuses = new Set(['pending','discussing','active','paused']);

export async function authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization,platformOnly=false,includePlatformCapability=false}) {
  if(body?._tenantId!==tenant || typeof body.email!=='string' || !body.email ||
    typeof body.token!=='string' || !body.token) return {ok:false,status:403,error:'沒有店家管理權限'};
  let auth;
  try {auth=await loadFreshAdminAuthorization(env,body.email,body.token,tenant);}
  catch {return {ok:false,status:503,error:'暫時無法核對管理權限'};}
  const tenantOwner=auth?.role==='organizer_owner'&&auth.scopeType==='all';
  // Existing platform owners already administer this tenant in 2BL. Reuse the
  // freshly verified platform permission; this endpoint is still fixed to tuibile.
  const platformOwner=auth?.role==='platform_super_admin'&&auth.scopeType==='platform'&&auth.capabilities?.canPlatform===true;
  if(auth?.tenantId!==tenant || !(platformOwner||(!platformOnly&&tenantOwner)) ||
    auth.allowedSessionIds!==null || typeof auth.staffId!=='string' || !uuid.test(auth.staffId))
    return {ok:false,status:403,error:'沒有店家管理權限'};
  return {ok:true,staffId:auth.staffId,...(includePlatformCapability?{canSaveDraft:platformOwner}:{})};
}

export async function reviewFriendlyStore({env,body,loadFreshAdminAuthorization,dbRpc}) {
  const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!auth.ok) return auth;
  if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||!Number.isSafeInteger(body.revision)||
    body.revision<0||body.revision>=2147483647||!actions.has(body.reviewAction)||
    !body.change||typeof body.change!=='object'||Array.isArray(body.change))
    return {ok:false,status:400,error:'請重新確認審核資料'};
  const correctionRpc=body.reviewAction==='correct_consignment_url'?'friendly_correct_store_consignment':body.reviewAction==='correct_profile'?'friendly_correct_store_profile':body.reviewAction==='correct_offer'?'friendly_correct_store_offer':body.reviewAction==='correct_contact'?'friendly_correct_store_contact':body.reviewAction==='remove_offer'?'friendly_remove_store_offer':body.reviewAction==='photo_consent'?'friendly_review_photo_consent':null;
  try {
    const r=await dbRpc(env,correctionRpc||'friendly_review_store',{
      p_tenant:tenant,p_actor:auth.staffId,p_store:body.storeId,
      p_expected_revision:body.revision,...(correctionRpc?{}:{p_action:body.reviewAction}),p_change:body.change
    });
    if(r?.outcome==='saved'&&statuses.has(r.status)&&r.revision===body.revision+1)
      return {ok:true,status:200,storeStatus:r.status,revision:r.revision};
    switch(r?.outcome){
      case 'duplicate': return {ok:false,status:422,error:'相同店名及地址已存在，請先核對其他店家，不會覆寫'};
      case 'not_found': return {ok:false,status:404,error:'查無此店家'};
      case 'stale': case 'link_changed': return {ok:false,status:409,error:'資料已更新，請重新讀取後再處理'};
      case 'invalid_transition': return {ok:false,status:409,error:'目前狀態不能這樣調整'};
      case 'last_offer': return {ok:false,status:422,error:'至少保留一種合作方式；請先新增替代方式或保持店家暫停'};
      case 'missing_public_requirements': return {ok:false,status:422,error:'請先確認公開同意與店家定位'};
      default: return {ok:false,status:503,error:'暫時無法儲存店家審核'};
    }
  } catch(e) {
    // The pinned main dbRpc wraps the PostgREST JSON in Error.message.
    // Decode only the exact expected review RPC prefix and SQLSTATE; never
    // expose raw database messages or classify transport failures as bad input.
    let code=e?.code;
    if(code===undefined && typeof e?.message==='string'){
      const rpc=correctionRpc||'friendly_review_store';
      const prefix='DB RPC '+rpc+': ';
      if(e.message.startsWith(prefix)){
        try{code=JSON.parse(e.message.slice(prefix.length))?.code;}catch{}
      }
    }
    if(code==='22023') return {ok:false,status:400,error:'請重新確認審核資料'};
    return {ok:false,status:503,error:'暫時無法儲存店家審核'};
  }
}
