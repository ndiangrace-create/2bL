import {previewBatch,taipeiDay} from './event-contract.mjs';
const labels={name:'活動名稱',organizer:'主辦單位',city:'縣市',address:'地址',start_date:'開始日期',end_date:'結束日期',deadline:'招募截止（選填）',application_url:'原報名網址',comment_url:'原串文網址（選填）',fee:'費用（選填）',categories:'類別（逗號分隔）',evidence:'原文證據'};
const issues={missing_identity_or_location:'名稱／主辦／地址／縣市缺漏',invalid_event_dates:'活動日期錯誤',month_confirmation:'跨月，請核對',application_url_confirmation:'報名網址需確認',evidence_missing:'證據須逐字出現在原文',comment_thread_mismatch:'留言來源不同串文',deadline_confirmation:'截止日期需確認',verify_original_comment:'摘要須回原文核對',possible_duplicate:'可能重複'};
const blocking=new Set(['missing_identity_or_location','invalid_event_dates','application_url_confirmation','evidence_missing','comment_thread_mismatch','deadline_confirmation']);
const statuses={pending:'待審',active:'已上架',paused:'已下架',rejected:'退回'};
const el=(tag,txt)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;return n;};
const btn=(txt,fn)=>{const n=el('button',txt);n.type='button';n.addEventListener('click',fn);return n;};
const label=(txt,input)=>{const l=el('label',txt);l.append(input);return l;};
const input=(type,value='')=>{const n=el('input');n.type=type;n.value=value??'';return n;};
const select=options=>{const n=el('select');for(const [v,t] of Object.entries(options)){const o=el('option',t);o.value=v;n.append(o);}return n;};
const status=()=>{const p=el('p');p.setAttribute('role','status');return p;};
function safeLink(value,text){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return el('span','網址無效');const a=el('a',text);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;}catch{return el('span','網址無效');}}
// Host injects owner-authenticated transport for market-intel POST routes.
// This component never stores credentials or writes to the public map directly.
export function mountMarketAdmin(root,{call}){
 if(typeof call!=='function')throw Error('Authenticated host transport required');
 const request=async(route,payload)=>{try{return await call(route,payload);}catch{return {ok:false,error:'連線未完成，請重試'};}};
 const section=el('section'),source=el('fieldset'),month=input('month',taipeiDay(new Date()).slice(0,7)),url=input('url'),kind=select({original:'原始串文',ai_summary:'AI 摘要（仍須核對原文）'}),raw=el('textarea'),drafts=el('div'),message=status();
 raw.rows=7;raw.placeholder='貼上本月串文的公開活動文字；請勿貼私人聯絡資料';
 const extra=el('details'),extraInputs=Array.from({length:3},()=>el('textarea'));
 extra.append(el('summary','增加文字段落（最多四段）'),el('p','請以完整留言或活動公告為分段單位，不要截斷活動。每段最多 12 KB，合計最多 40 KB。'));
 extraInputs.forEach((n,i)=>{n.rows=5;extra.append(label('第 '+(i+2)+' 段文字（選填）',n));});
 const rawInputs=[raw,...extraInputs],byteLength=s=>new TextEncoder().encode(s).length;
 source.append(el('legend','1. 月串整理'),label('串文月份',month),label('Facebook 月串原始網址',url),label('文字來源',kind),label('公開活動原文',raw),extra);
 let rows=[],busy=false,generation=0,base=null;
 const payload=()=>{const chunks=rawInputs.map(n=>n.value).filter(s=>s.trim());return {thread_month:month.value,thread_url:url.value.trim(),source_kind:kind.value,source_text:chunks.join('\n\n'),chunks};};
 const validateSource=b=>{previewBatch({...b,events:[{}]});if(!b.chunks.length||b.chunks.length>4||b.chunks.some(s=>byteLength(s)>12000)||byteLength(b.source_text)>40000)throw Error('source limit');};
 const same=()=>base&&JSON.stringify(payload())===JSON.stringify(base);
 const preview=btn('AI 整理',()=>void runPreview()),manual=btn('人工新增一筆',()=>{if(busy)return;if(!same()){rows=[];base=payload();}rows.push({});render();}),save=btn('送入待審（不上架）',()=>void stage());
 function lock(value){busy=value;for(const n of [...source.querySelectorAll('input,select,textarea,button'),...drafts.querySelectorAll('input,textarea,button')])n.disabled=value;preview.disabled=manual.disabled=value;save.disabled=value||!rows.length;}
 function render(){
  drafts.replaceChildren();
  const hints=[];
  function validate(){
   try{const results=previewBatch({...base,events:rows});hints.forEach((hint,i)=>{hint.textContent=results[i].issues.map(x=>issues[x]||x).join('；')||'欄位初檢通過，仍須人工審核';});}
   catch{hints.forEach(hint=>{hint.textContent='請確認串文月份、網址與原文';});}
  }
  rows.forEach((r,i)=>{
   const f=el('fieldset'),hint=el('p');f.append(el('legend','活動 '+(i+1)));
   for(const [k,t] of Object.entries(labels)){
    const val=k==='categories'?(r[k]??[]).join(', '):r[k]??'';
    const n=k==='evidence'?el('textarea'):input(k.endsWith('date')||k==='deadline'?'date':'text',val);n.value=val;
    n.addEventListener('input',()=>{r[k]=k==='categories'?n.value.split(/[,，]/).map(x=>x.trim()).filter(Boolean):n.value;validate();});
    f.append(label(t,n));
   }
   hints.push(hint);f.append(hint,btn('移除這筆',()=>{if(!busy){rows.splice(i,1);render();}}));drafts.append(f);
  });
  if(rows.length)validate();
  save.disabled=busy||!rows.length;
 }
 for(const n of [month,url,kind,...rawInputs])n.addEventListener('input',()=>{generation++;rows=[];base=null;render();message.textContent='來源已變更，請重新整理；尚未儲存';});
 async function runPreview(){
  if(busy)return;
  const b=payload();const seq=++generation;
  try{validateSource(b);}catch{message.textContent='請確認月串網址與文字；每段最多 12 KB，合計最多 40 KB';return;}
  lock(true);message.textContent='AI 整理中，尚未儲存';
  const r=await request('preview',{thread_month:b.thread_month,thread_url:b.thread_url,source_kind:b.source_kind,chunks:b.chunks});
  lock(false);if(seq!==generation)return;
  if(!r?.ok||!Array.isArray(r.rows)){message.textContent=r?.error||'整理失敗，可人工新增';return;}
  base=b;rows=r.rows.map(x=>({...x.record,comment_url:typeof x.candidateCommentUrl==='string'?x.candidateCommentUrl:x.record.source_url}));render();
  message.textContent='已整理 '+rows.length+' 筆；AI 不保證完整，請核對原文及欄位後再送待審。';
 }
 async function stage(){
  if(busy||!same()||!rows.length)return;
  try{validateSource(base);const p=previewBatch({...base,events:rows});if(p.some(x=>x.issues.some(i=>blocking.has(i))))throw Error();}catch{message.textContent='請先修正所有缺漏，尚未送件';return;}
  lock(true);const {chunks,...stageBase}=base;const result=await request('stage',{...stageBase,events:rows});lock(false);
  if(!result?.ok||!Array.isArray(result.rows)||result.rows.length!==rows.length||!result.rows.every(x=>['staged','duplicate'].includes(x.outcome))){message.textContent=result?.error||'無法確認送件，可安全重送';return;}
  message.textContent='已新增 '+result.rows.filter(x=>x.outcome==='staged').length+' 筆待審；重複 '+result.rows.filter(x=>x.outcome==='duplicate').length+' 筆不覆寫。尚未上架。';
  rows=[];render();filter.value='pending';await load();
 }
 section.append(source,preview,manual,drafts,save,message);
 const queue=el('section'),filter=select(statuses),list=el('div'),detail=el('div'),qmsg=status(),more=btn('下一頁',()=>void load(true));more.hidden=true;
 let cursor=null,version=0,detailVersion=0;
 const refresh=btn('重新整理',()=>void load());
 queue.append(el('h2','2. 活動審核'),label('審核狀態',filter),refresh,qmsg,list,more,detail);
 async function load(append=false){
  const seq=++version;if(!append){cursor=null;list.replaceChildren();detail.replaceChildren();detailVersion++;}
  more.hidden=true;qmsg.textContent='讀取中';
  const r=await request('inbox',{reviewStatus:filter.value,after:cursor});
  if(seq!==version)return;
  if(!r?.ok||!Array.isArray(r.rows)){qmsg.textContent=r?.error||'無法讀取';more.hidden=!cursor;return;}
  for(const row of r.rows)list.append(btn((row.record?.name||'未命名')+'｜'+(row.record?.city||'')+'｜'+(row.record?.start_date||''),()=>show(row)));
  cursor=r.next??null;more.hidden=!cursor;qmsg.textContent=list.children.length?'已顯示 '+list.children.length+' 筆':'目前沒有活動';
 }
 function show(row){
  const seq=++detailVersion,r=row.record??{},msg=status(),controls=el('fieldset'),lat=input('number',row.public_snapshot?.latitude),lon=input('number',row.public_snapshot?.longitude),recruit=select({unknown:'未確認',open:'招募中',closed:'停止招募'});
  lat.step=lon.step='any';lat.min=20;lat.max=27;lon.min=117;lon.max=125;
  detail.replaceChildren(el('h3',r.name||'未命名'),el('p',statuses[row.review_status]||''),el('p',[r.organizer,r.city,r.address,r.start_date,r.end_date,'截止：'+(r.deadline||'未確認')].join('｜')),el('p','費用：'+(r.fee||'未提供')),el('p','原文證據：'+(r.evidence||'')),el('p',(row.issues??[]).map(x=>issues[x]||x).join('；')),safeLink(r.source_url,'開啟 Facebook 原串核對'),safeLink(r.application_url,'開啟原報名網址核對'));
  const consent=input('checkbox'),source=input('checkbox'),location=input('checkbox'),confirmed=input('checkbox');
  let saving=false;
  async function submit(action,change){
   if(saving)return;saving=true;controls.disabled=true;
   const result=await request('review',{eventId:row.id,revision:row.revision,action,change});
   if(seq!==detailVersion)return;
   if(result?.ok){filter.value=result.reviewStatus;await load();qmsg.textContent='審核已儲存，請查看最新狀態';return;}
   saving=false;controls.disabled=false;msg.textContent=result?.error||'儲存未完成';
  }
  if(['pending','paused'].includes(row.review_status)){
   const edit=el('details'), organizer=input('text',r.organizer), deadline=input('date',r.deadline), application=input('url',r.application_url), categories=input('text',(r.categories??[]).join(', ')), fee=input('text',r.fee);
   organizer.maxLength=120;application.maxLength=2048;fee.maxLength=120;
   const original=()=>({organizer:r.organizer??'',deadline:r.deadline??null,application_url:r.application_url??'',categories:r.categories??[],fee:r.fee??''});
   const values=()=>({organizer:organizer.value.trim(),deadline:deadline.value||null,application_url:application.value.trim(),categories:[...new Set(categories.value.split(/[,，]/).map(x=>x.trim()).filter(Boolean))],fee:fee.value.trim()});
   // Approval must refer to the persisted revision, not unsaved correction inputs.
   const pendingCorrection=()=>JSON.stringify(original())!==JSON.stringify(values());
   for(const n of [organizer,deadline,application,categories,fee])n.addEventListener('input',()=>{
    consent.checked=source.checked=location.checked=false;
    msg.textContent=pendingCorrection()?'有未儲存的修正，請先儲存並重新核對':'已還原原資料，請重新核對';
   });
   edit.append(el('summary','修正已收件資料'),el('p','只修正下列欄位；保留原文證據。儲存後回到待審，須重新核准。活動名稱、日期與地址暫不可修改。'),label('修正主辦單位',organizer),label('修正招募截止',deadline),label('修正外部報名網址',application),label('修正商品類別',categories),label('修正費用',fee),btn('儲存修正並回待審',()=>{
    const old=original(), next=values(), change=Object.fromEntries(Object.keys(next).filter(k=>JSON.stringify(next[k])!==JSON.stringify(old[k])).map(k=>[k,next[k]]));
    if(!Object.keys(change).length){msg.textContent='欄位未變更';return;}
    if(!organizer.value.trim()||!application.value.trim()||!application.checkValidity()||!deadline.checkValidity()){msg.textContent='請確認主辦單位、截止日期及外部報名網址';return;}
    void submit('correct',change);
   }));
   controls.append(edit);
   controls.append(label('確認可公開此活動資訊',consent),label('已核對原串文及報名網址',source),label('已核對日期、地址與地圖座標',location),label('緯度',lat),label('經度',lon),label('招募狀態',recruit),btn('核准上架',()=>{
    if(pendingCorrection()){msg.textContent='有未儲存的修正，請先儲存並重新核對';return;}
    if(!consent.checked||!source.checked||!location.checked||!lat.value||!lon.value||!lat.checkValidity()||!lon.checkValidity()){msg.textContent='請完成三項核對及有效座標';return;}
    void submit('approve',{public_consent:true,source_verified:true,location_verified:true,application_verified_url:r.application_url,source_verified_url:r.source_url,verified_start_date:r.start_date,verified_end_date:r.end_date,verified_address:r.address,verified_city:r.city,latitude:Number(lat.value),longitude:Number(lon.value),recruitment_status:recruit.value});
   }));
  }
  if(['active','pending','paused'].includes(row.review_status)){
   const active=row.review_status==='active';controls.append(label(active?'確認立即下架':'確認退回，不公開',confirmed),btn(active?'暫停下架':'退回',()=>{if(!confirmed.checked){msg.textContent='請先勾選確認';return;}void submit(active?'pause':'reject',{});}));
  }
  detail.append(controls,msg);
 }
 filter.addEventListener('change',()=>void load());
 root.replaceChildren(section,queue);render();return load();
}
