from pathlib import Path
p=Path(__file__).with_name('index.hold-base.html');s=p.read_text();base=Path(__file__).parent.parent/'sig_privacy_edge_qa/index.candidate.html';original=base.read_text()
def rep(a,b):
 global s
 assert s.count(a)==1,(a[:100],s.count(a));s=s.replace(a,b)
start=s.index('// Capabilities come only');end=s.index('const signatureReadinessMessage=',start);a=original.index('// Capabilities come only');b=original.index('const signatureReadinessMessage=',a);s=s[:start]+original[a:b]+s[end:]
rep('function mountAgreementSigning({root,api,registrationId,role,signal,onState,heldHint=false}){','function mountAgreementSigning({root,api,registrationId,role,signal,onState}){')
rep("if(typeof onState==='function')onState(data.state,null);","if(typeof onState==='function')onState(data.state);")
start=s.index('      if((heldHint||holdCapForRegistration');end=s.index('      return;\n    }',start);s=s[:start]+s[end:]
start=s.index('function activateSigningQueue(');end=s.index('const signingDescriptorRoles',start)
s=s[:start]+'''function activateSigningQueue(section,{partner=false,expectedCount=0}={}){
 const buttons=[...section.querySelectorAll('[data-2bl-signing-reg]')];if(!buttons.length)return false;
 section.classList.add('rb-signing-queue');const heading=node(document,'h3','接著完成手寫電子簽名'),note=node(document,'p','本人每份合約須各自簽署。'),next=node(document,'button','開始手寫簽名',{type:'button'});section.prepend(heading,note,next);
 const states=new Map(buttons.map(b=>[b,'unsigned']));const label=b=>({'registrant':'本場報名','solo':'全國大賽單人組','duo-1':'全國大賽雙人組 選手1','duo-2':'全國大賽雙人組 選手2','talent':'達人秀','debut':'亮相秀','photographer':'官方攝影師'}[b.getAttribute('data-2bl-signing-role')]||'本人合約');
 function update(){const signed=[...states.values()].filter(x=>x==='signed').length,paper=[...states.values()].filter(x=>x==='paper').length;for(const b of buttons)b.textContent=label(b)+'｜'+(states.get(b)==='signed'?'已保存電子簽名':states.get(b)==='paper'?'紙本待簽':'尚待本人簽署');const pending=buttons.find(b=>states.get(b)==='unsigned');next.hidden=!pending;next.textContent=signed?'繼續下一份本人合約':'開始手寫簽名';note.textContent='本人 '+signed+'/'+buttons.length+' 份電子簽名已保存。'+(paper?' '+paper+' 份紙本待簽，尚未完成。':'')+(partner?' 隊友須以自己的帳號完成簽署。':'')+(expectedCount>buttons.length?' 其他簽署尚待核對。':'')+(!pending&&!paper&&!partner&&expectedCount<=buttons.length?' 本人簽名已保存，報名及審核後續狀態請見我的紀錄。':'');}
 for(const b of buttons)signingQueueObserver.set(b,state=>{if(['unsigned','signed','paper'].includes(state)){states.set(b,state);update();}});next.onclick=()=>buttons.find(b=>states.get(b)==='unsigned')?.click();update();queueMicrotask(()=>{if(section.isConnected&&memberSafeToken())buttons.find(b=>states.get(b)==='unsigned')?.click();});return true;
}
'''+s[end:]
rep("activateSigningQueue(section,{partner:records.some(x=>x.kind==='duo'),expectedCount:records.length,held:heldSubmissionState(result)});","activateSigningQueue(section,{partner:records.some(x=>x.kind==='duo'),expectedCount:records.length});")
rep("heldHint:signingQueueObserver.get(button)?.held===true,onState:(state,status)=>signingQueueObserver.get(button)?.update(state,status),api:","onState:state=>signingQueueObserver.get(button)?.(state),api:")
rep("try{const held=heldSubmissionState(res);", "try{const hasOwnSlots=signingSlots(res?.agreementSigning).length>0;needsSigning=needsSigning||hasOwnSlots;")
rep("+(needsSigning?(held?'已建立待簽收件':'已收件，接著完成簽署'):isFengleCooperation(ses)?'已收到合作意願':'報名已送出成功')", "+(needsSigning?(hasOwnSlots?'已收件，接著完成簽署':'已收件，簽署狀態待確認'):isFengleCooperation(ses)?'已收到合作意願':'報名已送出成功')")
rep("+(needsSigning?'下一步請完成本人驗證及手寫電子簽名。尚未簽署不代表已完成簽署。':isFengleCooperation(ses)?", "+(needsSigning?(hasOwnSlots?'下一步請完成本人驗證及手寫電子簽名。尚未簽署不代表已完成簽署。':'收件已確認。簽署狀態請到我的紀錄核對，請勿重複送出。'):isFengleCooperation(ses)?")
rep("activateSigningQueue(slotSection,{expectedCount:slotSection.childElementCount,held});", "activateSigningQueue(slotSection,{expectedCount:slotSection.childElementCount});")
rep("(needsSigning?(heldSubmissionState(r)?'已建立待簽收件｜請立即完成本人簽署':'已收件｜接著完成本人簽署'):'已收件，待主辦審核')", "(needsSigning?'已收件｜接著完成本人簽署':'已收件，待主辦審核')")
assert 'agreementSigningSubmissionStatus' not in s and 'agreementSigningFinalizeRegistration' not in s and 'agreementSigningSubmissionHold' not in s and '完成正式送出' not in s and '已建立待簽收件' not in s
Path(__file__).with_name('index.candidate.html').write_text(s)
