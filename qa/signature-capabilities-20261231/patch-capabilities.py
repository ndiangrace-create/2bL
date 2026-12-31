from pathlib import Path
p=Path(__file__).with_name('index.base.html');s=p.read_text()
def rep(a,b):
 global s
 assert s.count(a)==1,(a[:100],s.count(a));s=s.replace(a,b)
rep("const NS='2bl-signing';", """const NS='2bl-signing';
// Capabilities come only from the tenant's authoritative public Worker GET.
// No localStorage, query string, mutable global flags or test-time override.
const {getSigningCapabilityState,refreshSigningCapabilities}=(()=>{
 let state='unknown',pending=null;
 async function refreshSigningCapabilities(){
  if(pending)return pending;
  const task=(async()=>{
   let ctrl;try{
    ctrl=new AbortController();const url=new URL(API_BASE);url.searchParams.set('action','agreementSigningCapabilities');url.searchParams.set('tenant',TENANT_ID);
    const timer=setTimeout(()=>ctrl.abort(),8000);
    try{
     const response=await fetch(url,{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal});
     if(!response.ok){state='unknown';return state;}
     const data=await response.json(),flags=[data?.agreementSigningMineEnabled,data?.agreementSigningNativeEnabled,data?.agreementSigningNativeBundleEnabled];
     state=data?.ok===true&&flags.every(x=>x===true)?'on':data?.ok===true&&flags.every(x=>x===false)?'off':'unknown';return state;
    }finally{clearTimeout(timer);}
   }catch{state='unknown';return state;}
  })();pending=task;try{return await task;}finally{if(pending===task)pending=null;}
 }
 return {getSigningCapabilityState:()=>state,refreshSigningCapabilities};
})();
const signatureReadinessMessage='暫時無法確認本次合約簽署服務，報名資料尚未送出。請稍後再按送出重試，或聯絡主辦。';""")
rep("const enabledMine=()=>window.RB_AGREEMENT_SIGNING_MINE_ENABLED===true;", "const enabledMine=()=>getSigningCapabilityState()==='on';")
rep("function bundleSigningEnabled(){return window.RB_AGREEMENT_SIGNING_NATIVE_BUNDLE_ENABLED===true;}","function bundleSigningEnabled(){return getSigningCapabilityState()==='on';}")
rep("function nativeSigningEnabled(){return window.RB_AGREEMENT_SIGNING_NATIVE_ENABLED===true;}","function nativeSigningEnabled(){return getSigningCapabilityState()==='on';}")
rep("let pendingAgreementInvite='',agreementMineGeneration=0,activeInviteSession='',memberMinePending=null,memberMineOwner='',memberMineHasRecords=false;", "let pendingAgreementInvite='',agreementMineGeneration=0,activeInviteSession='',memberMinePending=null,memberMineOwner='',memberMineHasRecords=false,ownedSigningSessions=[];")
rep("agreementMineGeneration++;memberMineOwner='';memberMinePending=null;memberMineHasRecords=false;activeInviteSession='';", "agreementMineGeneration++;memberMineOwner='';memberMinePending=null;memberMineHasRecords=false;activeInviteSession='';ownedSigningSessions=[];")
rep("function refreshMemberSigningMine(){\n if(!enabledMine()||!memberSafeToken())return Promise.resolve(false);\n const token=memberSafeToken();\n if(memberMinePending&&memberMineOwner===token)return memberMinePending;\n if(memberMineOwner!==token)clearMemberSigningMine();const generation=++agreementMineGeneration;memberMineOwner=token;", """function refreshMemberSigningMine(ownSessionIds=null){
 if(!memberSafeToken())return Promise.resolve(false);
 if(!enabledMine()){if(pendingAgreementInvite)memberSigningMessage('目前無法開啟合約簽署邀請，請稍後重試或聯絡主辦；不需要重新報名。');return Promise.resolve(false);}
 const token=memberSafeToken();
 if(memberMineOwner!==token)clearMemberSigningMine();
 if(Array.isArray(ownSessionIds))ownedSigningSessions=[...new Set(ownSessionIds.filter(agreementMineId))];
 if(memberMinePending&&memberMineOwner===token&&!Array.isArray(ownSessionIds))return memberMinePending;
 const generation=++agreementMineGeneration;memberMineOwner=token;""")
rep("   if(!sessionId&&!activeInviteSession)return false;\n   const data=await getOwnerMine(activeInviteSession||sessionId,token);\n   if(!current())return false;\n   if(!data.records.length){document.getElementById('rbMemberSigningMine')?.remove();return false;}\n   const section=memberSigningContainer();if(section)drawSigningMineSection(section,data.records,{complete:data.complete});\n   memberMineHasRecords=data.records.length>0;return memberMineHasRecords;", """    const ids=[...new Set([activeInviteSession,sessionId,...ownedSigningSessions].filter(agreementMineId))];
   if(!ids.length)return false;
   let complete=ids.length<=40,records=[];
   for(let i=0;i<Math.min(ids.length,40);i+=4){
    const batch=await Promise.allSettled(ids.slice(i,i+4).map(id=>getOwnerMine(id,token)));if(!current())return false;
    for(const result of batch){if(result.status!=='fulfilled'){complete=false;continue;}complete=complete&&result.value.complete===true;records.push(...result.value.records);}
   }
   if(!records.length&&complete){document.getElementById('rbMemberSigningMine')?.remove();return false;}
   const section=memberSigningContainer();if(section)drawSigningMineSection(section,records,{complete});
   memberMineHasRecords=records.length>0;return memberMineHasRecords;""")
rep("retry.addEventListener('click',()=>void refreshMemberSigningMine());", "retry.addEventListener('click',()=>void refreshSigningCapabilities().then(()=>refreshMemberSigningMine()));")
rep("  const signingMinePromise=token&&enabledMine()?refreshMemberSigningMine():null;", "  if(token&&getSigningCapabilityState()==='unknown')await refreshSigningCapabilities();if(!current())return null;")
rep("    if(signingMinePromise){await signingMinePromise;if(current()&&memberSigningHasOwnRecords()&&!ST.regs.length)renderMyRegs(ST.regs);}", "    if(token&&(enabledMine()||memberSigningInvitePending())){await refreshMemberSigningMine(regs.map(r=>String(r?.sessionId??r?.session_id??'')));if(current()&&memberSigningHasOwnRecords()&&!ST.regs.length)renderMyRegs(ST.regs);}")
rep("  const home=optimize?loadHome():null;", "  const signingCapabilities=refreshSigningCapabilities();\n  const home=optimize?loadHome():null;")
rep("  await (home||loadHome());", "  await (home||loadHome());\n  await signingCapabilities;")
rep("    let bundleSigningVersions=null;\n", "    ST.__submitting=true;if(btn)btn.disabled=true;\n    const previousSigningState=getSigningCapabilityState();\n    const currentSigningState=await refreshSigningCapabilities();\n    if(ST.currentSession!==s){restoreBtn();return false;}\n    if(currentSigningState==='unknown'&&(ST._agreementRequired!==false||ST.bundleAddon)){showFormError(signatureReadinessMessage);restoreBtn();return false;}\n    if(currentSigningState==='on'&&previousSigningState!=='on'&&ST.bundleAddon)renderBundleAgreementTerms(s);\n    let bundleSigningVersions=null;\n")
rep("      const result=await api('registerCoserEvent',{...envelope,memberToken,...input,entries});", "      if(await refreshSigningCapabilities()==='unknown')return {ok:false,code:'signing-unavailable',error:signatureReadinessMessage};\n      const result=await api('registerCoserEvent',{...envelope,memberToken,...input,entries});")
Path(__file__).with_name('index.candidate.html').write_text(s)
