async function hSafeDuplicateMemberCleanup(env,b,confirming){
  const tenant=b._tenantId;
  if(tenant!=='tuibile'||!(await verifyPlatformSuperAdmin(env,b.email,b.token,tenant)))return jsonErr('僅平台總管理員可進行重複會員清理',403);
  const target=normEmail(b.targetEmail||''),keep=normEmail(b.keepEmail||'');
  const valid=x=>x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
  const typed=normEmail(b.confirmation||'');
  if(!valid(target)||!valid(keep)||target===keep|| (confirming&&(typed!==target||typeof b.expected!=='string'||b.expected.length>70||!b.expected)))return jsonErr('請選不同的帳號，並確認要刪除的 Email');
  try{
    const r=await dbRpc(env,'admin_safe_member_cleanup_v1',{p_tenant:tenant,p_target:target,p_keep:keep,p_expected:confirming?b.expected:null,p_confirm:confirming?typed:null,p_actor:normEmail(b.email),p_audit:genId('AUD')});
    if(!confirming&&r?.code==='preview'&&r.target===target&&r.keep===keep)return jsonOk({...r,ok:true});
    if(confirming&&r?.code==='ok'&&r.removed===target&&r.keep===keep)return jsonOk({success:true,removed:target});
    return jsonErr(({blocked:'重新檢查發現已有受保護紀錄，沒有刪除。',invalid:'帳號資料不符，沒有刪除。',stale:'資料已變更，請重新檢查。',busy:'有資料正在更新，沒有刪除，請稍後重新檢查。'})[r?.code]||'未確認結果，請重整會員列表後重新檢查。');
  }catch(_){return jsonErr('安全檢查未完成，請重新載入會員資料確認。');}
}
