from pathlib import Path
p=Path('sig_hold_after_ui_qa/index.candidate.html');s=p.read_text()
def sub(a,b):
 global s
 assert s.count(a)==1,a[:140]
 s=s.replace(a,b)
# Public authoritative gate; old UI remains only during disabled rollout. Drop any old saved partner fields before new payload.
sub("const categoryNames=Object.freeze({duo:","const DUO_REP_VERSION='duo-representative-v1-20261231',DUO_REP_TEXT='我已閱讀並同意活動規範，並已取得隊友同意代表本組報名；如有未滿18歲成員，已取得其法定代理人同意。';\nconst categoryNames=Object.freeze({duo:")
sub("const opts=Object.fromEntries(activeKinds.map(k=>{","const duoRepresentative=on?.duoRepresentativeRegistrationEnabled===true;\n      const opts=Object.fromEntries(activeKinds.map(k=>{")
sub("return [k,{...s,...(contest&&price?{displayFee:price[k]}:{}),open:","return [k,{...s,...(k==='duo'?{representativeOnly:duoRepresentative}:{}),...(contest&&price?{displayFee:price[k]}:{}),open:")
sub("duoReady:ready&&on.protectedProofs===true&&on.teamOnce===true,contact:","duoReady:ready&&on.protectedProofs===true&&on.teamOnce===true,duoRepresentative,contact:")
sub("if(ready.protectedProofs!==true||ready.teamOnce!==true)return {ok:false,error:'暫未開放雙人賽確認'};","if(ready.protectedProofs!==true||ready.teamOnce!==true)return {ok:false,error:'暫未開放雙人賽確認'};\n        const rep=ready.duoRepresentativeRegistrationEnabled===true,entry=input.entries.duo;\n        if(rep!==(entry?.representativeConsent===true&&entry?.representativeConsentVersion===DUO_REP_VERSION&&entry?.players?.length===1&&entry.primary==='1'))return {ok:false,code:'duo-mode-changed',error:'雙人組報名方式已更新，請返回確認新表單'};")
# Preserve same default legacy stage, remove primary selector solely when representative mode enabled.
sub("function renderDuoStage(){\n return `<p>每隊一份。兩位選手各自確認後，由發起人送出。</p>","function renderDuoStage(rep=false){\n return `<p>${rep?'每隊一份，由報名代表填寫共同演出資料並送出。':'每隊一份。兩位選手各自確認後，由發起人送出。'}</p>")
sub("${select('primary','主要聯絡人',[['1','選手 1（發起人）'],['2','選手 2（隊友）']])}","${rep?'':select('primary','主要聯絡人',[['1','選手 1（發起人）'],['2','選手 2（隊友）']])}")
sub("function renderDuoTeamOnce(){","function renderDuoTeamOnce(rep=false){")
sub("${i===1?'（報名代表）':''}","${i===1?'（報名代表）':''}") # unchanged player legend helper
sub("return `<p><strong>先組好隊，再由一位代表一次填入兩位選手資料。</strong>隊友不用另外登入或另外報名。</p>","return `<p><strong>${rep?'先組好隊，由一位代表填寫本人及共同演出資料。':'先組好隊，再由一位代表一次填入兩位選手資料。'}</strong>${rep?'不需填隊友姓名、電話、Email或其他個人資料；隊友不用登入或另行報名。':'隊友不用另外登入或另外報名。'}</p>")
sub("${player(1)}${player(2)}`+renderDuoStage().replace","${player(1)}${rep?'':player(2)}`+renderDuoStage(rep).replace")
sub("k==='duo'?renderDuoTeamOnce():","k==='duo'?renderDuoTeamOnce(s.representativeOnly===true):")
# Summary uses exact explicit rep-only copy; do not reinterpret formal public rule text/version.
sub("${ITEMS[k][1]}</small>","${k==='duo'&&s.representativeOnly===true?'雙人 Cosplay 表演組，一位代表填寫及勾選同意，兩位選手於活動當天本人核對及親簽。':ITEMS[k][1]}</small>")
sub("const published=config;\n const presentation=","const published=config,representativeOnly=published.duoRepresentative===true;\n const presentation=")
sub("check('agree_'+k,'我已閱讀並同意本項合約及個資告知。')","check('agree_'+k,k==='duo'&&representativeOnly?DUO_REP_TEXT:'我已閱讀並同意本項合約及個資告知。')")
sub("核對資料後立即進入本人驗證及手寫簽名。收到收件編號不等於已完成簽署。雙人組兩位各自簽名，不需再次報名。","核對資料後立即進入本人驗證及手寫簽名。收到收件編號不等於已完成簽署。${representativeOnly?'雙人組僅由代表勾選報名同意；其他選擇項目需本人簽署。':'雙人組兩位各自簽名，不需再次報名。'}")
sub("if(n.startsWith('agree_')&&draft.versions[n.slice(6)]!==config[n.slice(6)]?.version)continue;","if(n.startsWith('agree_')&&draft.versions[n.slice(6)]!==config[n.slice(6)]?.version)continue;\n   if(n==='agree_duo'&&draft.duoRepresentative!==representativeOnly)continue;")
sub("coserGuestDraft={fields,versions:agreements,owner,priceRevision:pricing?.revision,notice};","coserGuestDraft={fields,versions:agreements,owner,priceRevision:pricing?.revision,notice,duoRepresentative:representativeOnly};")
sub("if(!sent)submit.textContent=getSigningCapabilityState()==='on'?'核對資料並開始手寫簽名':SAVE;","const needsElectronic=getSigningCapabilityState()==='on'&&picked.some(k=>!(k==='duo'&&representativeOnly));\n  if(!sent)submit.textContent=needsElectronic?'核對資料並開始手寫簽名':representativeOnly&&picked.length===1&&has('duo')?'送出報名':SAVE;\n  const signingNext=form.querySelector('[data-coser-sign-next]');if(signingNext)signingNext.hidden=!needsElectronic;")
sub("if(authenticated&&note)note.textContent=has('duo')?'本次聯絡方式以雙人隊伍內選定的主要聯絡人為準。':'本次聯絡方式沿用已登入的 2BL 會員資料。';","if(authenticated&&note)note.textContent=has('duo')?(representativeOnly?'本次聯絡方式為報名代表本人。':'本次聯絡方式以雙人隊伍內選定的主要聯絡人為準。'):'本次聯絡方式沿用已登入的 2BL 會員資料。';")
sub("if(has('duo'))for(const i of [1,2])","if(has('duo'))for(const i of representativeOnly?[1]:[1,2])")
sub("entries[k]={...d,players:[1,2].map(i=>","entries[k]={...d,...(representativeOnly?{primary:'1',representativeConsent:true,representativeConsentVersion:DUO_REP_VERSION}:{}),players:(representativeOnly?[1]:[1,2]).map(i=>")
sub("if(r?.code==='dates-changed'){","if(r?.code==='duo-mode-changed'){keepContestDraft(agreements,'雙人組報名方式已更新，請重新確認合約及勾選。');await mountPublic(root,api);return;}\n   if(r?.code==='dates-changed'){")
# Validate actual accepted declaration and truthful status. No fake handwritten proof or other identity.
sub("const needsSigning=getSigningCapabilityState()==='on';status.textContent=(needsSigning?(heldSubmissionState(r)?'已建立待簽收件｜請立即完成本人簽署':'已收件｜接著完成本人簽署'):'已收件，待主辦審核')","const duoRep=representativeOnly&&Boolean(entries.duo);const needsSigning=getSigningCapabilityState()==='on'&&selected().some(k=>!(k==='duo'&&representativeOnly));const declaration=r.duoRepresentativeConsent;const duoAcknowledged=duoRep&&r.duoRepresentativeAccepted===true&&declaration?.accepted===true&&declaration.version===DUO_REP_VERSION&&typeof declaration.acceptedAt==='string'&&Number.isFinite(Date.parse(declaration.acceptedAt));status.textContent=(duoRep&&!duoAcknowledged?'已收件，代表聲明狀態待核對':needsSigning?(heldSubmissionState(r)?'已建立待簽收件｜請立即完成本人簽署':'已收件｜接著完成本人簽署'):'已收件，待主辦審核')")
sub("if(!appendCanonicalCoserSigningAfterSubmit(status.parentElement,r)&&needsSigning)status.textContent+=","if(duoAcknowledged)status.textContent+='雙人組代表同意已記錄；兩位選手於活動當天本人核對及親簽。';if(duoRep&&!duoAcknowledged)status.textContent+='請到我的紀錄核對或洽主辦，勿重複報名。';if(!appendCanonicalCoserSigningAfterSubmit(status.parentElement,r)&&needsSigning)status.textContent+=")
# No queue message falsely waits for duo partner on representative checkbox-only registration.
sub("activateSigningQueue(section,{partner:records.some(x=>x.kind==='duo'),expectedCount:records.length,held:heldSubmissionState(result)})","activateSigningQueue(section,{partner:records.some(x=>x.kind==='duo')&&result.duoRepresentativeAccepted!==true,expectedCount:records.length-(result.duoRepresentativeAccepted===true?1:0),held:heldSubmissionState(result)})")
# Reject any unexpected duo signing descriptors for a rep-only receipt at render boundary (existing historical descriptors intact elsewhere).
sub("for(const record of records){\n  const expected=signingCanonicalId","for(const record of records){\n  if(result.duoRepresentativeAccepted===true&&record.kind==='duo')continue;\n  const expected=signingCanonicalId")
p.write_text(s)
