/* Isolated Coser exact-date controls. Server permissions and exact date assignment required. */
(function(){
 const SID='SES_46f5567c897d42a181d6';
 const names=Object.freeze({solo:'全國賽單人組',duo:'全國賽雙人組（同組兩位）',talent:'達人秀',debut:'亮相秀',photographer:'官方攝影師'});
 const roleNames=Object.freeze({'duo-1':'選手 1','duo-2':'選手 2',solo:'單人組',talent:'達人秀',debut:'亮相秀',photographer:'攝影師'});
 const states={signed:'已完成電子合約',unsigned:'尚未簽署',paper:'紙本待核'};
 const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
 const dateList=x=>Array.isArray(x)&&x.length<=31&&x.every(date)&&new Set(x).size===x.length;
 const kindOf=role=>['duo-1','duo-2'].includes(role)?'duo':role;
 const enabled=()=>window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED===true&&window.RB_AGREEMENT_SIGNING_COSER_DATE_OPS_ENABLED===true;
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(label,cls='btn secondary small')=>{const b=el('button',label,cls);b.type='button';return b;};
 const api=(action,body)=>apiPost({action,...body},{agreementSigningRoute:true,noLoginRedirect:true});
 const msg=code=>({stale:'資料已變動，請重新讀取後再確認日期。','attendance-exists':'已有報到紀錄，不可直接移除該日期。','door-verification-required':'請先使用既有 Coser 身分核對入口，完成本人入場驗證，再報到。','date-not-assigned':'此人尚未確認這個活動日期。','outside-declared-availability':'攝影師未填此日可出勤，請先向本人確認。','invalid-date':'日期設定已改變，請重新核對。','not-accepted':'此筆不再是錄取狀態。',unavailable:'你目前沒有此場操作權限，或服務尚未開放。'})[code]||'未確認儲存成功。請重新讀取資料後再試。';
 function context(id,coordinator){
  if(!enabled()||activeTenant()!=='tuibile'||id!==SID)throw Error('此場日期管理尚未開放');
  const s=coordinator?.session||sessionById(id);
  if(!s||String(sessionId(s))!==id)throw Error('找不到目前場次');
  const tenant=activeTenant(),token=AdminState.token,email=AdminState.email;
  return {tenant,sessionId:id,sessionName:sessionName(s),days:[...new Set(adminSessionDays(s).filter(date))].sort(),defaultDay:adminDefaultOpsDay(s),current:()=>enabled()&&activeTenant()===tenant&&AdminState.token===token&&AdminState.email===email&&(!coordinator||coordinator.anchor.isConnected)};
 }
 function panel(c,title){
  openPanel(title,c.sessionName,'<div data-rb-coser-date-panel style="min-width:0;max-width:100%;overflow-wrap:anywhere"></div>');
  const root=document.querySelector('#panelBody [data-rb-coser-date-panel]');
  const live=()=>c.current()&&root.isConnected&&document.getElementById('panel')?.classList.contains('show');
  return {root,live};
 }
 function validPlan(x){
  return x&&UUID.test(x.receipt||'')&&Object.hasOwn(names,x.kind)&&typeof x.registrationNumber==='string'&&/^\d{1,10}$/.test(x.registrationNumber)&&(x.revision===null||UUID.test(x.revision||''))&&dateList(x.allowedDates)&&dateList(x.declaredDates)&&dateList(x.assignedDates)&&['日期未確認','日期需重新確認','已確認'].includes(x.dateState)&&x.declaredDates.every(v=>x.allowedDates.includes(v));
 }
 async function listPlans(c){
  let cursor=null,rows=[],pending=null,seen=new Set(),pages=0;
  do{const r=await api('agreementSigningCoserDateList',{tenant:c.tenant,sessionId:c.sessionId,cursor,limit:100});
   if(!r?.ok||!Array.isArray(r.records)||r.records.length>100||!r.records.every(validPlan)||!Number.isInteger(r.dateUnconfirmedCount)||r.dateUnconfirmedCount<0)throw Error(msg(r?.code));
   if(pending!==null&&pending!==r.dateUnconfirmedCount)throw Error('資料讀取期間變動，請重新讀取。');
   pending=r.dateUnconfirmedCount;
   for(const item of r.records){const k=item.receipt+'|'+item.kind;if(seen.has(k))throw Error('名單重複，請重新讀取。');seen.add(k);rows.push(item);}
   const next=r.nextCursor??null;if(next!==null&&(!Number.isInteger(next)||next<1||next<=(cursor||0)||!r.records.length))throw Error('名單分頁異常');
   cursor=next;if(++pages>100||rows.length>10000)throw Error('名單過多，請洽主辦確認。');
  }while(cursor!==null);
  if(rows.filter(x=>x.dateState!=='已確認').length!==pending)throw Error('日期狀態已變動，請重新讀取。');
  return {rows,pending};
 }
 async function openManage(id){
  let c,P;
  try{
   c=context(id);P=panel(c,'幻日祭｜活動日期安排');
   const {root,live}=P;root.textContent='正在核對日期安排權限…';
   const a=await api('agreementSigningAdminAvailability',{tenant:c.tenant,sessionId:c.sessionId});
   if(!live())return;if(!a?.ok||a.agreementSigningCoserDateManageAvailable!==true)throw Error(msg('unavailable'));
   const render=async()=>{
    if(!live())return;root.replaceChildren(el('p','讀取已錄取項目的日期資料…'));
    try{
     const {rows,pending}=await listPlans(c);if(!live())return;root.replaceChildren();
     root.append(el('p','僅明確安排已錄取的報名項目。攝影師可出勤日僅供參考，不會自動選取。雙人組共用一筆日期安排。'));
     root.append(el('p','待確認／需重新確認：'+pending+' 筆。日期未完成確認前，不提供完整簽到表。','sub'));
     const reload=button('重新讀取');reload.addEventListener('click',()=>void render());root.append(reload);
     if(!rows.length){root.append(el('p','目前沒有已錄取項目。'));return;}
     for(const x of rows){
      const card=el('article',null,'report-card');card.dataset.rbDateReceipt=x.receipt;card.dataset.rbDateKind=x.kind;card.style.cssText='margin-top:12px;padding:12px;min-width:0';
      card.append(el('h3','報名編號 '+x.registrationNumber+'｜'+names[x.kind]));card.append(el('p',x.dateState,'tag'));
      if(x.kind==='photographer')card.append(el('p','本人填寫可出勤：'+(x.declaredDates.join('、')||'未填寫／無可核對資料'),'sub'));
      const invalid=x.assignedDates.filter(v=>!x.allowedDates.includes(v));
      if(invalid.length)card.append(el('p','原安排日期已失效，需重新確認：'+invalid.join('、'),'sub'));
      const choices=el('div');choices.style.cssText='display:flex;flex-wrap:wrap;gap:8px;align-items:center';
      const all=[];for(const d of x.allowedDates){
       const l=el('label');l.style.cssText='display:flex;gap:6px;align-items:center;padding:8px;border:1px solid #ddd;border-radius:8px';
       const check=el('input');check.type='checkbox';check.value=d;check.checked=x.assignedDates.includes(d);check.dataset.rbAssignDate=d;
       if(x.kind==='photographer'&&x.declaredDates.length&&!x.declaredDates.includes(d)){check.disabled=true;check.title='不在本人填寫的可出勤日';}
       l.append(check,document.createTextNode(d+(check.disabled?'（未填可出勤）':'')));choices.append(l);all.push(check);
      }card.append(choices);
      if(!all.length)card.append(el('p','本項目前沒有可安排日期，請先確認活動日期設定。','sub'));
      const save=button('確認日期安排','btn'),status=el('p',null,'sub');status.setAttribute('role','status');card.append(save,status);
      const selected=()=>all.filter(ch=>ch.checked&&!ch.disabled).map(ch=>ch.value).sort();
      const sync=()=>save.disabled=JSON.stringify(selected())===JSON.stringify([...x.assignedDates].sort())||!all.length;
      all.forEach(ch=>ch.addEventListener('change',sync));sync();
      save.addEventListener('click',async()=>{
       if(!live()||save.disabled)return;const dates=selected();
       if(!await uiConfirm('確認更新報名編號 '+x.registrationNumber+' '+names[x.kind]+' 的活動日期？\n'+(dates.join('、')||'清空日期，改為待確認')+'\n不會變更費用或原報名錄取狀態。'))return;
       if(!live())return;save.disabled=true;for(const ch of all)ch.disabled=true;status.textContent='儲存中…';
       try{const r=await api('agreementSigningCoserDateAssign',{tenant:c.tenant,sessionId:c.sessionId,receipt:x.receipt,kind:x.kind,dates,expectedRevision:x.revision});
        if(!live())return;if(!r?.ok||!UUID.test(r.revision||'')||!dateList(r.dates)||JSON.stringify([...r.dates].sort())!==JSON.stringify(dates))throw Error(msg(r?.code));
        toast('已確認活動日期');await render();
       }catch(e){if(live()){status.textContent=e.message||'未完成，請重新讀取。';const retry=button('重新讀取日期');retry.addEventListener('click',()=>void render());card.append(retry);}}
      });root.append(card);
     }
    }catch(e){if(live()){root.replaceChildren(el('p',e.message||'未能讀取日期安排。'));const retry=button('重試');retry.addEventListener('click',()=>void render());root.append(retry);}}
   };await render();
  }catch(e){if(P?.live())P.root.replaceChildren(el('p',e.message||msg('unavailable')));else if(!P)toast(e.message);}
 }
 function validRosterRow(x,c,d){
  return x&&UUID.test(x.registrationId||'')&&x.sessionId===c.sessionId&&x.activityDate===d&&Object.hasOwn(roleNames,x.role)&&typeof x.registrationNumber==='string'&&/^\d{1,10}$/.test(x.registrationNumber)&&typeof x.signer?.label==='string'&&x.signer.label.trim()&&x.signer.label.length<=160&&typeof x.checkedIn==='boolean'&&Object.hasOwn(states,x.agreementState);
 }
 async function readRoster(c,d){
  let cursor=null,rows=[],pending=null,seen=new Set(),seenCursor=new Set();
  do{
   const r=await api('agreementSigningOnsiteRoster',{tenant:c.tenant,sessionId:c.sessionId,activityDate:d,cursor,limit:100});
   if(!r?.ok||typeof r.complete!=='boolean'||!Number.isInteger(r.dateUnconfirmedCount)||r.dateUnconfirmedCount<0||r.complete!==(r.dateUnconfirmedCount===0)||!Array.isArray(r.records)||r.records.length>100||!r.records.every(x=>validRosterRow(x,c,d)))throw Error(msg(r?.code));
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
 async function openArrival(id,coordinator){
  let c,P;
  try{c=context(id,coordinator);P=panel(c,'幻日祭｜每日個別報到');const {root,live}=P;
   if(!c.days.length)throw Error('場次尚無有效活動日期。');
   const selector=el('select');selector.dataset.rbArrivalDay='';selector.setAttribute('aria-label','活動日期');
   for(const d of c.days){const o=el('option',d);o.value=d;selector.append(o);}selector.value=c.days.includes(c.defaultDay)?c.defaultDay:c.days[0];
   const load=button('讀取本日名單');const box=el('div');root.append(el('p','各參與者依已確認的活動日期分別報到，雙人組各有一個狀態。既有入場身分核對與總報到設定保持原流程。'),selector,load,box);
   let serial=0;
   async function render(){const d=selector.value,n=++serial,valid=()=>live()&&n===serial&&selector.value===d;box.replaceChildren(el('p','讀取本日名單…'));
    try{
     const a=await api('agreementSigningAdminAvailability',{tenant:c.tenant,sessionId:c.sessionId,activityDate:d});if(!valid())return;
     if(!a?.ok||a.agreementSigningCoserDateArrivalAvailable!==true||a.agreementSigningRosterAvailable!==true)throw Error(msg('unavailable'));
     const {groups,pending}=await readRoster(c,d);if(!valid())return;
     box.replaceChildren();const note=el('p',pending?'尚有 '+pending+' 筆報名日期未確認／需重新確認。以下僅已安排名單，並非完整簽到表。':'本場日期已確認；以下為 '+d+' 的報到名單。',pending?'tag red':'tag green');note.dataset.rbArrivalCompleteness=pending?'partial':'complete';box.append(note);
     if(!groups.size){box.append(el('p','本日目前沒有已安排的參與者。'));return;}
     for(const g of groups.values()){
      g.sort((a,b)=>a.role.localeCompare(b.role));const first=g[0],kind=kindOf(first.role),card=el('article',null,'report-card');card.dataset.rbArrivalReceipt=first.registrationId;card.dataset.rbArrivalKind=kind;card.style.cssText='margin-top:10px;padding:10px;min-width:0';
      card.append(el('h3','報名編號 '+first.registrationNumber+'｜'+names[kind]));
      for(const x of g){
       const row=el('div');row.dataset.rbArrivalRole=x.role;row.style.cssText='display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 0';
       const label=el('div');label.append(el('strong',x.signer.label+'｜'+roleNames[x.role]),el('div','合約：'+states[x.agreementState]+'；'+(x.checkedIn?'已報到':'未報到'),'sub'));
       const b=button(x.checkedIn?'取消本日報到':'確認本日報到',x.checkedIn?'btn secondary small':'btn small');b.dataset.rbArrivalToggle='';const status=el('p',null,'sub');status.setAttribute('role','status');
       row.append(label,b,status);card.append(row);
       b.addEventListener('click',async()=>{
        if(!valid()||b.disabled)return;
        if(x.signer.label==='（姓名待核）'&&!x.checkedIn){status.textContent='姓名尚待核對；請先使用原身分核對入口確認本人，重新讀取後再報到。';return;}
        if(!await uiConfirm('確認'+(x.checkedIn?'取消':'完成')+' '+d+' '+roleNames[x.role]+' '+x.signer.label+' 的報到？'))return;
        if(!valid())return;b.disabled=true;status.textContent='儲存中…';
        try{const r=await api('agreementSigningCoserDateArrival',{tenant:c.tenant,sessionId:c.sessionId,receipt:x.registrationId,kind,activityDate:d,role:x.role,checked:!x.checkedIn});
         if(!valid())return;if(!r?.ok||r.checkedIn!==!x.checkedIn)throw Error(msg(r?.code));toast('本日報到狀態已更新');await render();
        }catch(e){if(valid()){status.textContent=e.message||'未確認儲存成功，請重新讀取。';b.disabled=false;}}
       });
      }box.append(card);
     }
    }catch(e){if(valid())box.replaceChildren(el('p',e.message||'無法讀取本日名單。'));}
   }
   load.addEventListener('click',()=>void render());selector.addEventListener('change',()=>void render());await render();
  }catch(e){if(P?.live())P.root.replaceChildren(el('p',e.message||msg('unavailable')));else if(!P)toast(e.message);}
 }
 const coordinatorButtons=new WeakMap();
 window.appendCoserDateCoordinatorControls=(board,s)=>{
  if(!enabled()||activeTenant()!=='tuibile'||AdminState.role!=='session_coordinator'||String(s?.id)!==SID||!board?.isConnected)return;
  const b=button('每日個別報到');b.dataset.rbCoserDateArrival=SID;coordinatorButtons.set(b,{session:s,anchor:b});board.append(b);
 };
 document.addEventListener('click',e=>{
  const b=e.target.closest?.('[data-rb-coser-date-manage],[data-rb-coser-date-arrival]');
  if(!b||!enabled())return;e.preventDefault();e.stopPropagation();
  if(b.hasAttribute('data-rb-coser-date-manage'))void openManage(b.dataset.rbCoserDateManage);
  else void openArrival(b.dataset.rbCoserDateArrival,coordinatorButtons.get(b));
 });
})();
