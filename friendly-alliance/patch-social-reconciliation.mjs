// Exact reviewed social.html only; additive UI, no schedule or publication.
import {createHash} from 'node:crypto';
export const reviewedSocialBlob='0d5cd00119874be3fe561d6ff1f09063b4999965';
const anchor="async function loadCalendar(){";
const addition=`let socialReconcileDialog=null,socialReconcileRequest=null;
function sameSocialReconcileSession(session,tenant){
 const latest=readSession();
 return !!session&&!!latest&&State.session===session&&State.tenant===tenant&&latest.email===session.email&&latest.token===session.token&&(latest.tenantId||sessionStorage.getItem(TENANT_KEY)||'tuibile')===tenant;
}
function showSocialReconciliation(id){
 const session=State.session,tenant=State.tenant;
 if(!/^[A-Za-z0-9_-]{1,120}$/.test(id)||!sameSocialReconcileSession(session,tenant))return;
 socialReconcileRequest?.abort();socialReconcileDialog?.close();
 const controller=new AbortController();socialReconcileRequest=controller;
 const dialog=document.createElement('dialog');socialReconcileDialog=dialog;
 dialog.setAttribute('aria-label','社群發布紀錄核對');
 dialog.style.cssText='width:min(92vw,560px);max-height:85vh;overflow:auto;border:1px solid #d6ddd8;border-radius:12px;padding:18px;box-sizing:border-box;color:var(--ink,#26352b);';
 const title=document.createElement('h2');title.textContent='社群發布紀錄核對';dialog.append(title);
 const note=document.createElement('p');note.textContent='僅查詢本系統的發布紀錄，不會發文、重新排程或變更資料。未記錄不等於沒有發文，請到原平台人工確認。';dialog.append(note);
 const status=document.createElement('p');status.setAttribute('role','status');status.textContent='查詢中…';dialog.append(status);
 const list=document.createElement('div');dialog.append(list);
 const close=document.createElement('button');close.className='btn secondary';close.textContent='關閉';close.type='button';close.onclick=()=>dialog.close();dialog.append(close);
 const verifySession=()=>{if(!sameSocialReconcileSession(session,tenant)){controller.abort();list.replaceChildren();dialog.close();}};
 const timer=setTimeout(()=>{status.textContent='核對逾時，請關閉後重新查詢；不要依此重試。';controller.abort();},15000);
 window.addEventListener('storage',verifySession);
 document.addEventListener('visibilitychange',verifySession);
 dialog.addEventListener('close',()=>{clearTimeout(timer);controller.abort();list.replaceChildren();window.removeEventListener('storage',verifySession);document.removeEventListener('visibilitychange',verifySession);dialog.remove();if(socialReconcileDialog===dialog)socialReconcileDialog=null;},{once:true});
 document.body.append(dialog);dialog.showModal();
 fetch(API+'/friendly-alliance/social-reconcile',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',signal:controller.signal,body:JSON.stringify({tenant,email:session.email,token:session.token,postId:id})}).then(async response=>{
  const data=await response.json();if(!response.ok||data.ok!==true||data.postId!==id||!Array.isArray(data.rows))throw Error('無法核對發布紀錄');
  verifySession();if(controller.signal.aborted||!dialog.open)return;
  status.textContent=data.requiresManualCheck?'有紀錄需要人工確認；不要直接重試。':'本系統已有各平台發布成功紀錄，仍可到原平台核對。';
  const labels={facebook:'Facebook',instagram:'Instagram',threads:'Threads'},states={published:'本系統記錄已發布',processing:'處理中／待核對',unknown:'遠端結果未知',failed:'本系統記錄失敗',not_recorded:'沒有本系統發布紀錄'};
  for(const row of data.rows){
   const card=document.createElement('section');card.className='card';card.style.overflowWrap='anywhere';
   const h=document.createElement('h3');h.textContent=(labels[row.platform]||'未知平台')+(row.requested?'':'（舊紀錄）');card.append(h);
   for(const value of [states[row.status]||'未知狀態','嘗試次數：'+row.attemptCount,row.remoteId?'遠端識別碼：'+row.remoteId:'',row.startedAt?'開始：'+new Date(row.startedAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'',row.completedAt?'結束：'+new Date(row.completedAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):''].filter(Boolean)){const p=document.createElement('p');p.textContent=value;card.append(p);}
   list.append(card);
  }
 }).catch(()=>{verifySession();if(!controller.signal.aborted&&dialog.open)status.textContent='無法核對發布紀錄，請重新查詢；不要依此重試。';}).finally(()=>clearTimeout(timer));
}
$('calendarBody').addEventListener('click',event=>{const button=event.target.closest('button[data-social-reconcile]');if(button)showSocialReconciliation(button.dataset.socialReconcile);});
`;
export function patchSocialReconciliation(source){
 const blob=createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
 if(blob!==reviewedSocialBlob)throw Error('Social page differs from reviewed main');
 const buttonAnchor="+'</div></div>').join('')+'</div></div>').join('')}";
 const lines=source.split('\n');const i=lines.findIndex(x=>x.startsWith('function renderCalendar(rows)'));
 if(i<0||lines[i].split(buttonAnchor).length!==2||source.split(anchor).length!==2)throw Error('Social calendar anchor mismatch');
 const button="+(r.status==='failed'||r.status==='publishing'||r.status==='published'?'<button type=\"button\" class=\"btn secondary small\" data-social-reconcile=\"'+safe(r.id)+'\">核對發布紀錄</button>':'')";
 lines[i]=lines[i].replace(buttonAnchor,()=>button+buttonAnchor);
 return lines.join('\n').replace(anchor,()=>addition+anchor);
}
