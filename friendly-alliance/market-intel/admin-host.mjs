import {mountMarketAdmin} from './admin.mjs?v=20261222-write-close-guard';
const origin='https://2b-love.com',tenant='tuibile';
const endpoint='https://2bl-v7.ndiangrace.workers.dev/market-intel/';
const routes=new Set(['preview','stage','inbox','review','own-location-read','own-location-review']);
export async function openMarketAdminDialog({getSession,getSessions}){
 const original=getSession();
 if(location.origin!==origin||original?.tenantId!==tenant||!original.email||!original.token)return;
 const dialog=document.createElement('dialog');
 dialog.setAttribute('aria-label','全台市集情報管理');
 dialog.style.cssText='width:min(52rem,calc(100% - 24px));max-width:none;max-height:calc(100dvh - 24px);border:1px solid #bbcabc;border-radius:10px;padding:0;overflow:auto;background:#fff;color:#1d3029';
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'});
 const close=document.createElement('button');close.type='button';close.textContent='返回系統設定';
 close.style.cssText='display:block;margin:12px 14px 0 auto;min-height:44px;padding:8px 12px;font:inherit';
 const info=document.createElement('p');info.setAttribute('role','status');info.style.margin='12px 16px';
 const view=document.createElement('main');view.className='market-admin';view.style.padding='12px';
 const css=document.createElement('link');css.rel='stylesheet';css.href=new URL('./admin.css',import.meta.url).href;
 const cancellation=new AbortController();
 let closeGuard=()=>null,unloadAttached=false;
 function warnUnload(e){if(closeGuard()){e.preventDefault();e.returnValue=true;}}
 function clearUnload(){if(unloadAttached){window.removeEventListener('beforeunload',warnUnload);unloadAttached=false;}}
 function updateGuard(fn){closeGuard=fn;if(cancellation.signal.aborted||!closeGuard()){clearUnload();return;}if(!unloadAttached){window.addEventListener('beforeunload',warnUnload);unloadAttached=true;}}
 function retire(){
  if(!dialog.isConnected)return;
  cancellation.abort();clearUnload();root.replaceChildren();if(dialog.open)dialog.close();dialog.remove();
 }
 function requestClose(){
  const state=closeGuard();
  if(state==='busy'){info.textContent='正在處理資料，請等本次操作結束，再下載備份或返回設定。';return;}
  if(state&&!window.confirm(state==='uncertain'?'送件結果尚未確認。建議先下載備份以便重送原批。確定放棄本頁進度並離開？':'本頁仍有未完成草稿或剩餘批次。請先下載備份。確定放棄本頁進度並離開？'))return;
  retire();
 }
 close.onclick=requestClose;dialog.addEventListener('close',retire,{once:true});
 dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose();});
 const current=()=>{const s=getSession();return s?.tenantId===tenant&&s.email===original.email&&s.token===original.token?s:null;};
 const call=async(route,payload)=>{
  const session=current();
  if(!session||cancellation.signal.aborted){retire();return {ok:false,error:'請回 2BL 後台登入'};}
  if(!routes.has(route)||!payload||typeof payload!=='object'||Array.isArray(payload))return {ok:false,error:'不支援此操作'};
  const response=await fetch(endpoint+route,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
   signal:AbortSignal.any([cancellation.signal,AbortSignal.timeout(route==='preview'?90000:20000)]),
   body:JSON.stringify({...payload,_tenantId:tenant,email:session.email,token:session.token})});
  if(!current()||cancellation.signal.aborted){retire();return {ok:false,error:'請回 2BL 後台登入'};}
  if(response.status===401||response.status===403){
   cancellation.abort();clearUnload();closeGuard=()=>null;view.remove();info.textContent='目前無法使用市集情報管理。請返回設定確認管理權限。';
   return {ok:false,error:'沒有市集情報管理權限'};
  }
  const data=await response.json();
  if(!data||typeof data!=='object'||Array.isArray(data)||(!response.ok&&data.ok===true))return {ok:false,error:'無法確認服務回應'};
  return data;
 };
 root.append(css,close,info,view);dialog.append(host);document.body.append(dialog);dialog.showModal();
 void mountMarketAdmin(view,{call,registerCloseGuard:updateGuard,getSessions:async()=>{if(!current()||cancellation.signal.aborted)return [];const rows=typeof getSessions==='function'?await getSessions():[];if(!current()||cancellation.signal.aborted){retire();return [];}return rows;}}).catch(()=>{if(!cancellation.signal.aborted)info.textContent='暫時無法載入市集情報管理'});
 return {close:retire,isOpen:()=>dialog.open};
}
