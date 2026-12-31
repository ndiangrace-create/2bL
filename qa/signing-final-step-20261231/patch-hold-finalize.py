from pathlib import Path
p=Path(__file__).with_name('index.ui-base.html');s=p.read_text()
def rep(a,b):
 global s
 assert s.count(a)==1,(a[:100],s.count(a));s=s.replace(a,b)
rep("const {getSigningCapabilityState,refreshSigningCapabilities}=(()=>{\n let state='unknown',pending=null;", "const {getSigningCapabilityState,getSigningHoldCapabilities,refreshSigningCapabilities}=(()=>{\n let state='unknown',pending=null,holds=Object.freeze({coser:false,native:false,bundle:false});")
rep("   let ctrl;try{", "   let ctrl;holds=Object.freeze({coser:false,native:false,bundle:false});try{")
rep("     state=data?.ok===true&&flags.every(x=>x===true)?'on':data?.ok===true&&flags.every(x=>x===false)?'off':'unknown';return state;", "     state=data?.ok===true&&flags.every(x=>x===true)?'on':data?.ok===true&&flags.every(x=>x===false)?'off':'unknown';if(state==='on')holds=Object.freeze({coser:data.agreementSigningSubmissionHoldCoserEnabled===true,native:data.agreementSigningSubmissionHoldNativeEnabled===true,bundle:data.agreementSigningSubmissionHoldBundleEnabled===true});return state;")
rep(" return {getSigningCapabilityState:()=>state,refreshSigningCapabilities};", " return {getSigningCapabilityState:()=>state,getSigningHoldCapabilities:()=>holds,refreshSigningCapabilities};")
rep("const signatureReadinessMessage=", "const heldSubmissionState=x=>['awaiting-signatures','awaiting-paper-review'].includes(x?.submissionState);\nconst holdCapForRegistration=(id)=>String(id||'').toLowerCase().startsWith('reg-coser-')?getSigningHoldCapabilities().coser:getSigningHoldCapabilities().native||getSigningHoldCapabilities().bundle;\nconst signatureReadinessMessage=")
rep("function mountAgreementSigning({root,api,registrationId,role,signal,onState}){", "function mountAgreementSigning({root,api,registrationId,role,signal,onState,heldHint=false}){")
rep("if(typeof onState==='function')onState(data.state);", "if(typeof onState==='function')onState(data.state,null);")
rep("      message((data.state==='signed'?'已保存電子簽名。':'已登記改用現場紙本，尚未簽署。'+(data.requiresGuardian===true?'法定代理人同意仍須確認。':''))+(when?' 記錄時間：'+when:''));\n      return;", """      message((data.state==='signed'?'已保存電子簽名。':'已登記改用現場紙本，尚未簽署。'+(data.requiresGuardian===true?'法定代理人同意仍須確認。':''))+(when?' 記錄時間：'+when:''));
      if((heldHint||holdCapForRegistration(registrationId))&&allowed(data.scope?.sessionId)){
       const area=node(doc,'section',null,{class:'rb-final-card','aria-label':'確認本人簽署'}),line=node(doc,'p','正在核對待簽收件狀態…',{role:'status'}),finish=node(doc,'button',data.state==='paper'?'確認紙本簽署安排':'確認完成本人簽署',{type:'button'}),retry=node(doc,'button','重新核對狀態',{type:'button'});finish.hidden=true;retry.hidden=true;area.append(line,finish,retry);body.append(area);
       const generation=run,scope={...params,sessionId:data.scope.sessionId};let working=false;
       const active=()=>!destroyed&&run===generation&&area.isConnected;
       function apply(result){
        if(!active())return false;
        if(result?.ok!==true||!['awaiting-signatures','awaiting-paper-review','finalized','legacy'].includes(result.state))return false;
        if(result.state==='legacy'){area.remove();if(typeof onState==='function')onState(data.state,result);return true;}
        if(!['unsigned','ready-to-finalize','confirmed'].includes(result.ownState)||!Number.isSafeInteger(result.requiredCount)||result.requiredCount<1||!Number.isSafeInteger(result.confirmedCount)||!Number.isSafeInteger(result.remainingCount)||result.confirmedCount<0||result.remainingCount!==result.requiredCount-result.confirmedCount||result.remainingCount<0||!Number.isSafeInteger(result.paperPendingCount)||result.paperPendingCount<0)return false;
        if(typeof onState==='function')onState(data.state,result);
        retry.hidden=true;finish.hidden=result.ownState!=='ready-to-finalize'||result.state==='finalized';finish.disabled=false;
        if(result.state==='finalized'){line.textContent='本次報名簽署流程已完成；可前往我的紀錄查看後續審核。';}
        else if(result.ownState==='ready-to-finalize'){line.textContent=data.state==='paper'?'紙本安排尚未確認；完成確認仍須由主辦核對紙本。':'簽名已保存，請按下確認完成本人簽署，才會完成本人的最後確認。';}
        else if(result.ownState==='confirmed'){line.textContent='本人已確認。其他簽署或紙本核對尚待完成（'+result.confirmedCount+'/'+result.requiredCount+'）。';}
        else line.textContent='尚未確認本人的簽署；請重新讀取。';return true;
       }
       async function operation(finalize=false){if(!active()||working)return;working=true;finish.disabled=true;retry.disabled=true;try{const result=await api(finalize?'agreementSigningFinalizeRegistration':'agreementSigningSubmissionStatus',{...scope,...(finalize?{revision:a.revision}:{})},signal);if(!apply(result)&&active()){line.textContent='目前無法確認簽署完成狀態，請稍後重試；勿重複報名。';retry.hidden=false;finish.disabled=false;}}catch{if(active()){line.textContent='連線中斷，尚未確認最後簽署狀態；請重試。';retry.hidden=false;finish.disabled=false;}}finally{working=false;if(active())retry.disabled=false;}}
       finish.onclick=()=>void operation(true);retry.onclick=()=>void operation();void operation();
      }
      return;""")
# Queue state never assumes signed = finalized. Only server group final status can mark final completion.
start=s.index('function activateSigningQueue(');end=s.index('const signingDescriptorRoles',start)
s=s[:start]+'''function activateSigningQueue(section,{partner=false,expectedCount=0,held=false}={}){
 const buttons=[...section.querySelectorAll('[data-2bl-signing-reg]')];if(!buttons.length)return false;
 section.classList.add('rb-signing-queue');const heading=node(document,'h3','接著完成手寫電子簽名'),note=node(document,'p','本人每份合約須各自簽署。'),next=node(document,'button','開始本人簽署',{type:'button'});section.prepend(heading,note,next);const states=new Map(buttons.map(b=>[b,{state:'unsigned',status:null}]));
 const label=b=>({'registrant':'本場報名','solo':'全國大賽單人組','duo-1':'全國大賽雙人組 選手1','duo-2':'全國大賽雙人組 選手2','talent':'達人秀','debut':'亮相秀','photographer':'官方攝影師'}[b.getAttribute('data-2bl-signing-role')]||'本人合約');
 const need=b=>{const st=states.get(b);return st.state==='unsigned'||held&&st.status?.ownState!=='confirmed'&&st.status?.state!=='finalized';};
 function update(){const vals=[...states.values()],signed=vals.filter(x=>x.state==='signed').length,paper=vals.filter(x=>x.state==='paper').length;const finalized=vals.some(x=>x.status?.state==='finalized');for(const b of buttons){const st=states.get(b);b.textContent=label(b)+'｜'+(st.status?.ownState==='confirmed'?'本人已確認':st.state==='signed'?(held?'已簽名，待最後確認':'已保存電子簽名'):st.state==='paper'?'紙本待簽':'尚待本人簽署');}const pending=buttons.find(need);next.hidden=!pending;next.textContent=signed?'繼續本人簽署／確認':'開始本人簽署';note.textContent=finalized?'本次報名簽署流程已完成，後續狀態請見我的紀錄。':'本人 '+signed+'/'+buttons.length+' 份電子簽名已保存。'+(paper?' '+paper+' 份紙本待簽，尚未完成。':'')+(partner?' 隊友須以自己的帳號完成簽署。':'')+(expectedCount>buttons.length?' 其他簽署尚待核對。':'')+(held?' 完成本人最後確認後，系統才會核對整筆報名狀態。':!pending&&!paper&&!partner&&expectedCount<=buttons.length?' 本人簽名已保存，後續狀態請見我的紀錄。':'');}
 for(const b of buttons)signingQueueObserver.set(b,{held,update:(state,status)=>{if(['unsigned','signed','paper'].includes(state)){const old=states.get(b);states.set(b,{state,status:status||old.status});update();}}});next.onclick=()=>buttons.find(need)?.click();update();queueMicrotask(()=>{if(section.isConnected&&memberSafeToken())buttons.find(need)?.click();});return true;
}
'''+s[end:]
rep("activateSigningQueue(section,{partner:records.some(x=>x.kind==='duo'),expectedCount:records.length});", "activateSigningQueue(section,{partner:records.some(x=>x.kind==='duo'),expectedCount:records.length,held:heldSubmissionState(result)});")
rep("onState:state=>signingQueueObserver.get(button)?.(state),api:","heldHint:signingQueueObserver.get(button)?.held===true,onState:(state,status)=>signingQueueObserver.get(button)?.update(state,status),api:")
rep("function showRegisterSuccess(res, ses, email, needsSigning=false){\n  try{", "function showRegisterSuccess(res, ses, email, needsSigning=false){\n  try{const held=heldSubmissionState(res);")
rep("+(needsSigning?'已建立待簽收件':isFengleCooperation(ses)?'已收到合作意願':'報名已送出成功')", "+(needsSigning?(held?'已建立待簽收件':'已收件，接著完成簽署'):isFengleCooperation(ses)?'已收到合作意願':'報名已送出成功')")
rep("activateSigningQueue(slotSection,{expectedCount:slotSection.childElementCount});", "activateSigningQueue(slotSection,{expectedCount:slotSection.childElementCount,held});")
rep("(needsSigning?'已建立待簽收件｜請立即完成本人簽署':'已收件，待主辦審核')", "(needsSigning?(heldSubmissionState(r)?'已建立待簽收件｜請立即完成本人簽署':'已收件｜接著完成本人簽署'):'已收件，待主辦審核')")
rep("<p>核對資料後進入本人驗證，接著用手指或滑鼠簽名。系統先建立待簽收件，不等於完成簽署。</p>", "<p>核對資料後進入本人驗證，接著用手指或滑鼠簽名。收到收件編號不等於已完成簽署。</p>")
rep("系統先建立待簽收件，尚未簽署不能算已完成簽署。雙人組兩位各自簽名，不需再次報名。", "收到收件編號不等於已完成簽署。雙人組兩位各自簽名，不需再次報名。")
Path(__file__).with_name('index.candidate.html').write_text(s)
