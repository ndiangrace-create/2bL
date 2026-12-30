const {enabledMine,memberSigningHasOwnRecords,memberSigningInvitePending,clearMemberSigningMine,signingMineNotice,refreshMemberSigningMine,appendOwnerCoserSigningMine,refreshSigningMineAfterDialog}=(()=>{
// Isolated invitation and owner-only agreement listing. Enable only with verified signing worker.
const agreementMineRoles=Object.freeze({'registrant':'報名本人','solo':'全國賽單人組','duo-1':'全國賽雙人組 選手1','duo-2':'全國賽雙人組 選手2','talent':'達人秀','debut':'亮相秀','photographer':'官方攝影師','guardian':'法定代理人'});
const agreementMineStates=Object.freeze({signed:'已完成電子簽署',paper:'紙本待簽',unsigned:'尚未簽署'});
const agreementMineId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(x);
const enabledMine=()=>window.RB_AGREEMENT_SIGNING_MINE_ENABLED===true;
let pendingAgreementInvite='',agreementMineGeneration=0,activeInviteSession='',memberMinePending=null,memberMineOwner='',memberMineHasRecords=false;
(function captureAgreementInvite(){
 const raw=location.hash;
 if(!raw.startsWith('#agreementSigningInvite='))return;
 // Remove even malformed invitation fragments from the address before any legacy boot code.
 const m=/^#agreementSigningInvite=([a-f0-9]{64})$/.exec(raw);
 const u=new URL(location.href);u.hash='';
 if(m){pendingAgreementInvite=m[1];u.searchParams.delete('ses');u.searchParams.delete('session');u.searchParams.delete('sessionId');u.searchParams.delete('event');u.searchParams.delete('eventId');u.searchParams.delete('activity');u.searchParams.set('page','member');}
 try{history.replaceState({page:m?'member':'home'},'',u);}catch{pendingAgreementInvite='';}
})();
function memberSigningHasOwnRecords(){return memberMineHasRecords===true;}
function clearMemberSigningMine(){
 agreementMineGeneration++;memberMineOwner='';memberMinePending=null;memberMineHasRecords=false;activeInviteSession='';
 document.getElementById('rbMemberSigningMine')?.remove();
 document.querySelectorAll('[data-rb-coser-signing-mine]').forEach(x=>x.remove());
}
function signingMineNotice(){
 const login=document.getElementById('memberLoginArea');if(!login)return;
 login.querySelector('[data-rb-invite-notice]')?.remove();
 if(!pendingAgreementInvite)return;
 const note=document.createElement('div');note.dataset.rbInviteNotice='';note.className='mcard';note.textContent='這是活動合約簽署邀請。請以受邀本人的 Email 與手機登入；每位選手須本人驗證、親簽，不需重新報名。';
 login.prepend(note);
}
async function signingMineRequest(action,fields,token){
 if(!token||token!==memberSafeToken())throw Error('account-changed');
 const u=new URL(API_BASE);u.searchParams.set('action',action);
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
 try{const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json;charset=utf-8'},cache:'no-store',credentials:'omit',redirect:'error',body:JSON.stringify({action,...fields,tenant:TENANT_ID,memberToken:token}),signal:ctrl.signal});if(token!==memberSafeToken())throw Error('account-changed');return await r.json();}finally{clearTimeout(timer);}
}
function validMineDescriptor(item){
 return item?.agreementSigningAvailable===true&&agreementMineId(item.registrationId)&&Object.hasOwn(agreementMineRoles,item.agreementSigningRole)&&Object.hasOwn(agreementMineStates,item.agreementSigningState);
}
function drawSigningMineSection(section,items,{complete=true,title='我的活動合約'}={}){
 section.replaceChildren();
 const h=document.createElement('h2');h.textContent=title;section.append(h);
 if(complete!==true){const p=document.createElement('p');p.setAttribute('role','status');p.textContent='目前只能顯示部分合約，其他合約請洽主辦確認。';section.append(p);}
 const used=new Set();
 for(const item of items){
  const key=item.registrationId+'|'+item.agreementSigningRole;
  if(used.has(key))continue;used.add(key);
  const row=document.createElement('div');row.className='mcard';row.style.cssText='margin:8px 0;padding:10px;overflow-wrap:anywhere';
  const label=document.createElement('p');label.textContent=agreementMineRoles[item.agreementSigningRole]+'｜'+agreementMineStates[item.agreementSigningState];
  row.append(label);
  appendAgreementSigningContinuation(row,item,item.agreementSigningState==='signed'?'查看本人已簽合約':'簽署／查看本人合約');
  section.append(row);
 }
}
function memberSigningContainer(){
 const host=document.getElementById('myRegsMode');if(!host)return null;
 let section=document.getElementById('rbMemberSigningMine');if(!section){section=document.createElement('section');section.id='rbMemberSigningMine';section.style.cssText='margin:12px 16px;';host.prepend(section);} return section;
}
function memberSigningMessage(text){
 const section=memberSigningContainer();if(!section)return;
 section.replaceChildren();const p=document.createElement('p');p.setAttribute('role','status');p.textContent=text;section.append(p);
 if(pendingAgreementInvite||activeInviteSession){const retry=document.createElement('button');retry.type='button';retry.textContent='重新核對邀請';retry.addEventListener('click',()=>void refreshMemberSigningMine());section.append(retry);}
}
async function getOwnerMine(sessionId,token){
 const data=await signingMineRequest('agreementSigningMine',{sessionId},token);
 if(data?.ok!==true||typeof data.complete!=='boolean'||!Array.isArray(data.records)||data.records.length>100||!data.records.every(validMineDescriptor))throw Error('mine-unavailable');
 const keys=data.records.map(x=>x.registrationId+'|'+x.agreementSigningRole);if(new Set(keys).size!==keys.length)throw Error('mine-duplicate');
 return data;
}
function refreshMemberSigningMine(){
 if(!enabledMine()||!memberSafeToken())return Promise.resolve(false);
 const token=memberSafeToken();
 if(memberMinePending&&memberMineOwner===token)return memberMinePending;
 if(memberMineOwner!==token)clearMemberSigningMine();const generation=++agreementMineGeneration;memberMineOwner=token;
 const current=()=>generation===agreementMineGeneration&&token===memberSafeToken();
 const task=(async()=>{
  try{
   let sessionId=TENANT_ID==='tuibile'?'SES_46f5567c897d42a181d6':'';
   if(pendingAgreementInvite){
    memberSigningMessage('正在核對本人簽署邀請…');
    const inviteToken=pendingAgreementInvite;
    const claim=await signingMineRequest('agreementSigningInviteClaim',{inviteToken},token);
    if(!current())return false;
    if(claim?.ok!==true||claim.agreementSigningAvailable!==true||!agreementMineId(claim.registrationId)||!['duo-1','duo-2'].includes(claim.agreementSigningRole)){
     memberSigningMessage('此邀請無法在目前帳號核對。請以收到邀請的本人帳號登入；若仍無法開啟，請聯絡主辦。');return false;
    }
    const read=await signingMineRequest('agreementSigningRead',{registrationId:claim.registrationId,role:claim.agreementSigningRole},token);
    if(!current())return false;
    if(!validRead(read,claim.registrationId,claim.agreementSigningRole)||!agreementMineId(read.scope.sessionId))throw Error('invite-scope-unavailable');
    sessionId=read.scope.sessionId;activeInviteSession=sessionId;pendingAgreementInvite='';
   }
   if(!sessionId&&!activeInviteSession)return false;
   const data=await getOwnerMine(activeInviteSession||sessionId,token);
   if(!current())return false;
   if(!data.records.length){document.getElementById('rbMemberSigningMine')?.remove();return false;}
   const section=memberSigningContainer();if(section)drawSigningMineSection(section,data.records,{complete:data.complete});
   memberMineHasRecords=data.records.length>0;return memberMineHasRecords;
  }catch{if(current()&&(pendingAgreementInvite||activeInviteSession))memberSigningMessage('目前無法取得邀請或合約清單，請重試或聯絡主辦。');return false;}
 })();
 memberMinePending=task;task.finally(()=>{if(current()&&memberMinePending===task)memberMinePending=null;});return task;
}
async function appendOwnerCoserSigningMine(root,sessionId){
 if(!enabledMine()||!memberSafeToken()||!agreementMineId(sessionId))return;
 const token=memberSafeToken();
 const section=document.createElement('section');section.dataset.rbCoserSigningMine='';root.prepend(section);
 try{
  const data=await getOwnerMine(sessionId,token);
  if(token!==memberSafeToken()||!section.isConnected){section.remove();return;}
  if(data.records.length)drawSigningMineSection(section,data.records,{complete:data.complete,title:'我的參加活動合約'});
  else section.remove();
 }catch{section.remove();}
}

async function refreshSigningMineAfterDialog(token,panel){
 if(!panel||token!==memberSafeToken()||!enabledMine())return;
 if(panel.id==='rbMemberSigningMine'){
  await memberMinePending?.catch(()=>{});
  if(token===memberSafeToken()&&document.getElementById('rbMemberSigningMine'))void refreshMemberSigningMine();
 }else if(panel.dataset.rbCoserSigningMine!==undefined&&panel.isConnected){
  try{const data=await getOwnerMine('SES_46f5567c897d42a181d6',token);if(token===memberSafeToken()&&panel.isConnected)drawSigningMineSection(panel,data.records,{complete:data.complete,title:'我的參加活動合約'});}catch{}
 }
}

return {enabledMine,memberSigningHasOwnRecords,memberSigningInvitePending:()=>Boolean(pendingAgreementInvite),clearMemberSigningMine,signingMineNotice,refreshMemberSigningMine,appendOwnerCoserSigningMine,refreshSigningMineAfterDialog};
})();
