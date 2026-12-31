const roles={registrant:'報名本人',solo:'單人組', 'duo-1':'雙人組選手 1','duo-2':'雙人組選手 2',talent:'達人秀',debut:'亮相秀',photographer:'攝影師'};
const reasons={guardian:'需家長／法定代理人同意', 'identity-unverified':'本人身分待核', 'shared-contact':'共用聯絡方式'};
const states={'awaiting-signatures':'待完成簽署','awaiting-paper-review':'待紙本合約核對',finalized:'簽署程序已完成，已可進入審核',cancelled:'整組待簽報名已取消（歷史紀錄保留）',legacy:'舊報名（無這次簽署流程紀錄）'};
const e=(tag,t)=>{const x=document.createElement(tag);if(t)x.textContent=t;return x;};
const button=t=>{const x=e('button',t);x.type='button';x.className='btn secondary';return x;};
const validId=v=>typeof v==='string'&&v.trim()&&v.length<=200;
const validRevision=v=>validId(v);
export const canReviewSubmission=(a,sid)=>validId(sid)&&!!a?.email&&!!a?.token&&a.authorization?.role===a.role&&['platform_super_admin','organizer_owner'].includes(a.role)&&a.authorization.capabilities?.canManageRegistrations===true&&(a.authorization.allowedSessionIds===null||a.authorization.allowedSessionIds?.includes(sid));
const sameAuth=(a,b,sid)=>canReviewSubmission(b,sid)&&a.tenant===b.tenant&&a.email===b.email&&a.token===b.token&&a.role===b.role&&a.authorization===b.authorization;
function validateStatus(j,scope){
 if(j?.ok!==true||!Object.hasOwn(states,j.submissionState)||!Array.isArray(j.roles)||j.roles.length>100)throw Error('簽署進度格式異常，未進行任何確認。');
 const count=['requiredCount','confirmedCount','remainingCount','paperPendingCount'];
 if(j.submissionState!=='legacy'&&(!validId(j.submissionGroupId)||!count.every(k=>Number.isSafeInteger(j[k])&&j[k]>=0)||j.requiredCount!==j.confirmedCount+j.remainingCount||j.paperPendingCount>j.confirmedCount||j.roles.length>j.requiredCount))throw Error('簽署進度資料不完整，未進行任何確認。');
 const seen=new Set();
 for(const r of j.roles){const k=r.registrationId+'\\0'+r.sessionId+'\\0'+r.role;
  if(!validId(r.registrationId)||!validId(r.sessionId)||!Object.hasOwn(roles,r.role)||typeof r.signerLabel!=='string'||!r.signerLabel.trim()||r.signerLabel.length>200||!['signed','paper','unsigned'].includes(r.proofState)||typeof r.confirmed!=='boolean'||!['signer-final','organizer-physical-paper',null].includes(r.confirmationSource)||typeof r.paperVerified!=='boolean'||typeof r.canVerifyPaper!=='boolean'||seen.has(k))throw Error('無法核對個別簽署資料。');
  // The applicant final click and organizer paper review are independent persisted facts.
  const physical=r.confirmationSource==='organizer-physical-paper',final=r.confirmationSource==='signer-final';
  const unresolvedPaper=r.proofState==='paper'&&r.confirmed&&final&&!r.paperVerified;
  const unresolvedReason=r.proofState==='unsigned'&&!r.confirmed&&!r.confirmationSource&&!r.paperVerified&&typeof r.paperRequiredReason==='string'&&!!r.paperRequiredReason.trim();
  if(physical&&(r.paperVerified!==true||!r.confirmed||r.proofState!=='unsigned')||final&&(!['signed','paper'].includes(r.proofState)||!r.confirmed)||r.confirmed&&!r.confirmationSource||!r.confirmed&&r.confirmationSource!==null||r.paperVerified&&!(physical||final&&r.proofState==='paper')||r.canVerifyPaper===true&&(!validRevision(r.revision)||!(unresolvedPaper||unresolvedReason)))throw Error('個別簽署狀態不一致。');
  seen.add(k);
 }
 if(j.submissionState!=='legacy'&&(!j.roles.length||j.roles.some(r=>r.registrationId!==scope.registrationId||r.sessionId!==scope.sessionId)||j.roles.filter(r=>r.confirmed).length>j.confirmedCount||j.roles.filter(r=>r.confirmed&&r.proofState==='paper'&&!r.paperVerified).length>j.paperPendingCount))throw Error('資料不屬於指定報名或簽署數目不一致。');
 return j;
}
export async function openSubmissionReview({endpoint,getAuth,registrationId,sessionId,opener,onUpdated=()=>{}}){
 const auth=getAuth();if(!validId(registrationId)||!canReviewSubmission(auth,sessionId))throw Error('目前沒有檢視或核對該筆簽署的權限。');
 if(document.getElementById('submissionReviewDialog'))return;
 const d=e('dialog');d.id='submissionReviewDialog';d.setAttribute('aria-label','簽署進度與紙本合約核對');d.style.cssText='box-sizing:border-box;width:min(35rem,calc(100% - 20px));max-height:90dvh;overflow:auto;padding:16px;border:1px solid #999;border-radius:12px';
 const content=e('div'),notice=e('p'),close=button('關閉');notice.setAttribute('role','status');close.onclick=()=>d.close();
 d.append(e('h2','簽署進度與紙本合約核對'),notice,content,close);document.body.append(d);d.showModal();
 let busy=false;d.addEventListener('cancel',x=>{if(busy)x.preventDefault();});d.addEventListener('close',()=>{d.remove();if(opener?.isConnected)opener.focus();});
 const current=sid=>d.open&&sameAuth(auth,getAuth(),sid);
 const request=async(action,details)=>{
  const sid=details.sessionId||sessionId;if(!current(sid))throw Error('目前登入或場次權限已變更，請重新開啟。');
  const u=new URL(endpoint,location.href);u.searchParams.set('action',action);
  const r=await fetch(u,{method:'POST',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',headers:{'Content-Type':'application/json;charset=utf-8'},body:JSON.stringify({...details,action,tenant:auth.tenant,sessionId:sid,email:auth.email,token:auth.token})});
  const j=await r.json().catch(()=>null);if(!current(sid))throw Error('目前登入或場次權限已變更。');
  if(!r.ok||j?.ok!==true)throw Error(j?.error||'無法確認簽署進度。請重新開啟，不要重複提交。');return j;
 };
 const allowed=async()=>{const a=await request('agreementSigningAdminAvailability',{sessionId});return a.agreementSigningSubmissionPaperReviewAvailable===true;};
 const read=async()=>validateStatus(await request('agreementSigningSubmissionAdminStatus',{registrationId,sessionId}),{registrationId,sessionId});
 const cancellable=s=>['awaiting-signatures','awaiting-paper-review'].includes(s?.submissionState);
 const cancelScope=async status=>{
  const x=await request('agreementSigningPendingCancelScope',{registrationId,sessionId});
  if(x.canCancel!==true||!validId(x.groupId)||x.groupId!==status.submissionGroupId||!Array.isArray(x.sessionIds)||!x.sessionIds.length||x.sessionIds.length>100||x.sessionIds.some(v=>!validId(v)||!current(v))||!x.sessionIds.includes(sessionId)||new Set(x.sessionIds).size!==x.sessionIds.length||JSON.stringify(x.sessionIds)!==JSON.stringify([...x.sessionIds].sort())||!['memberCount','requiredCount','confirmedCount','signedCount'].every(k=>Number.isSafeInteger(x[k])&&x[k]>=0)||x.memberCount<1||x.requiredCount!==status.requiredCount||x.confirmedCount!==status.confirmedCount||x.signedCount>x.requiredCount||!['awaiting-signatures','awaiting-paper-review'].includes(x.state)||x.state!==status.submissionState)throw Error('目前無法確認整組待簽報名可取消。');
  return {groupId:x.groupId,sessionIds:x.sessionIds,memberCount:x.memberCount,requiredCount:x.requiredCount,confirmedCount:x.confirmedCount,signedCount:x.signedCount,state:x.state};
 };
 const offerCancel=async status=>{
  if(!cancellable(status))return;
  let scope;try{scope=await cancelScope(status);}catch{return;}if(!current(sessionId))return;
  const open=button('取消待簽報名…');open.style.cssText='margin-top:12px;color:#9d2424';content.append(open);
  open.onclick=()=>{
   if(busy||!current(sessionId))return;content.replaceChildren();notice.textContent='請確認是否取消整組待簽報名';
   content.append(e('p','這會取消同一組尚未完成的正式報名（'+scope.memberCount+' 筆、'+scope.sessionIds.length+' 場次），釋放尚未成立的保留名額。'),e('p','已留下的本人簽署／同意紀錄與歷史資料會保留，不會刪除會員、重新計價或改動已成立報名。'));
   const back=button('返回簽署進度'),confirm=button('確認取消整組待簽報名');confirm.style.color='#9d2424';content.append(back,confirm);
   back.onclick=()=>{if(!busy)show().catch(err=>{content.replaceChildren();notice.textContent=err.message;});};
   confirm.onclick=async()=>{
    if(busy||!current(sessionId))return;busy=true;back.disabled=true;confirm.disabled=true;close.disabled=true;notice.textContent='正在重新核對整組取消權限與最新進度…';
    try{
      const fresh=await read();if(!cancellable(fresh))throw Error('本組狀態已改變，未取消。請重新確認。');
      const exact=await cancelScope(fresh);if(JSON.stringify(exact)!==JSON.stringify(scope))throw Error('本組簽署進度或場次範圍已變更，未取消。請重新確認。');
      const {groupId,sessionIds,memberCount,requiredCount,confirmedCount,signedCount}=exact;
      const out=await request('agreementSigningCancelPendingSubmission',{registrationId,sessionId,groupId,sessionIds,memberCount,requiredCount,confirmedCount,signedCount,confirm:true});
      if(out.submissionState!=='cancelled'||out.state!=='cancelled'||out.submissionGroupId!==groupId||out.agreementSigningPending!==false||out.agreementSigningComplete!==false||out.requiredCount!==requiredCount||out.confirmedCount!==confirmedCount||typeof out.alreadyCancelled!=='boolean'||!Number.isSafeInteger(out.releasedStalls)||out.releasedStalls<0)throw Error('尚未取得明確取消結果，請先查證，不要重複送出。');
      content.replaceChildren(e('p','已取消整組待簽報名；既有簽署／同意紀錄與歷史資料已保留。'));notice.textContent=out.alreadyCancelled?'本組先前已取消。':'整組待簽報名已取消。';await onUpdated();
    }catch(err){content.replaceChildren();notice.textContent=err.message||'取消結果未確認，請關閉後重新查證，不要重複送出。';}
    finally{busy=false;close.disabled=false;}
   };
  };
 };
 const show=async()=>{
  content.replaceChildren();notice.textContent='正在核對簽署進度…';
  if(!await allowed()){notice.textContent='簽署進度／紙本核對尚未開放，或你沒有權限。';return;}
  const status=await read();if(!current(sessionId))return;
  notice.textContent=states[status.submissionState]+(status.submissionState==='legacy'?'':'｜整組已確認 '+status.confirmedCount+'/'+status.requiredCount+' 位'+(status.paperPendingCount?'｜紙本待核 '+status.paperPendingCount+' 位':''));
  if(status.submissionState!=='legacy')content.append(e('p','本項已確認 '+status.roles.filter(x=>x.confirmed).length+'/'+status.roles.length+' 位'));
  if(status.submissionState!=='legacy'&&status.roles.length<status.requiredCount)content.append(e('p','下方只顯示本筆報名的人員；同組其他報名請由其原報名資料查看及確認。'));
  for(const r of status.roles){
   const group=e('fieldset');group.style.cssText='margin:8px 0;padding:10px;overflow-wrap:anywhere';
   group.append(e('legend',roles[r.role]+'｜'+r.signerLabel));
   const type=r.paperVerified===true?'主辦已確認紙本證據（非電子簽署）':r.proofState==='signed'?(r.confirmed?'本人電子簽署已確認':'本人已電子簽名，尚待最後確認'):r.proofState==='paper'?'已選紙本簽署，尚未核對':'尚未簽署';
   group.append(e('p',type));if(r.paperRequiredReason)group.append(e('p',reasons[r.paperRequiredReason]||'需要核對紙本資料'));
   const can=cancellable(status)&&r.canVerifyPaper===true&&r.sessionId===sessionId&&r.registrationId===registrationId&&current(r.sessionId);
   if(can){
    const box=e('input');box.type='checkbox';const label=e('label',r.paperRequiredReason==='guardian'?'已實際核對該人及家長／法定代理人簽署的紙本同意文件':'已實際核對該報名人的紙本親簽與身分');label.prepend(box);
    const verify=button('確認這一位的紙本文件');verify.disabled=true;box.onchange=()=>verify.disabled=!box.checked||busy;
    group.append(label,e('p','只記錄主辦的紙本核對，不會產生電子簽名、冒用簽署人或改動付款。'),verify);
    verify.onclick=async()=>{
     if(busy||!box.checked||!current(r.sessionId))return;
     busy=true;verify.disabled=true;close.disabled=true;notice.textContent='正在再次核對此人與最新簽署版本…';
     try{
      if(!await allowed())throw Error('紙本核對權限已變更。');
      const fresh=await read(),exact=fresh.roles.find(x=>x.registrationId===r.registrationId&&x.sessionId===r.sessionId&&x.role===r.role);
      if(!cancellable(fresh)||fresh.submissionGroupId!==status.submissionGroupId||!exact||exact.paperVerified||!exact.canVerifyPaper||exact.confirmed!==r.confirmed||exact.confirmationSource!==r.confirmationSource||exact.revision!==r.revision||exact.proofState!==r.proofState)throw Error('本人的簽署狀態已變更，請重新開啟確認。');
      const changed=validateStatus(await request('agreementSigningVerifySubmissionPaper',{registrationId:r.registrationId,sessionId:r.sessionId,role:r.role,expectedRevision:r.revision,expectedProofState:r.proofState,paperVerified:true}),{registrationId,sessionId});
      if(changed.submissionGroupId!==status.submissionGroupId||!changed.roles.some(x=>x.role===r.role&&x.registrationId===r.registrationId&&x.sessionId===r.sessionId&&x.confirmed&&x.paperVerified===true&&x.canVerifyPaper===false&&x.proofState===r.proofState&&x.confirmationSource===(r.proofState==='paper'?'signer-final':'organizer-physical-paper')))throw Error('未取得明確紙本核對證據，請先查證，不要重複提交。');
      await show();await onUpdated();
     }catch(err){content.replaceChildren();notice.textContent=err.message||'核對結果尚未確認，請關閉後重新查證，不要重複提交。';}
     finally{busy=false;close.disabled=false;}
    };
   }
   content.append(group);
  }
  await offerCancel(status);
 };
 try{await show();}catch(err){content.replaceChildren();notice.textContent=err.message||'無法核對簽署進度。';}
}
