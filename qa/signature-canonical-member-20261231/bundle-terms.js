/* Signature-enabled bundles: every added event presents its own authoritative agreement. */
let bundleAgreementView=null;
function bundleSigningEnabled(){return window.RB_AGREEMENT_SIGNING_NATIVE_BUNDLE_ENABLED===true;}
function bundleAgreementLegs(session){
 const b=(ST.bundles||[]).find(x=>String(x.id)===String(ST.bundleAddon||''));
 if(!b||!session?.id||!Array.isArray(b.sessions)||b.sessions.length<2||b.sessions.length>30)return null;
 const keys=b.sessions.map(x=>String(x?.id||''));if(new Set(keys).size!==keys.length||!keys.includes(String(session.id))||keys.some(x=>!/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(x)))return null;
 return b.sessions.filter(x=>String(x.id)!==String(session.id)).map(x=>({id:String(x.id),name:String(x.name||'加報場次')}));
}
function captureBundleAgreementDraft(){
 const x=bundleAgreementView;if(!bundleSigningEnabled()||!x||x.status!=='ready')return null;
 return {sessionId:x.sessionId,bundleId:x.bundleId,terms:x.terms.map(t=>({id:t.id,title:t.title,version:t.version,content:t.content,required:t.required,accepted:t.accepted}))};
}
function renderBundleAgreementTerms(session,carry=null){
 if(!bundleSigningEnabled())return;
 document.getElementById('rbBundleAgreementTerms')?.remove();bundleAgreementView=null;
 if(!ST.bundleAddon||!session?.id)return;
 const host=$('dynForm');if(!host)return;
 const root=document.createElement('section');root.id='rbBundleAgreementTerms';root.className='form-card-new';root.style.cssText='padding:14px;overflow-wrap:anywhere';
 const title=document.createElement('h3');title.textContent='加報場次｜完整合約';root.append(title);
 const note=document.createElement('p');note.setAttribute('role','status');root.append(note);
 const contract=$('contractCard');if(contract&&contract.parentNode)contract.after(root);else host.append(root);
 const x={root,sessionId:String(session.id),bundleId:String(ST.bundleAddon),status:'loading',terms:[]};bundleAgreementView=x;
 const active=()=>bundleAgreementView===x&&root.isConnected&&String(ST.currentSession?.id)===x.sessionId&&String(ST.bundleAddon||'')===x.bundleId;
 const legs=bundleAgreementLegs(session);
 const fail=()=>{if(!active())return;x.status='failed';note.textContent='目前無法核對加報場次的完整合約，請重新讀取，或取消套組後只報名本場。';const retry=document.createElement('button');retry.type='button';retry.textContent='重新讀取加報合約';retry.onclick=()=>renderBundleAgreementTerms(session,carry);root.append(retry);};
 if(!legs){fail();return;}
 note.textContent='正在取得每一場的合約全文…';
 void (async()=>{
  try{
   const terms=await Promise.all(legs.map(async leg=>{
    const a=await api({action:'getSessionAgreement',id:leg.id});
    if(!a||a.error||typeof a!=='object')throw Error('agreement-unavailable');
    const required=agreementRequiredOn(a.agreementRequired);
    if(!required){if(typeof a.content==='string'&&a.content.trim())throw Error('agreement-unavailable');return {...leg,title:'',version:'',content:'',required:false,accepted:true};}
    if(typeof a.title!=='string'||!a.title.trim()||typeof a.version!=='string'||!a.version.trim()||typeof a.content!=='string'||!a.content.trim())throw Error('agreement-unavailable');
    const previous=carry?.sessionId===x.sessionId&&carry?.bundleId===x.bundleId?carry.terms?.find(t=>t.id===leg.id&&t.title===a.title&&t.version===a.version&&t.content===a.content&&t.required===true):null;
    return {...leg,title:a.title,version:a.version,content:a.content,required:true,accepted:previous?.accepted===true};
   }));
   if(!active())return;x.status='ready';x.terms=terms;note.textContent='每一場各自閱讀並確認，不以本場同意代替其他場次。';
   for(const t of terms){
    const article=document.createElement('article');article.style.cssText='margin:10px 0;padding:10px;border:1px solid #c0d2c0;border-radius:10px';
    const name=document.createElement('h4');name.textContent=t.name;article.append(name);
    if(!t.required){const p=document.createElement('p');p.textContent='本場未設定報名合約。';article.append(p);}
    else{
     const details=document.createElement('details');details.open=true;const sum=document.createElement('summary');sum.textContent=t.title+'｜版本 '+t.version;
     const txt=document.createElement('div');txt.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 0;line-height:1.7';txt.textContent=t.content;txt.setAttribute('aria-label','加報場次合約全文');
     details.append(sum,txt);article.append(details);
     const label=document.createElement('label');label.style.cssText='display:flex;gap:8px;align-items:flex-start;padding:10px 0';
     const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=t.accepted;checkbox.dataset.rbBundleAgreement=t.id;checkbox.onchange=()=>{if(active())t.accepted=checkbox.checked;};
     label.append(checkbox,document.createTextNode('我已閱讀並同意此場活動合約'));article.append(label);
    }
    root.append(article);
   }
   if(TENANT_ID==='tuibile'&&terms.some(t=>t.required)){const notice=document.createElement('details');const sum=document.createElement('summary');sum.textContent='共同個資告知事項';const full=document.createElement('div');rbCloneNotice(full);notice.append(sum,full);root.append(notice);}
  }catch{fail();}
 })();
}
function bundleAgreementError(session){
 if(!bundleSigningEnabled()||!ST.bundleAddon)return '';
 const x=bundleAgreementView,legs=bundleAgreementLegs(session);
 if(!x||!legs||!x.root.isConnected||x.sessionId!==String(session.id)||x.bundleId!==String(ST.bundleAddon)||x.status!=='ready'||x.terms.length!==legs.length)return '請先取得各加報場次的完整合約。';
 if(x.terms.some(t=>t.required&&!t.accepted))return '請逐場閱讀並勾選同意加報合約。';
 return '';
}
function bundleAgreementVersions(session){
 if(!bundleSigningEnabled()||!ST.bundleAddon)return null;
 if(bundleAgreementError(session))throw Error('請先確認各加報合約。');
 const versions=Object.fromEntries(bundleAgreementView.terms.map(t=>[t.id,t.required?t.version:'']));
 if(ST._agreementRequired===false)versions[String(session.id)]='';
 else{const a=ST._agreementData;if(!ST._agreementAccepted||!ST._agreementViewed||typeof a?.version!=='string'||!a.version.trim()||typeof a?.content!=='string'||!a.content.trim()||ST._bundlePrimaryRead!==JSON.stringify([a.title,a.version,a.content]))throw Error('請先重新核對本場完整合約與版本。');versions[String(session.id)]=a.version;}
 return versions;
}
