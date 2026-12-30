/* Isolated standalone onsite exact-date Coser check-in. No passcode or owner-only access expansion. */
(function(){
 const SID='SES_46f5567c897d42a181d6';
 const names=Object.freeze({solo:'全國賽單人組',duo:'全國賽雙人組（同組兩位）',talent:'達人秀',debut:'亮相秀',photographer:'官方攝影師'});
 const roleNames=Object.freeze({'duo-1':'選手 1','duo-2':'選手 2',solo:'單人組',talent:'達人秀',debut:'亮相秀',photographer:'攝影師'});
 const states={signed:'已完成電子合約',unsigned:'尚未簽署',paper:'紙本待核'};
 const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
 const kindOf=role=>['duo-1','duo-2'].includes(role)?'duo':role;
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(label,cls='secondary')=>{const b=el('button',label,cls);b.type='button';return b;};
 const enabled=()=>window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED===true&&window.RB_AGREEMENT_SIGNING_COSER_DATE_OPS_ENABLED===true;
 const localAllowed=()=>{const a=me?.authorization,role=me?.normalized_role||me?.role;return enabled()&&TENANT==='tuibile'&&!passcode&&!!token&&!!email&&['platform_super_admin','organizer_owner','session_coordinator','onsite_staff'].includes(role)&&a&&(a.allowedSessionIds===null||Array.isArray(a.allowedSessionIds)&&a.allowedSessionIds.includes(SID))&&(a.capabilities?.canManageOnsite===true||a.role==='session_coordinator');};
 let dialog;
 const msg=code=>({'door-verification-required':'請先使用既有 Coser 身分核對入口，完成本人入場驗證，再報到。','date-not-assigned':'此人尚未安排這個活動日期。','not-accepted':'此筆已非錄取狀態。','invalid-date':'活動日期未核定或已變更。',unavailable:'你目前沒有本場、本日操作權限，或服務尚未開放。'})[code]||'尚未確認操作成功，請重新讀取本日名單。';
 async function api(action,body,c){
  if(!c.current())throw Error(msg('unavailable'));
  const r=await fetch(API+'?action='+encodeURIComponent(action),{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({action,...body,tenant:TENANT,sessionId:SID,email:c.email,token:c.token})});
  const j=await r.json().catch(()=>null);
  if(!r.ok||j?.ok!==true)throw Error(msg(j?.code));
  return j;
 }
 function validRosterRow(x,c,d){return x&&UUID.test(x.registrationId||'')&&x.sessionId===SID&&x.activityDate===d&&Object.hasOwn(roleNames,x.role)&&typeof x.registrationNumber==='string'&&/^\d{1,10}$/.test(x.registrationNumber)&&typeof x.signer?.label==='string'&&x.signer.label.trim()&&x.signer.label.length<=160&&typeof x.checkedIn==='boolean'&&Object.hasOwn(states,x.agreementState);}
 async function readRoster(c,d){
  let cursor=null,rows=[],pending=null,seen=new Set(),seenCursor=new Set();
  do{
   const r=await api('agreementSigningOnsiteRoster',{activityDate:d,cursor,limit:100},c);
   if(typeof r.complete!=='boolean'||!Number.isInteger(r.dateUnconfirmedCount)||r.dateUnconfirmedCount<0||r.complete!==(r.dateUnconfirmedCount===0)||!Array.isArray(r.records)||r.records.length>100||!r.records.every(x=>validRosterRow(x,c,d)))throw Error(msg('unavailable'));
   if(pending!==null&&pending!==r.dateUnconfirmedCount)throw Error('日期安排已變動，請重新讀取。');pending=r.dateUnconfirmedCount;
   for(const x of r.records){const k=x.registrationId+'|'+x.role;if(seen.has(k))throw Error('名單重複。');seen.add(k);rows.push(x);}
   cursor=r.nextCursor??null;if(cursor!==null){if(!/^[a-f0-9]{64}$/.test(cursor)||seenCursor.has(cursor)||!r.records.length)throw Error('名單分頁異常');seenCursor.add(cursor);}
   if(rows.length>10000||seenCursor.size>100)throw Error('名單過多。');
  }while(cursor!==null);
  const groups=new Map();
  for(const x of rows){const kind=kindOf(x.role),key=x.registrationId+'|'+kind,g=groups.get(key)||[];g.push(x);groups.set(key,g);}
  for(const g of groups.values())if(kindOf(g[0].role)==='duo'&&(g.length!==2||new Set(g.map(x=>x.role)).size!==2||g[0].registrationNumber!==g[1].registrationNumber))throw Error('雙人組資料不完整，請重新讀取。');
  return {groups,pending};
 }
 function open(){
  if(!localAllowed()||dialog?.open)return;
  const snapshotToken=token,snapshotEmail=email,auth=me;
  const d=dialog=el('dialog');d.id='rb-onsite-coser-date';d.style.cssText='width:min(58rem,calc(100vw - 20px));max-height:90vh;border:1px solid #aab6a9;border-radius:12px;padding:15px;overflow:auto;box-sizing:border-box';
  const close=button('返回現場入口');close.onclick=()=>d.close();
  const s=sessions.find(x=>String(x.id)===SID),days=[...new Set(onsiteSessionDays(s).filter(date))].sort();
  const selector=el(days.length?'select':'input');selector.setAttribute('aria-label','活動日期');selector.dataset.rbOnsiteDate='';
  if(days.length){const blank=el('option','選擇活動日期');blank.value='';selector.append(blank);for(const day of days){const o=el('option',day);o.value=day;selector.append(o);}}
  else selector.type='date';
  const load=button('讀取本日名單'),box=el('section');
  d.append(close,el('h2','幻日祭｜每日個別報到'),el('p','先透過原「幻日祭 Coser 現場報到」核對入場身分，再於此頁按實際參與日期逐人報到。雙人組各有自己的報到和合約狀態。'),selector,load,box);
  document.body.append(d);d.addEventListener('close',()=>{d.replaceChildren();d.remove();if(dialog===d)dialog=null;},{once:true});d.showModal();
  let serial=0;
  const c={token:snapshotToken,email:snapshotEmail,current:()=>dialog===d&&d.open&&d.isConnected&&localAllowed()&&token===snapshotToken&&email===snapshotEmail&&me===auth};
  async function render(){
   const day=selector.value,n=++serial,valid=()=>c.current()&&n===serial&&selector.value===day;
   if(!date(day)||(days.length&&!days.includes(day))){box.replaceChildren(el('p','請先選擇活動日期。'));return;}
   box.replaceChildren(el('p','讀取本日名單…'));
   try{
    const a=await api('agreementSigningAdminAvailability',{activityDate:day},c);if(!valid())return;
    if(a.agreementSigningCoserDateArrivalAvailable!==true||a.agreementSigningRosterAvailable!==true)throw Error(msg('unavailable'));
    const {groups,pending}=await readRoster(c,day);if(!valid())return;
    box.replaceChildren();const note=el('p',pending?'尚有 '+pending+' 筆報名日期待確認。以下僅已安排名單，並非完整簽到表。':'本場日期已確認；以下為 '+day+' 名單。');note.dataset.rbOnsiteCompleteness=pending?'partial':'complete';box.append(note);
    if(!groups.size)box.append(el('p','本日目前沒有已安排的參與者。'));
    for(const g of groups.values()){
     g.sort((a,b)=>a.role.localeCompare(b.role));const first=g[0],kind=kindOf(first.role),card=el('article',null,'card');card.dataset.rbOnsiteReceipt=first.registrationId;card.dataset.rbOnsiteKind=kind;card.append(el('h3','報名編號 '+first.registrationNumber+'｜'+names[kind]));
     for(const x of g){
      const row=el('div');row.dataset.rbOnsiteRole=x.role;row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 0';
      const label=el('div');label.append(el('b',x.signer.label+'｜'+roleNames[x.role]),el('div','合約：'+states[x.agreementState]+'；'+(x.checkedIn?'已報到':'未報到'),'sub'));
      const b=button(x.checkedIn?'取消本日報到':'確認本日報到'),status=el('p',null,'sub');status.setAttribute('role','status');row.append(label,b,status);card.append(row);
      b.onclick=async()=>{
       if(!valid()||b.disabled)return;
       if(x.signer.label==='（姓名待核）'&&!x.checkedIn){status.textContent='姓名尚待核對；請先使用原身分核對入口，重新讀取後再報到。';return;}
       if(!confirm('確認'+(x.checkedIn?'取消':'完成')+' '+day+' '+roleNames[x.role]+' '+x.signer.label+' 的報到？')||!valid())return;
       b.disabled=true;status.textContent='儲存中…';
       try{const r=await api('agreementSigningCoserDateArrival',{activityDate:day,receipt:x.registrationId,kind,role:x.role,checked:!x.checkedIn},c);if(!valid())return;if(r.checkedIn!==!x.checkedIn)throw Error(msg('unavailable'));await render();}
       catch(e){if(valid()){status.textContent=e.message||msg('unavailable');b.disabled=false;}}
      };
     }box.append(card);
    }
   }catch(e){if(valid())box.replaceChildren(el('p',e.message||msg('unavailable')));}
  }
  load.onclick=()=>void render();selector.onchange=()=>{serial++;box.replaceChildren();};
 }
 window.rbInstallOnsiteDate=()=>{
  const grid=$('sessionsList');if(!grid)return;let b=$('rb-onsite-coser-date-open');
  if(!localAllowed()){b?.remove();if(dialog?.open)dialog.close();return;}
  if(!b){b=button('幻日祭｜每日個別報到');b.id='rb-onsite-coser-date-open';b.onclick=open;grid.before(b);}
 };
})();
