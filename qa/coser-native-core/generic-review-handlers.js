
function nativeCoserRegParts(id){
 const m=typeof id==='string'?/^REG-COSER-([a-f0-9]{32})-(solo|duo|talent|debut|photographer)$/i.exec(id):null;
 if(!m)return null;
 const x=m[1].toLowerCase();return {receipt:[x.slice(0,8),x.slice(8,12),x.slice(12,16),x.slice(16,20),x.slice(20)].join('-'),kind:m[2].toLowerCase()};
}
function nativeCoserReviewStatus(s){
 return {'待審核':'pending','待補件':'supplement','已錄取':'accepted','不錄取':'rejected','已取消':'cancelled'}[String(s||'')]||null;
}
async function hNativeCoserGenericReview(env,b,mode){
 try{
  const tenant=b?._tenantId,session=COSER_NATIVE_NOTICE_SESSION,id=b?.regId,parts=nativeCoserRegParts(id);
  if(tenant!=='tuibile'||!parts)return jsonErr('找不到此報名');
  const staff=await loadFreshAdminAuthorization(env,b.email,b.token,tenant);
  if(!staff?.staffId||staff.tenantId!==tenant||!_authAllowsSession(staff,session))return jsonErr('無權限');
  if(staff.role==='session_coordinator'){
   if(!Array.isArray(staff.allowedSessionIds)||!staff.allowedSessionIds.includes(session)||staff.coordinatorCanReview!==true)return jsonErr('無權限');
  }else if(staff.capabilities?.canManageRegistrations!==true)return jsonErr('無權限');
  const reg=coserNativeOne(await dbGet(env,'registrations','tenant_id=eq.'+tenant+'&session_id=eq.'+session+'&id=eq.'+encodeURIComponent(id)+'&select=id,tenant_id,session_id,review_status,total_amount&limit=2'));
  if(!reg||reg.id!==id||reg.tenant_id!==tenant||reg.session_id!==session)return jsonErr('找不到此報名');
  const expected=nativeCoserReviewStatus(reg.review_status);
  const proposed=mode==='cancel'?'已取消':mode==='approve'?(b.status||(b.approved?'已錄取':'不錄取')):b.status;
  const next=nativeCoserReviewStatus(proposed);
  if(!expected||!next||expected===next)return jsonErr('請重新整理並選擇有效審核狀態');
  const snap=next==='accepted'&&Number(reg.total_amount)>0?await coserOriginalTransferProfile(env,tenant,session):null;
  const note=typeof b.adminNote==='string'?b.adminNote.trim().slice(0,300):'';
  const result=await dbRpc(env,'coser_native_review',{p_t:tenant,p_s:session,p_r:parts.receipt,p_k:parts.kind,p_expected:expected,p_next:next,p_actor:String(staff.staffId),p_note:note,p_profile_id:snap?.payment_profile_id??null,p_snapshot:snap});
  if(result?.ok!==true)return jsonErr('審核未變更，請重新整理或確認財務及報名狀態');
  const notification=result.notificationId?await sendCoserNativeReviewNotice(env,{tenant,sessionId:session,receipt:parts.receipt,kind:parts.kind,notificationId:result.notificationId,actorId:String(staff.staffId)}):{status:'not-applicable'};
  return jsonOk({success:true,status:proposed,notification,registrationId:id});
 }catch{return jsonErr('無法確認本次審核，請先重新整理');}
}

async function hNativeCoserOnsite(env,b,mode){
 try{
  const id=b?.regId||b?.id,parts=nativeCoserRegParts(id),tenant=b?._tenantId,session=COSER_NATIVE_NOTICE_SESSION;
  if(tenant!=='tuibile'||!parts)return jsonErr('找不到此報名');
  if(parts.kind!=='photographer')return jsonErr('請使用幻日祭現場工作台，先完成本人核對及簽名後報到');
  const checked=mode==='checkin'?(b.undo!==true&&b.undo!=='true'):b.mode==='checkin'?true:b.mode==='undoCheckin'?false:null;
  if(checked===null)return jsonErr('這筆攝影師報名不適用攤位或押金操作');
  const staff=await loadFreshAdminAuthorization(env,b.email,b.token,tenant);
  if(!staff?.staffId||staff.tenantId!==tenant||!_authAllowsSession(staff,session))return jsonErr('沒有此場次現場權限');
  if(staff.role==='session_coordinator'){
   if(!Array.isArray(staff.allowedSessionIds)||!staff.allowedSessionIds.includes(session))return jsonErr('沒有此場次現場權限');
  }else if(staff.capabilities?.canManageOnsite!==true)return jsonErr('沒有此場次現場權限');
  const result=await dbRpc(env,'coser_native_photographer_checkin',{p_t:tenant,p_s:session,p_r:parts.receipt,p_checked:checked});
  return result?.ok===true?jsonOk({success:true,undo:!checked}):jsonErr('報到未確認，請先重新整理');
 }catch{return jsonErr('無法確認本次報到，請先重新整理');}
}

async function coserNativeProspective(env,ref){
 if(ref?.tenant!=='tuibile'||ref?.sessionId!==COSER_NATIVE_NOTICE_SESSION||!coserNativeUuid(ref?.receiptId)||!ref?.memberId)return false;
 const q='tenant_id=eq.tuibile&session_id=eq.'+COSER_NATIVE_NOTICE_SESSION+'&receipt_id=eq.'+encodeURIComponent(ref.receiptId)+'&member_id=eq.'+encodeURIComponent(ref.memberId)+'&select=receipt_id,member_id&limit=2';
 const row=coserNativeOne(await dbGet(env,'coser_native_core_receipts',q));
 return !!row&&row.receipt_id===String(ref.receiptId).toLowerCase()&&row.member_id===ref.memberId;
}

async function hNativeCoserConfirmPayment(env,b,reg){
 try{
  const tenant=b?._tenantId,session=COSER_NATIVE_NOTICE_SESSION,parts=nativeCoserRegParts(reg?.id);
  if(tenant!=='tuibile'||!parts||reg?.tenant_id!==tenant||reg?.session_id!==session)return jsonErr('找不到幻日祭付款資料');
  const staff=await loadFreshAdminAuthorization(env,b.email,b.token,tenant);
  if(!staff?.staffId||staff.tenantId!==tenant||!_authAllowsSession(staff,session)||staff.capabilities?.canManageFinance!==true)return jsonErr('沒有此場次財務權限');
  const result=await dbRpc(env,'coser_native_confirm_transfer',{p_t:tenant,p_s:session,p_reg:reg.id,p_actor:String(staff.staffId)});
  if(result?.ok!==true)return jsonErr('這筆幻日祭款項沒有可核對的回報');
  const notification=result.replayed?{status:'not-applicable'}:result.notificationId?await sendCoserNativeReviewNotice(env,{tenant,sessionId:session,receipt:parts.receipt,kind:parts.kind,notificationId:result.notificationId,actorId:String(staff.staffId)}):{status:'unknown'};
  return jsonOk({success:true,notification,replayed:result.replayed===true});
 }catch{return jsonErr('無法確認本次款項，請先重新整理');}
}

function nativeCoserMapping(entry){
 const id=entry?.registrationId, parts=nativeCoserRegParts(id);
 return parts&&parts.receipt===String(entry?.receipt||'').toLowerCase()&&parts.kind===entry?.kind?{registrationId:id}:{};
}

function nativeCoserCanonicalReg(r){
 const p=nativeCoserRegParts(r?.id);
 return !!p&&r?.tenant_id==='tuibile'&&r?.session_id===COSER_NATIVE_NOTICE_SESSION&&p.receipt===String(r.coser_native_core_receipt_id||'').toLowerCase()&&p.kind===r.coser_native_core_kind;
}
