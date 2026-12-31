from pathlib import Path
p=Path(__file__).with_name('index.base.html');s=p.read_text()
def rep(a,b):
 global s
 assert s.count(a)==1,(a[:80],s.count(a));s=s.replace(a,b)
privacy='''蒐集者：兔彼樂共創活動有限公司。
用途：活動報名、審核、聯繫、繳退費及對帳、報到、活動執行與爭議處理。
資料：依表單所需的姓名、聯絡方式、年齡、品牌或參與資料、照片附件、付款與發票、電子簽署及驗證紀錄。
期間：自報名至活動、帳務及必要爭議處理完畢；依法或契約須保存者依期限。會員資料另依會員服務必要期間管理。
範圍：臺灣及境外合法服務所在地；本公司授權人員、必要受託服務單位及依法得調閱機關，以電子、紙本或聯繫方式處理，不作其他行銷。
權利：可依法查詢、閱覽、複製、補充、更正、停止蒐集、處理、利用或刪除，請聯繫 ndiangrace@gmail.com。
不提供：選填自由；缺少必要資料可能無法完成報名或服務。
代填：先向本人或法定代理人告知並取得合法授權；主辦依法告知資料來源及相關事項。'''
start=s.index('<template id="rbPrivacyNoticeTemplate">');end=s.index('</template>',start)+len('</template>');s=s[:start]+'''<template id="rbPrivacyNoticeTemplate"><details class="rb-privacy-notice">
<summary>個人資料蒐集告知事項（完整告知）</summary>
<div class="rb-privacy-text" style="white-space:pre-wrap;overflow-wrap:anywhere;margin-top:10px;line-height:1.65">'''+privacy+'''</div>
<p class="rb-privacy-version">告知版本：2026-12-31-signing-v3</p></details></template>'''+s[end:]
rep('.rb-privacy-slot[hidden]{display:none!important}', '''.rb-privacy-slot[hidden]{display:none!important}
.rb-agreement-box{box-sizing:border-box;width:94%;max-width:680px;max-height:min(88vh,calc(100dvh - 24px));display:flex;flex-direction:column;padding:0!important;overflow:hidden!important;background:white;border-radius:18px}
.rb-agreement-head{padding:14px 16px;border-bottom:1px solid #eee;display:flex;align-items:flex-start;gap:10px;justify-content:space-between;flex:0 0 auto;min-width:0}
.rb-agreement-head h2{font-size:17px;line-height:1.4;margin:0;color:#1b4332;overflow-wrap:anywhere}
.rb-agreement-mode{font-size:13px;color:#555;margin:3px 0 0;line-height:1.4}
.rb-agreement-body{overflow-y:auto;overscroll-behavior:contain;min-height:0;padding:14px 16px;font-size:16px;line-height:1.65;overflow-wrap:anywhere;flex:1 1 auto}
.rb-agreement-body details{border:1px solid #d9e3d6;border-radius:10px;margin:8px 0;padding:10px;overflow-wrap:anywhere}
.rb-agreement-body details>summary{font-weight:800;color:#284c35;cursor:pointer;line-height:1.45}
.rb-agreement-foot{flex:0 0 auto;padding:10px 16px max(12px,env(safe-area-inset-bottom));border-top:1px solid #ddd;background:white}
.rb-agreement-foot button{width:100%;min-height:44px;margin:0;font-size:16px;font-weight:850}
.rb-agreement-foot button[disabled]{opacity:.55;cursor:not-allowed}
.rb-agreement-foot button[hidden]{display:none!important}
.rb-agreement-x{background:transparent;border:0;font-size:26px;min-width:44px;min-height:44px;cursor:pointer;color:#555}
#agreementContractText{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;padding-top:8px}
''')
start=s.index('<div id="rbNoticeOnlyModal"');end=s.index('<!-- ══ 會員頁 ══ -->',start)
s=s[:start]+'''<div id="rbNoticeOnlyModal" class="overlay" style="display:none;position:fixed;inset:0;z-index:10001;background:rgba(0,0,0,.55);align-items:center;justify-content:center" onclick="if(event.target===this)rbCloseNoticeOnly()" role="dialog" aria-modal="true" aria-labelledby="rbPreviewTitle">
 <div class="modal-box rb-agreement-box"><header class="rb-agreement-head"><div><h2 id="rbPreviewTitle">個資告知預覽</h2><p class="rb-agreement-mode">僅供查看，尚未同意或簽署。</p></div><button class="rb-agreement-x" type="button" aria-label="關閉預覽" onclick="rbCloseNoticeOnly()">×</button></header>
 <div id="rbNoticeOnlyBody" class="rb-agreement-body"></div><footer class="rb-agreement-foot"><button class="btn-submit" type="button" onclick="rbCloseNoticeOnly()">關閉預覽</button></footer></div></div>
<!-- ══ 合約 Modal ══ -->
<div id="agreementModal" class="overlay" onclick="if(event.target===this)closeAgreementModal()" style="display:none;z-index:9999;position:fixed;inset:0;background:rgba(0,0,0,.55);align-items:center;justify-content:center" role="dialog" aria-modal="true" aria-labelledby="agreementModalTitle">
 <div class="modal-box rb-agreement-box"><header class="rb-agreement-head"><div><h2 id="agreementModalTitle">報名合約</h2><p id="agreementModalMode" class="rb-agreement-mode"></p></div><button class="rb-agreement-x" type="button" aria-label="關閉合約" onclick="closeAgreementModal()">×</button></header>
 <div id="agreementModalBody" class="rb-agreement-body"><details id="agreementContractSection" open><summary>活動合約全文 <span id="agreementModalVersion"></span></summary><div id="agreementContractText" aria-label="活動合約全文"></div></details><div id="rbAgreementPrivacyNotice" hidden></div></div>
 <footer class="rb-agreement-foot"><button id="agreementModalConfirm" class="btn-submit" type="button" onclick="onAgreementRead()" hidden disabled>已閱讀並同意</button><button id="agreementModalPreviewClose" class="btn-submit" type="button" onclick="closeAgreementModal()">關閉預覽</button></footer></div></div>

'''+s[end:]
rep("      const heading=document.createElement('h2');\n      heading.textContent=coserShared.title||'幻日祭報名合約';\n      body.append(heading);", "      const heading=document.createElement('h3');\n      heading.textContent=coserShared.title||'幻日祭報名合約';\n      body.append(heading);")
rep("        body.append(contract);", "        const details=document.createElement('details');details.open=true;const summary=document.createElement('summary');summary.textContent='活動合約全文'+(coserShared.version?'｜'+coserShared.version:'');details.append(summary,contract);body.append(details);")
rep("  const m=document.getElementById('rbNoticeOnlyModal');\n  if(m){m.style.display='flex';document.body.style.overflow='hidden';}", "  const previewTitle=document.getElementById('rbPreviewTitle');if(previewTitle)previewTitle.textContent=coserShared?'活動合約與個資告知預覽':'個資告知預覽';\n  const m=document.getElementById('rbNoticeOnlyModal');\n  if(m){m.style.display='flex';document.body.style.overflow='hidden';}")
rep("  const card=document.getElementById('contractCard');\n  if(card&&!card.hidden&&ST._agreementRequired!==false){openAgreementModal();return;}\n  rbOpenNoticeOnly();", "  if(ST.currentSession?.id){void openAgreementModal({preview:true});return;}\n  rbOpenNoticeOnly();")
# Always separate the current form's exact contract snapshot from stale preceding event.
rep("async function initAgreementArea(session) {\n  if(bundleSigningEnabled()||nativeSigningEnabled())ST._bundlePrimaryRead=null;", """function checkedSessionAgreement(ag,session){
  if(!ag||ag.error||typeof ag!=='object'||!session?.id)return null;
  if(ag.sessionId!=null&&String(ag.sessionId)!==String(session.id))return null;
  const expectedTitle=String(session.agreementTitle??session.agreement_title??'').trim(),expectedVersion=String(session.agreementVersion??session.agreement_version??'').trim();
  const required=agreementRequiredOn(ag.agreementRequired);
  if(!required){if(agreementRequiredOn(session.agreementRequired)&&session.agreementRequired!==undefined)return null;return {required:false};}
  if(typeof ag.title!=='string'||!ag.title.trim()||typeof ag.version!=='string'||!ag.version.trim()||typeof ag.content!=='string'||!ag.content.trim())return null;
  if(expectedTitle&&ag.title.trim()!==expectedTitle||expectedVersion&&ag.version.trim()!==expectedVersion)return null;
  return {required:true,title:ag.title,version:ag.version,content:ag.content};
}
async function initAgreementArea(session) {
  ST._bundlePrimaryRead=null;ST._agreementData=null;ST._agreementSessionId=String(session?.id||'');""")
rep("  ST._agreementData = {\n    title: (session && session.agreementTitle) || '報名合約',\n    content: (session && session.agreementContent) || '',\n    version: (session && session.agreementVersion) || ''\n  };", "  ST._agreementData = null;")
rep("      if (ag && !ag.error) {\n        if (!agreementRequiredOn(ag.agreementRequired)) {\n          setUnlocked();\n          return;\n        }\n        ST._agreementData = ag;\n        const titleEl = $('agreementModalTitle');\n        if (titleEl) titleEl.textContent = '📋 ' + (ag.title || '報名合約');\n      }", "      const exact=checkedSessionAgreement(ag,session);\n      if(exact?.required===false){setUnlocked();return;}\n      if(exact?.required===true)ST._agreementData=exact;")
start=s.index('function openAgreementModal() {');end=s.index('function showSubmitOverlay(msg)',start)
s=s[:start]+'''let agreementModalRun=0,agreementModalContext=null;
async function openAgreementModal({preview=false}={}) {
  const modal=$('agreementModal'),session=ST.currentSession,body=$('agreementContractText'),section=$('agreementContractSection'),title=$('agreementModalTitle'),mode=$('agreementModalMode'),version=$('agreementModalVersion'),confirm=$('agreementModalConfirm'),close=$('agreementModalPreviewClose');
  if(!modal||!session?.id||!body||!confirm)return;
  const n=++agreementModalRun,id=String(session.id);agreementModalContext={id,preview,exact:null};
  modal.style.display='flex';document.body.style.overflow='hidden';$('agreementModalBody')?.scrollTo(0,0);
  title.textContent=preview?'活動合約預覽':'報名合約';mode.textContent=preview?'僅供查看，尚未同意或簽署。':'請先閱讀完整合約與個資告知，再確認本次報名。';version.textContent='';section.hidden=false;section.open=true;body.textContent='正在取得本場正確合約…';
  confirm.hidden=preview;confirm.disabled=true;close.hidden=!preview;
  const current=()=>n===agreementModalRun&&String(ST.currentSession?.id)===id&&modal.style.display==='flex';
  try{
   const ag=await api({action:'getSessionAgreement',id});if(!current())return;
   const exact=checkedSessionAgreement(ag,session);
   if(!exact){body.textContent='目前無法核對本場正確合約，請關閉後重新整理活動頁再試，或聯絡主辦。';return;}
   if(!exact.required){section.hidden=true;title.textContent='個資告知';mode.textContent='本場目前未設定報名合約。';confirm.hidden=true;close.hidden=false;return;}
   title.textContent=exact.title;version.textContent='｜版本 '+exact.version;body.textContent=exact.content;agreementModalContext.exact=exact;
   if(!preview){ST._agreementData=exact;ST._agreementSessionId=id;confirm.disabled=false;}
  }catch{if(current())body.textContent='合約載入失敗，請關閉後重試。';}
}
function closeAgreementModal(){
  agreementModalRun++;agreementModalContext=null;
  const modal=$('agreementModal');if(modal)modal.style.display='none';document.body.style.overflow='';
}
function onAgreementRead(){
  const ctx=agreementModalContext,body=$('agreementContractText'),a=ctx?.exact,id=String(ST.currentSession?.id||'');
  if(!ctx||ctx.preview||ctx.id!==id||!a?.required||!a.version||body?.textContent!==a.content||String(ST._agreementSessionId)!==id){toast('尚未取得本場完整合約，請重新開啟核對。');return;}
  ST._agreementData=a;ST._agreementViewed=true;ST._agreementAccepted=true;ST._bundlePrimaryRead=JSON.stringify([a.title,a.version,a.content]);closeAgreementModal();
  const badge=$('contractDoneBadge');if(badge)badge.style.display='inline-block';const card=$('contractCard');if(card){card.style.background='#e8f5ec';card.style.border='2px solid #9fb59c';}
  const submitBtn=$('submitBtn');if(submitBtn){submitBtn.style.display='block';submitBtn.disabled=false;submitBtn.textContent=isFengleCooperation(ST.currentSession)?'送出合作意願':'送出報名';submitBtn.style.opacity='1';}
}

'''+s[end:]
# Compact immutable electronic signing viewer; both full bodies are accessible and unmodified.
rep("    body.append(contract,node(doc,'h3',privacy.title),node(doc,'p','個資告知版本：'+privacy.version),disclosure);", "    const contractSection=node(doc,'details',null,{open:'open'});contractSection.append(node(doc,'summary','活動合約全文｜'+a.version),contract);\n    const privacySection=node(doc,'details');privacySection.append(node(doc,'summary',privacy.title+'｜'+privacy.version),disclosure);\n    for(const section of [contractSection,privacySection])section.style.cssText='border:1px solid #d9e3d6;border-radius:10px;margin:8px 0;padding:10px;overflow-wrap:anywhere';\n    body.append(contractSection,privacySection);")
rep(" if(TENANT_ID==='tuibile'){sharedPrivacy.setAttribute('data-coser-privacy-notice','');rbCloneNotice(sharedPrivacy);}", " if(TENANT_ID==='tuibile'){sharedPrivacy.setAttribute('data-coser-privacy-notice','');if(presentation.contract?.body){const details=document.createElement('details');const summary=document.createElement('summary');summary.textContent='共同活動合約全文'+(presentation.contract.version?'｜'+presentation.contract.version:'');const full=document.createElement('div');full.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7';full.textContent=presentation.contract.body;details.append(summary,full);sharedPrivacy.append(details);}const privacySlot=document.createElement('div');rbCloneNotice(privacySlot);sharedPrivacy.append(privacySlot);}")
Path(__file__).with_name('index.candidate.html').write_text(s)
