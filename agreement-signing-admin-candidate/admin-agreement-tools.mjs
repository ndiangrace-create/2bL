import {loadOnsiteRoster} from './onsite-roster-print.mjs';
import {loadSignedBatch} from './compact-contract-print.mjs';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=(x)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
export function createAdminAgreementActions({api,getTenant,getSession,getDays,getDefaultDay,openPanel,notify,openWindow=()=>window.open('','_blank')}){
 const currentContext=(id)=>{
  const session=getSession(id),tenant=getTenant();
  if(!session||!tenant)throw Error('找不到目前場次');
  const sessionName=String(session.name||session.title||'').trim();
  const days=[...new Set(getDays(session).filter(date))].sort();
  if(!sessionName)throw Error('缺少活動名稱');
  return {sessionId:String(id),tenant,sessionName,days};
 };
 const begin=()=>{const w=openWindow();if(!w)throw Error('請允許此網站開啟列印視窗');w.opener=null;w.document.open();w.document.write('<!doctype html><meta charset="utf-8"><title>正在準備列印</title><p>正在讀取本場已驗證資料，請稍候…</p>');w.document.close();return w;};
 const render=(win,html)=>{if(win.closed)throw Error('列印視窗已關閉');win.document.open();win.document.write(html);win.document.close();return win;};
 let busy=new Set();
 async function exportRoster(id,activityDate){
  let win;const k='roster:'+id+':'+activityDate;
  if(busy.has(k))return;
  busy.add(k);
  try{
   const c=currentContext(id);
   if(!date(activityDate)||!c.days.includes(activityDate))throw Error('請選擇本場有效活動日期');
   win=begin();
   const a=await api('agreementSigningAdminAvailability',{tenant:c.tenant,sessionId:c.sessionId,activityDate});
   if(a?.ok!==true||a.agreementSigningRosterAvailable!==true)throw Error('此場簽到表尚未開放，或你沒有此場列印權限');
   const body=await loadOnsiteRoster(api,{...c,activityDate});
   if(getTenant()!==c.tenant)throw Error('主辦已切換，請重新列印本場名單');
   render(win,body);win.focus();win.print();
  }catch(e){
   if(win&&!win.closed)win.close();
   notify(e instanceof Error?e.message:'無法完成簽到表列印');
  }finally{busy.delete(k);}
 }
 function openRoster(id){
  try{
   const c=currentContext(id);
   if(!c.days.length)throw Error('本場沒有已設定活動日期');
   if(c.days.length===1){void exportRoster(id,c.days[0]);return;}
   const defaultDay=getDefaultDay(getSession(id));
   const options=c.days.map(x=>'<option value="'+esc(x)+'"'+(x===defaultDay?' selected':'')+'>'+esc(x)+'</option>').join('');
   openPanel({title:'列印簽到表',sub:c.sessionName,html:'<label>活動日期 <select id="rbRosterDate">'+options+'</select></label><p>由系統帶入此日應報到名單與已完成合約狀態。</p>',onPrint:()=>exportRoster(id,document.getElementById('rbRosterDate')?.value||'')});
  }catch(e){notify(e.message);}
 }
 async function printSigned(id,proofIds){
  let win;const k='signed:'+id;
  if(busy.has(k))return;busy.add(k);
  try{
   const c=currentContext(id);win=begin();
   const a=await api('agreementSigningAdminAvailability',{tenant:c.tenant,sessionId:c.sessionId});
   if(a?.ok!==true||a.agreementSigningAdminExportAvailable!==true)throw Error('此場未開放已簽合約下載，或你沒有完整合約權限');
   const body=await loadSignedBatch(api,c.tenant,c.sessionId,proofIds);
   if(getTenant()!==c.tenant)throw Error('主辦已切換，請重新下載本場合約');
   render(win,body);win.focus();win.print();
  }catch(e){if(win&&!win.closed)win.close();notify(e.message);}
  finally{busy.delete(k);}
 }
 return {openRoster,exportRoster,printSigned};
}
