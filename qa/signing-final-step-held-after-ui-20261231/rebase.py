from pathlib import Path
p=Path('sig_hold_after_ui_qa/index.candidate.html')
s=p.read_text()
live=Path('sig_hold_after_ui_qa/index.live-base.html').read_text()
def sub(a,b):
 global s
 assert s.count(a)==1,a[:100]
 s=s.replace(a,b)
# Preserve current receipt-only wording if missing own slots; held only when exact server response.
sub("try{const held=heldSubmissionState(res);","try{const held=heldSubmissionState(res),hasOwnSlots=signingSlots(res?.agreementSigning).length>0;needsSigning=needsSigning||hasOwnSlots||held;")
sub("needsSigning?(held?'已建立待簽收件':'已收件，接著完成簽署')","needsSigning?(held?'已建立待簽收件':hasOwnSlots?'已收件，接著完成簽署':'已收件，簽署狀態待確認')")
sub("needsSigning?'下一步請完成本人驗證及手寫電子簽名。尚未簽署不代表已完成簽署。'","needsSigning?(hasOwnSlots?'下一步請完成本人驗證及手寫電子簽名。尚未簽署不代表已完成簽署。':'收件已確認。簽署狀態請到我的紀錄核對，請勿重複送出。')")
# Authoritative pending metadata survives reopening after creation gate disabled.
sub("...(Object.hasOwn(item,'agreementSigningState')?{agreementSigningState:item.agreementSigningState}:{}),","...(Object.hasOwn(item,'agreementSigningState')?{agreementSigningState:item.agreementSigningState}:{}),\n    ...(['awaiting-signatures','awaiting-paper-review','finalized','legacy'].includes(item.submissionState)?{submissionState:item.submissionState}:{}),\n    ...(allowed(item.sessionId)?{sessionId:item.sessionId}:{}),")
sub("agreementSigningRole:role,ownerToken:memberSafeToken()","agreementSigningRole:role,submissionState:slot.submissionState,sessionId:slot.sessionId,ownerToken:memberSafeToken()")
sub("heldHint:signingQueueObserver.get(button)?.held===true","heldHint:signingQueueObserver.get(button)?.held===true||heldSubmissionState(record)")
sub("(heldHint||holdCapForRegistration(registrationId))&&allowed(data.scope?.sessionId)","(heldHint||heldSubmissionState(data)||holdCapForRegistration(registrationId))&&allowed(data.scope?.sessionId)")
# Explicit state per descriptor. Do not infer queue all-finalized from any one scope.
sub("const finalized=vals.some(x=>x.status?.state==='finalized');","const finalized=vals.length>0&&vals.every(x=>x.status?.state==='finalized');")
sub("held&&st.status?.ownState!=='confirmed'&&st.status?.state!=='finalized';","held&&st.status?.ownState!=='confirmed'&&st.status?.state!=='finalized'&&st.status?.state!=='legacy';")
# UI signed button and own pending note distinct in Mine.
sub("row.append(label);\n  appendAgreementSigningContinuation(row,item,item.agreementSigningState==='signed'?'查看本人已簽合約':'簽署／查看本人合約');","row.append(label);\n  if(heldSubmissionState(item)){const pending=document.createElement('p');pending.textContent=item.submissionState==='awaiting-paper-review'?'報名待紙本核對，尚未正式送出。':'報名待簽署最後確認，尚未正式送出。';row.append(pending);}\n  appendAgreementSigningContinuation(row,item,heldSubmissionState(item)?'繼續本人簽署／確認':item.agreementSigningState==='signed'?'查看本人已簽合約':'簽署／查看本人合約');")
p.write_text(s)
