import {mountStoreAdmin} from './store-admin.mjs?v=20261220-application-photo-retention';

const allowedOrigin='https://2b-love.com';
const tenant='tuibile';
const api='https://2bl-v7.ndiangrace.workers.dev/friendly-alliance/admin?tenant=tuibile';
const commands=new Set(['readFriendlyStoreAdmin','previewFriendlyStorePhoto','uploadFriendlyStorePhoto','readFriendlyPhotoUploadAttempts','readFriendlyPhotoUploadOverview','inspectFriendlyPhotoUpload','retryFriendlyPhotoCleanup','readFriendlyApplicationPhoto','purgeFriendlyApplicationPhoto','addFriendlyStoreRows','reviewFriendlyStore','previewFriendlySocialDraft','saveFriendlySocialDraft','readFriendlySocialScheduleOptions','previewFriendlySocialSchedule','scheduleFriendlySocialDraft']);

export async function openStoreAdminDialog({getSession}){
  const original=getSession();
  if(!original||location.origin!==allowedOrigin||original.tenantId!==tenant)return;
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-label','友善店家管理');
  dialog.style.cssText='width:min(52rem,calc(100% - 24px));max-width:none;max-height:calc(100dvh - 24px);border:1px solid #bbcabc;border-radius:14px;padding:0;overflow:auto;background:#f6f8f5;color:#1d3029';
  const host=document.createElement('div'),root=host.attachShadow({mode:'open'});
  const close=document.createElement('button');close.type='button';close.textContent='返回系統設定';
  close.style.cssText='display:block;margin:12px 14px 0 auto;min-height:44px;padding:8px 12px;border:1px solid #92a598;border-radius:8px;background:#fff;font:inherit;color:#244036';
  const loading=document.createElement('p');loading.setAttribute('role','status');loading.style.margin='12px 16px';
  loading.textContent='載入店家管理…';
  root.append(close,loading);dialog.append(host);document.body.append(dialog);
  const cancellation=new AbortController();
  const retire=()=>{
    cancellation.abort();
    root.replaceChildren();
    if(dialog.open)dialog.close();
    dialog.remove();
  };
  close.onclick=retire;
  dialog.addEventListener('close',retire,{once:true});
  dialog.addEventListener('cancel',e=>{e.preventDefault();retire();});
  dialog.showModal();
  const current=()=>{
    const s=getSession();
    return s&&s.tenantId===original.tenantId&&s.email===original.email&&s.token===original.token?s:null;
  };
  const status=text=>{loading.hidden=false;loading.textContent=text;};
  const options={cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([cancellation.signal,AbortSignal.timeout(12000)])};
  // Never put a credential in a URL, cookie, form fragment, or this module's storage.
  const call=async(action,payload)=>{
    const s=current();
    if(!s||cancellation.signal.aborted){retire();return {ok:false,error:'請回 2BL 後台登入'};}
    if(!commands.has(action))return {ok:false,error:'不支援此操作'};
    const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',
      redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([cancellation.signal,AbortSignal.timeout(20000)]),
      body:JSON.stringify({action,email:s.email,token:s.token,payload})});
    if(!current()||cancellation.signal.aborted){retire();return {ok:false,error:'請回 2BL 後台登入'};}
    if(res.status===401||res.status===403){
      root.querySelector('main')?.remove();
      status('目前無法使用店家管理。請返回設定確認管理權限。');
      return {ok:false,error:'沒有店家管理權限'};
    }
    const data=await res.json();
    return data&&typeof data==='object'?data:{ok:false,error:'目前無法讀取店家資料'};
  };
  // Fetch only the known, version-controlled same-origin markup. Imported
  // controls are wired with the existing module, not inline handlers.
  const load=async()=>{
    try{
      const page=await fetch(new URL('./index.html',import.meta.url),options);
      if(!page.ok)throw new Error();
      const parsed=new DOMParser().parseFromString(await page.text(),'text/html');
      const main=parsed.querySelector('main[data-store-admin]');
      if(!main||main.querySelector('script,iframe,object,embed,link,base,meta,style')||
         [...main.querySelectorAll('*')].some(el=>[...el.attributes].some(a=>/^on/i.test(a.name))))throw new Error();
      if(!current()||cancellation.signal.aborted){retire();return;}
      const css=document.createElement('link');css.rel='stylesheet';css.href=new URL('./store-admin.css',import.meta.url).href;
      const view=document.importNode(main,true);
      loading.hidden=true;root.append(css,view);
      await mountStoreAdmin(view,{call});
    }catch{if(!cancellation.signal.aborted)status('暫時無法載入店家管理，請關閉後重試。');}
  };
  void load();
  return {close:retire,isOpen:()=>dialog.open};
}
