const h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const req=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>200)throw Error('缺少'+n);return v;};
const roleNames={registrant:'報名本人',solo:'單人組',duo1:'選手1',duo2:'選手2','duo-1':'選手1','duo-2':'選手2',talent:'達人秀',debut:'亮相秀',photographer:'攝影師',participant:'參與者',member:'本人',guardian:'法定代理人'};
const rosterCSS=`
@page{size:A4 portrait;margin:12mm}
*{box-sizing:border-box}
html{font-family:"Noto Sans CJK TC","Microsoft JhengHei","PingFang TC",sans-serif;color:#17202c}
body{font-size:10.5pt;line-height:1.25;margin:0}
.sheet{break-before:page;page-break-before:always}
.sheet:first-child{break-before:auto;page-break-before:auto}
h1{font-size:17pt;margin:0 0 2mm;text-align:center}
.intro{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2mm;margin:0 0 2mm}
.note{font-size:9pt;margin:1.5mm 0 3mm}
table{border-collapse:collapse;width:100%;table-layout:fixed}
th,td{border:1px solid #475569;text-align:left;padding:1.8mm;overflow-wrap:anywhere}
th{background:#edf1f5;font-weight:700;text-align:center}
td{height:12.8mm;vertical-align:middle}
td.tick{text-align:center;font-size:19pt;line-height:1}
td.index{text-align:center}
td.group-id{font-weight:700;background:#f7f8fa}
tr.group-start:not(:first-child)>td{border-top:1.5px solid #475569}
td small{font-size:8pt;color:#354556;display:block}
td.sign{padding:0}
.check{display:inline-block;width:5mm;height:5mm;border:1px solid #111;text-align:center;line-height:4.3mm;font-size:15pt;color:#111}
.footer{font-size:9pt;margin-top:3mm;display:flex;justify-content:space-between;gap:3mm}
@media screen{body{background:#fff;max-width:210mm;margin:5mm auto;padding:12mm}.sheet{margin-bottom:15mm}}
`;
const mark=(yes,label)=>'<span class="check" aria-label="'+h(label)+(yes?'已完成':'未完成')+'">'+(yes?'✓':'')+'</span>';
const dateKey=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw Error('請選擇有效活動日期');return v;};
export function buildAttendanceRosterHtml(records,{tenant,sessionId,sessionName,activityDate,printedAt}){
 req(sessionId,'場次');req(sessionName,'場次名稱');dateKey(activityDate);
 if(!Array.isArray(records)||records.length>10000)throw Error('簽到名單格式錯誤或筆數過多');
 if(!records.length)throw Error('本場尚無可列印報名資料');
 const ids=new Set();
 const data=records.map((r,i)=>{
  if(r.tenant!==tenant||r.sessionId!==sessionId||r.activityDate!==activityDate||typeof r.checkedIn!=='boolean'||!['signed','unsigned','paper'].includes(r.agreementState))throw Error('資料並非同一場次或狀態無效');
  const rawId=req(r.registrationId,'編號'),reg=typeof r.registrationNumber==='string'&&r.registrationNumber.trim()?req(r.registrationNumber,'報名編號'):rawId,role=req(r.role,'角色');
  const c=r.duoRepresentativeConsent,rep=sessionId==='SES_46f5567c897d42a181d6'&&/^REG-COSER-[0-9a-f]{32}-duo$/i.test(rawId)&&['duo-1','duo-2'].includes(role)&&c?.version==='duo-representative-v1-20261231'&&c.accepted===true&&typeof c.acceptedAt==='string'&&Number.isFinite(Date.parse(c.acceptedAt));
  const blank=rep&&role==='duo-2'&&(r.onsiteParticipantPending===true||r.onsiteParticipantSlot===true)&&r.signer?.label===null&&r.agreementState==='unsigned';
  if(rep&&(r.agreementState!=='unsigned'||role==='duo-2'&&!blank||role==='duo-1'&&(r.onsiteParticipantPending===true||r.onsiteParticipantSlot===true)))throw Error('代表人報名與現場隊友欄位不一致，無法列印');
  if(!rep&&(r.onsiteParticipantPending===true||r.onsiteParticipantSlot===true))throw Error('隊友資料未經確認，無法列印');
  const name=blank?'':req(r.signer?.label,'報名人姓名');
  const key=rawId+'\0'+role;if(ids.has(key))throw Error('報名人重複');ids.add(key);
  return {rawId,providedNo:typeof r.registrationNumber==='string'&&r.registrationNumber.trim()?reg:null,reg,roleKey:role,role:blank?'隊友（現場填寫）':rep&&role==='duo-1'?'代表人':roleNames[role]||'參與者',name,representativeConsent:rep&&role==='duo-1',physicalOnly:blank,consentAt:rep?c.acceptedAt:null,checkedIn:r.checkedIn,signed:r.agreementState==='signed',paper:r.agreementState==='paper',paperRequiredReason:['guardian','identity-unverified','shared-contact'].includes(r.paperRequiredReason)?r.paperRequiredReason:null};
 });
 // Preserve one team/registration block. Never split a team across pages.
 const grouped=new Map();
 for(const r of data){const coser=sessionId==='SES_46f5567c897d42a181d6';const kind=coser?(['duo-1','duo-2'].includes(r.roleKey)?'duo':r.roleKey):'';const groupKey=r.rawId+(kind?'\0'+kind:'');let g=grouped.get(groupKey);if(!g){g={index:grouped.size+1,id:r.rawId,number:null,people:[],kind};grouped.set(groupKey,g);}
  if(r.providedNo){if(g.number&&g.number!==r.providedNo)throw Error('同一筆報名出現不同編號');g.number=r.providedNo;}
  g.people.push(r);
 }
 const chunks=[];let current=[],rowsInPage=0;
 for(const g of grouped.values()){
  if(g.kind==='duo'&&(g.people.length!==2||!g.people.some(x=>x.roleKey==='duo-1')||!g.people.some(x=>x.roleKey==='duo-2')))throw Error('雙人組資料不完整，無法列印。');
  if(g.kind==='duo'&&g.people.some(x=>x.consentAt)&&(!g.people.every(x=>x.consentAt===g.people[0].consentAt)||!g.people.some(x=>x.representativeConsent)||!g.people.some(x=>x.physicalOnly)))throw Error('雙人代表報名資料不一致，無法列印。');
  if(g.people.length>15)throw Error('單筆報名人數超過單頁上限，請核對人員');
  if(rowsInPage+g.people.length>15){chunks.push(current);current=[];rowsInPage=0;}
  current.push(g);rowsInPage+=g.people.length;
 }
 if(current.length)chunks.push(current);
 const count=chunks.length;
 const at=new Intl.DateTimeFormat('zh-TW',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Taipei'}).format(new Date(printedAt??Date.now()));
 let sheets=[];
 for(let n=0;n<count;n++){
  const body=chunks[n].map(g=>g.people.map((r,i)=>'<tr'+(i===0?' class="group-start"':'')+'>'+(
   i===0?'<td class="index" rowspan="'+g.people.length+'">'+g.index+'</td><td class="group-id" rowspan="'+g.people.length+'">'+h(g.number||g.id)+(g.people.length>1?'<small>同組 '+g.people.length+' 人</small>':'')+'</td>':''
  )+'<td>'+h(r.name)+(r.physicalOnly?'<div style="min-height:4mm" aria-label="姓名由本人現場填寫"></div>':'')+'<small>'+h(r.role)+'</small></td><td class="tick">'+mark(r.checkedIn,'報到')+'</td><td class="tick">'+mark(r.signed,'合約')+(r.representativeConsent?'<small>代表已勾同意（非電子簽署）</small>':r.physicalOnly?'<small>本人現場確認</small>':r.paperRequiredReason==='guardian'?'<small>需家長同意／紙本待核</small>':r.paperRequiredReason==='identity-unverified'?'<small>身分待核／紙本待核</small>':r.paperRequiredReason==='shared-contact'?'<small>共用聯絡方式／紙本待核</small>':r.paper?'<small>紙本待核</small>':'')+'</td><td class="sign"></td></tr>').join('')).join('');
  sheets.push('<section class="sheet"><h1>活動報到簽到表</h1><div class="intro"><strong>'+h(sessionName)+'</strong><span>共 '+grouped.size+' 筆／'+data.length+' 人</span></div><div class="intro"><span>報到日期：'+h(activityDate)+'</span><span>列印時間：'+h(at)+'</span></div><p class="note">已核實之本日報到及電子合約由系統預先勾選；未勾選含尚未完成或舊件待核對。紙本待核請現場確認。代表人勾選同意不是電子簽署；雙人組隊友姓名及本人親簽欄留現場填寫。</p><table><colgroup><col style="width:7%"><col style="width:24%"><col style="width:22%"><col style="width:12%"><col style="width:13%"><col style="width:22%"></colgroup><thead><tr><th>序</th><th>報名編號</th><th>姓名</th><th>已報到</th><th>已簽合約</th><th>本人親簽</th></tr></thead><tbody>'+body+'</tbody></table><div class="footer"><span>現場核對人員：_________________</span><span>第 '+(n+1)+'／'+count+' 頁</span></div></section>');
 }
 return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>活動報到簽到表</title><style>'+rosterCSS+'</style></head><body>'+sheets.join('')+'</body></html>';
}
export async function loadAttendanceRoster(api,{tenant,sessionId,sessionName,activityDate}){
 req(tenant,'主辦');req(sessionId,'場次');dateKey(activityDate);let cursor=null;const seen=new Set(),rows=[];
 do{
  const r=await api('agreementSigningOnsiteRoster',{tenant,sessionId,activityDate,cursor,limit:100});
  if(r?.ok!==true||!Array.isArray(r.rows)||r.rows.length>100)throw Error('未能完整取得本場簽到名單');
  if(r.complete!==true||Number(r.dateUnconfirmedCount)>0||(sessionId==='SES_46f5567c897d42a181d6'&&r.dateUnconfirmedCount!==0))throw Error('尚有 '+(Number.isInteger(r.dateUnconfirmedCount)?r.dateUnconfirmedCount:'未確認')+' 筆報名日期未完成確認，不能列印完整簽到表。請先確認日期。');
  rows.push(...r.rows);
  cursor=r.nextCursor??null;
  if(cursor!==null){if(typeof cursor!=='string'||!cursor||seen.has(cursor))throw Error('名單分頁異常');seen.add(cursor);}
  if(rows.length>10000||seen.size>10000)throw Error('簽到名單過多，請分場次');
 }while(cursor!==null);
 return buildAttendanceRosterHtml(rows,{tenant,sessionId,sessionName,activityDate});
}

export function attendanceAllowed(context,sessionId){
 const role=context?.role,auth=context?.authorization;
 return typeof sessionId==='string'&&!!sessionId&&!!context?.email&&!!context?.token&&auth?.role===role&&
 ['platform_super_admin','organizer_owner','organizer_admin','onsite_staff','session_coordinator'].includes(role)&&
 (auth.capabilities?.canManageRegistrations===true||auth.capabilities?.canManageOnsite===true)&&
 (auth.allowedSessionIds===null||auth.allowedSessionIds?.includes(sessionId));
}
const sameAuth=(a,b,sid)=>attendanceAllowed(b,sid)&&a.tenant===b.tenant&&a.email===b.email&&a.token===b.token&&a.role===b.role&&a.authorization===b.authorization;
const printBusy=new Set();
export async function printAttendanceSheet({win,endpoint,getAuth,sessionId,sessionName,activityDate}){
 if(!win)throw Error('請允許此網站開啟列印視窗');
 const auth=getAuth();
 if(!attendanceAllowed(auth,sessionId))throw Error('目前沒有這個場次的列印權限');
 dateKey(activityDate);
 const lock=auth.tenant+'\0'+sessionId+'\0'+activityDate;if(printBusy.has(lock))throw Error('此日簽到表正在準備中，請勿重複操作');printBusy.add(lock);
 try{
 const api=async(action,details)=>{
  if(!sameAuth(auth,getAuth(),sessionId))throw Error('目前權限已變更，未列印');
  const url=new URL(endpoint);url.searchParams.set('action',action);
  const r=await fetch(url,{method:'POST',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({...details,action,tenant:auth.tenant,sessionId,email:auth.email,token:auth.token})});
  const j=await r.json().catch(()=>null);
  if(!r.ok||j?.ok!==true)throw Error(j?.error||'無法取得此場次的簽到名單');
  if(!sameAuth(auth,getAuth(),sessionId))throw Error('目前權限已變更，未列印');
  return j;
 };
 const a=await api('agreementSigningAdminAvailability',{activityDate});
 if(a.agreementSigningRosterAvailable!==true)throw Error('本場簽到表尚未開放，或你沒有列印權限');
 const body=await loadAttendanceRoster(api,{tenant:auth.tenant,sessionId,sessionName,activityDate});
 if(!sameAuth(auth,getAuth(),sessionId)||win.closed)throw Error('權限已變更或列印視窗已關閉');
 win.opener=null;win.document.open();win.document.write(body);win.document.close();win.focus();win.print();
 }finally{printBusy.delete(lock);}
}

export async function chooseAttendanceDate({endpoint,getAuth,sessionId,sessionName,notify,onChoose}){
 const auth=getAuth();
 if(!attendanceAllowed(auth,sessionId))throw Error('目前沒有這個場次的列印權限');
 const u=new URL(endpoint);u.searchParams.set('action','agreementSigningAdminAvailability');
 const r=await fetch(u,{method:'POST',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'agreementSigningAdminAvailability',tenant:auth.tenant,sessionId,email:auth.email,token:auth.token})});
 const a=await r.json().catch(()=>null);
 if(!r.ok||a?.ok!==true||a.agreementSigningRosterAvailable!==true||!sameAuth(auth,getAuth(),sessionId))throw Error('本場簽到表尚未開放，或你沒有列印權限');
 const days=Array.isArray(a.activityDates)?[...new Set(a.activityDates.map(dateKey))].sort():[];
 if(!days.length)throw Error('此場沒有已核實活動日期，不能從報名意願推算');
 const d=document.createElement('dialog');d.setAttribute('aria-label','選擇簽到日期');d.style.cssText='width:min(30rem,calc(100% - 24px));border:1px solid #bbb;border-radius:12px;padding:18px';
 const h=document.createElement('h2');h.textContent=sessionName+'｜列印簽到表';d.append(h);
 const p=document.createElement('p');p.textContent='請選擇要列印的活動日期';d.append(p);
 for(const day of days){const b=document.createElement('button');b.type='button';b.className='btn secondary';b.textContent='列印 '+day;b.style.cssText='display:block;width:100%;margin:8px 0';b.onclick=()=>{if(!sameAuth(auth,getAuth(),sessionId)){notify('權限已變更，請重新開啟');d.close();return;}d.close();onChoose(day);};d.append(b);}
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';cancel.className='btn secondary';cancel.onclick=()=>d.close();d.append(cancel);
 d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();
}
