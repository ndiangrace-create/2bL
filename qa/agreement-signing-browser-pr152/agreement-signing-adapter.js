const agreementSigningContinue=new WeakMap();
function appendAgreementSigningContinuation(root,selector){
  if(Array.isArray(selector)){for(const slot of selector)appendAgreementSigningContinuation(root,slot);return;}
  if(!root||selector?.agreementSigningAvailable!==true)return;
  const registrationId=String(selector.registrationId??selector.id??'');
  const role=String(selector.agreementSigningRole??'');
  if(!registrationId||!memberSafeToken()||(registrationId.endsWith('-duo')&&!role))return;
  const button=document.createElement('button');
  button.type='button';button.textContent='繼續簽署這次報名合約';button.className='m-action-btn';
  button.setAttribute('data-2bl-signing-reg',registrationId);button.setAttribute('data-2bl-signing-role',role);
  agreementSigningContinue.set(button,Object.freeze({id:registrationId,agreementSigningAvailable:true,agreementSigningRole:role}));
  root.append(button);
}
/* Inline adapter inserted after module by patch_agreement_frontend.mjs. */
function agreementSigningButton(reg,label='合約簽署／查看'){
  if(reg?.agreementSigningAvailable!==true||!reg.id||!memberSafeToken())return '';
  // For a team, the server includes ONLY this authenticated player's role.
  // It must not expose a second signer's record or use the team rep as a proxy.
  const role=String(reg.agreementSigningRole??'');
  if(String(reg.id).endsWith('-duo')&&!role)return '';
  return '<button type="button" class="m-action-btn" data-2bl-signing-reg="'+escHtml(String(reg.id))+'" data-2bl-signing-role="'+escHtml(role)+'">'+escHtml(label)+'</button>';
}
let currentAgreementSigning=null;
function closeMemberAgreementSigning(){
  if(currentAgreementSigning)currentAgreementSigning();
}
document.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-2bl-signing-reg]');
  if(!button)return;
  const withinRecords=document.getElementById('myRegsList')?.contains(button);
  const allowedDuringRegistration=agreementSigningContinue.get(button);
  if(!withinRecords&&!allowedDuringRegistration)return;
  const token=memberSafeToken();
  const registrationId=button.getAttribute('data-2bl-signing-reg');
  const role=button.getAttribute('data-2bl-signing-role')||undefined;
  const record=allowedDuringRegistration||(ST.regs||[]).find(r=>String(r.id)===registrationId&&r.agreementSigningAvailable===true);
  if(!token||!record||String(record.agreementSigningRole??'')!==String(role??''))return;
  closeMemberAgreementSigning();
  const controller=new AbortController();const dialog=document.createElement('dialog');
  if(typeof dialog.showModal!=='function'){toast('此瀏覽器無法開啟線上簽署，請以電腦或新版瀏覽器操作，或洽主辦。');return;}
  dialog.setAttribute('aria-label','合約簽署及個資告知');
  dialog.style.cssText='width:min(700px,calc(100% - 24px));max-width:none;max-height:calc(100dvh - 24px);padding:12px;border:1px solid #667085;border-radius:14px;overflow:auto';
  const close=document.createElement('button');close.type='button';close.textContent='關閉';
  const body=document.createElement('div');dialog.append(close,body);document.body.append(dialog);
  const renderer=mountAgreementSigning({root:body,registrationId,role,signal:controller.signal,api:async(action,fields,signal)=>{
    if(!token||memberSafeToken()!==token||signal?.aborted)throw new Error('account-changed');
    const request=new AbortController();
    const relay=()=>request.abort();
    signal.addEventListener('abort',relay,{once:true});
    const timer=setTimeout(relay,18000);
    try{
      const endpoint=new URL(API_BASE);endpoint.searchParams.set('action',action);
      const response=await fetch(endpoint,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',
        headers:{'Content-Type':'application/json;charset=utf-8'},
        body:JSON.stringify({action,...fields,tenant:TENANT_ID,memberToken:token}),signal:request.signal});
      if(memberSafeToken()!==token||signal.aborted)throw new Error('account-changed');
      return await response.json();
    }finally{clearTimeout(timer);signal.removeEventListener('abort',relay);}
  }});
  let closed=false;
  currentAgreementSigning=()=>{
    if(closed)return;closed=true;currentAgreementSigning=null;controller.abort();renderer.destroy();
    if(dialog.open)dialog.close();dialog.remove();if(button.isConnected)button.focus();
  };
  close.addEventListener('click',closeMemberAgreementSigning);
  dialog.addEventListener('close',closeMemberAgreementSigning,{once:true});
  dialog.showModal();close.focus();
});
window.addEventListener('storage',e=>{if(e.key==='2bl_member_token'||e.key==null)closeMemberAgreementSigning();});

