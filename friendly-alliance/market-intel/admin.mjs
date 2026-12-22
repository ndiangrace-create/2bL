import {previewBatch,taipeiDay,manualDrafts,splitPastedMonth,planPastedMonth} from './event-contract.mjs';
const labels={name:'活動名稱',organizer:'主辦單位',city:'縣市',address:'地址',start_date:'開始日期',end_date:'結束日期',deadline:'招募截止（選填）',application_url:'原報名網址',comment_url:'原串文網址（選填）',fee:'費用（選填）',categories:'類別（逗號分隔）',evidence:'原文證據'};
const issues={missing_identity_or_location:'名稱／主辦／地址／縣市缺漏',invalid_event_dates:'活動日期錯誤',month_confirmation:'跨月，請核對',application_url_confirmation:'報名網址需確認',evidence_missing:'證據須逐字出現在原文',comment_thread_mismatch:'留言來源不同串文',deadline_confirmation:'截止日期需確認',verify_original_comment:'摘要須回原文核對',possible_duplicate:'可能重複'};
const blocking=new Set(['missing_identity_or_location','invalid_event_dates','application_url_confirmation','evidence_missing','comment_thread_mismatch','deadline_confirmation']);
const statuses={pending:'待審',active:'已上架',paused:'已下架',rejected:'退回'};
const el=(tag,txt)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;return n;};
const btn=(txt,fn)=>{const n=el('button',txt);n.type='button';n.addEventListener('click',fn);return n;};
const label=(txt,input)=>{const l=el('label',txt);if(input.tagName==='SELECT')input.setAttribute('aria-label',txt);l.append(input);return l;};
const input=(type,value='')=>{const n=el('input');n.type=type;n.value=value??'';return n;};
const select=options=>{const n=el('select');for(const [v,t] of Object.entries(options)){const o=el('option',t);o.value=v;n.append(o);}return n;};
const status=()=>{const p=el('p');p.setAttribute('role','status');return p;};
function safeLink(value,text){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return el('span','網址無效');const a=el('a',text);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;}catch{return el('span','網址無效');}}
// Host injects owner-authenticated transport for market-intel POST routes.
// This component never stores credentials or writes to the public map directly.
export function mountMarketAdmin(root,{call,getSessions,registerCloseGuard}){
 if(typeof call!=='function')throw Error('Authenticated host transport required');
 const request=async(route,payload)=>{try{return await call(route,payload);}catch{return {ok:false,error:'連線未完成，請重試'};}};
 const section=el('section'),source=el('fieldset'),month=input('month',taipeiDay(new Date()).slice(0,7)),url=input('url'),kind=select({original:'原始串文',ai_summary:'AI 摘要（仍須核對原文）'}),raw=el('textarea'),drafts=el('div'),message=status();
 raw.rows=7;raw.placeholder='貼上本月串文的公開活動文字；請勿貼私人聯絡資料';
 const extra=el('details'),extraInputs=Array.from({length:3},()=>el('textarea'));
 extra.append(el('summary','增加文字段落（最多四段）'),el('p','請以完整留言或活動公告為分段單位，不要截斷活動。每段最多 12 KB，合計最多 40 KB。人工草稿可預填明確欄名（活動名稱、主辦單位、縣市、地址、開始日期、結束日期、招募截止、報名網址等）；沒有明確資料不猜測。'));
 extraInputs.forEach((n,i)=>{n.rows=5;extra.append(label('第 '+(i+2)+' 段文字（選填）',n));});
 const rawInputs=[raw,...extraInputs],byteLength=s=>new TextEncoder().encode(s).length;
 source.append(el('legend','1. 月串整理'),label('串文月份',month),label('Facebook 月串原始網址',url),label('文字來源',kind),label('公開活動原文',raw),extra);
 let rows=[],busy=false,reviewBusy=false,ownWriteBusy=false,generation=0,base=null,monthQueue=null,stageUncertain=false,sourcePending=false;
 const hasSource=()=>rawInputs.some(n=>n.value.trim())||!!url.value.trim();
 const sourceOnly=()=>!monthQueue&&!rows.length&&sourcePending&&hasSource();
 // Include raw paste before AI/manual parsing; processed source alone is not unsaved work.
 const closeState=()=>busy||reviewBusy||ownWriteBusy?'busy':stageUncertain?'uncertain':(rows.length||(monthQueue&&(!monthQueue.done||monthQueue.index+1<monthQueue.batches.length))||sourceOnly())?'draft':null;
 const splitPaste=btn('整批貼上後分段',()=>{
  if(busy||rows.length||stageUncertain)return;
  if(extraInputs.some(n=>n.value.length)){message.textContent='已有其他段落，請先保留或清空，避免覆寫。';return;}
  let chunks;
  try{chunks=splitPastedMonth(raw.value);}catch{message.textContent='無法安全分段：請在完整公告間留空白行，每段最多 12 KB、合計 40 KB、最多四段；原文未變更。';return;}
  if(chunks.length===1){message.textContent='原文可直接整理；如需分段，請在完整公告間留空白行。';return;}
  rawInputs.forEach((n,i)=>{n.value=chunks[i]??'';});
  extra.open=true;generation++;base=null;render();
  message.textContent='已分為 '+chunks.length+' 段，原文完整保留；請核對分段後再整理，尚未送件。';
 });
 source.insertBefore(splitPaste,extra);
 source.insertBefore(el('p','可一次貼上多則公開公告，在完整公告之間留一個空白行，再按「整批貼上後分段」。最多四個處理段落，不等於活動筆數；請核對是否有跨段活動。'),splitPaste);
 const planMonth=btn('長月串分批整理',()=>{
  if(busy||rows.length||monthQueue)return;
  if(extraInputs.some(n=>n.value.length)){message.textContent='已有其他段落，請先保留或清空，避免覆寫。';return;}
  let batches;
  try{batches=planPastedMonth(raw.value);for(const chunks of batches)validateSource({thread_month:month.value,thread_url:url.value.trim(),source_kind:kind.value,source_text:chunks.join('\n\n'),chunks});}
  catch{message.textContent='無法建立整月分批：請核對月份、原串網址、完整公告之間的空白行；整月最多 240 KB，單則最多 12 KB。原文未變更。';return;}
  if(batches.length===1){message.textContent='本月原文可在一批內處理，請使用整批貼上後分段。';return;}
  monthQueue={batches,index:0,done:false};loadMonthBatch();
  message.textContent='已建立本機分批順序，尚未整理或送件。';
 });
 source.insertBefore(planMonth,extra);
 source.insertBefore(el('p','超過單批容量時，可一次貼上最多 240 KB，再按「長月串分批整理」。每批核對後才可進下一批；關閉前可下載剩餘進度及草稿；未下載的進度不保留。'),planMonth);
 const monthStatus=el('p');monthStatus.setAttribute('role','status');
 const nextMonthBatch=btn('進入下一批',()=>{
  if(busy||rows.length||stageUncertain||!monthQueue?.done||monthQueue.index+1>=monthQueue.batches.length)return;
  monthQueue.index++;monthQueue.done=false;loadMonthBatch();
  message.textContent='已載入下一批原文，尚未整理或送件。';
 });
 const skipMonthBatch=btn('本批無活動，標記已核對',()=>{
  if(busy||rows.length||stageUncertain||!monthQueue||monthQueue.done)return;
  if(!window.confirm('已逐段核對本批原文，確定沒有需要送入待審的活動？此操作不會寫入資料庫。'))return;
  monthQueue.done=true;syncControls();
 });
 const finishMonthBatch=btn('結束分批並取回剩餘原文',()=>{
  if(busy||rows.length||stageUncertain||!monthQueue)return;
  const remaining=monthQueue.batches.slice(monthQueue.index+(monthQueue.done?1:0)).flat().join('\n\n');
  monthQueue=null;raw.value=remaining;extraInputs.forEach(n=>n.value='');extra.open=false;sourcePending=!!remaining;
  base=null;generation++;render();
  message.textContent=remaining?'尚未處理的原文已完整回到第一欄；可保留或重新分批。':'整月分批結束，已處理的批次不會自動上架。';
 });
 function loadMonthBatch(){
  const chunks=monthQueue.batches[monthQueue.index];
  rawInputs.forEach((n,i)=>n.value=chunks[i]??'');extra.open=chunks.length>1;
  generation++;base=null;render();
 }
 const payload=()=>{const chunks=rawInputs.map(n=>n.value).filter(s=>s.trim());return {thread_month:month.value,thread_url:url.value.trim(),source_kind:kind.value,source_text:chunks.join('\n\n'),chunks};};
 const validateSource=b=>{previewBatch({...b,events:[{}]});if(!b.chunks.length||b.chunks.length>4||b.chunks.some(s=>byteLength(s)>12000)||byteLength(b.source_text)>40000)throw Error('source limit');};
 const same=()=>base&&JSON.stringify(payload())===JSON.stringify(base);
 const preview=btn('AI 整理',()=>void runPreview()),manual=btn('人工新增一筆',()=>{if(busy||stageUncertain)return;if(rows.length>=100){message.textContent='每批最多 100 筆，請先送入待審。';return;}if(!same()){const b=payload();try{validateSource(b);}catch{message.textContent='請先確認月串網址與文字';return;}rows=[];base=b;}rows.push({});render();}),save=btn('送入待審（不上架）',()=>void stage());
 const fallback=btn('依段落建立人工草稿',()=>{
  if(busy||stageUncertain)return;
  const b=payload();
  try{validateSource(b);}catch{message.textContent='請確認月串網址與文字；每段最多 12 KB，合計最多 40 KB';return;}
  if(same()&&rows.length){message.textContent='已有草稿，請先完成或移除草稿；不會覆寫。';return;}
  let next;try{next=manualDrafts(b.chunks);}catch{message.textContent='每批最多 100 筆，請分批整理；尚未建立草稿。';return;}
  base=b;rows=next;
  const prefilled=rows.filter(r=>Object.keys(r).length>1).length;
  render();message.textContent=prefilled?'已建立 '+rows.length+' 筆草稿，其中 '+prefilled+' 筆依明確欄名預填；未辨識欄位請補齊，全部仍須核對原文。尚未儲存。':'已依段落建立 '+rows.length+' 筆空白草稿；請依原文填寫活動資料，一段不一定只有一場。長段原文請選取逐字證據。尚未儲存。';
 });
 // Explicit local backup only; no shared browser storage, credentials, or network write.
 const backupLimit=2*1024*1024;
 const backupHint=el('p','草稿及整月剩餘進度備份只儲存在您下載的檔案，不會上傳。未整理原文也可先下載。僅限公開活動資料；請勿含私人聯絡資訊，使用後自行刪除備份。');
 const backupFile=input('file');backupFile.accept='.json,application/json';
 const projectRows=list=>list.map(r=>Object.fromEntries(Object.keys(labels).map(k=>{
  const v=r[k];if(k==='categories'){
   if(v==null)return [k,[]];
   if(!Array.isArray(v)||v.length>100||v.some(x=>typeof x!=='string'))throw Error('invalid categories');
   return [k,v];
  }
  if(v!=null&&typeof v!=='string')throw Error('invalid field');
  return [k,v??''];
 })));
 const remainingBatches=()=>monthQueue?.batches.slice(monthQueue.index+(monthQueue.done?1:0))??[];
 const exportDraft=btn('下載未送件草稿',()=>{
  if(busy||(!monthQueue&&!rows.length&&!sourceOnly())||(rows.length&&!same()))return;
  try{
   if(rows.length>100)throw Error('too many');
   let data,backupMonth=month.value;
   const rawOnly=sourceOnly();
   if(rawOnly){
    // Unparsed sources may not have a valid URL or fit a single batch yet.
    const fields=rawInputs.map(n=>n.value);
    if(byteLength(fields.join('\n\n'))>240000||url.value.length>2048)throw Error('source limit');
    data=JSON.stringify({version:3,source:{thread_month:month.value,thread_url:url.value,source_kind:kind.value,raw_fields:fields}});
   }else{
    const b=monthQueue?payload():base,pending=remainingBatches();
    if(monthQueue&&!pending.length)return;
    validateSource(b);backupMonth=b.thread_month;
    const source={thread_month:b.thread_month,thread_url:b.thread_url,source_kind:b.source_kind,chunks:monthQueue?pending[0]:b.chunks};
    data=JSON.stringify({...(monthQueue?{version:2,source,rows:projectRows(rows),batches:pending}:{version:1,source,rows:projectRows(rows)}),...(stageUncertain?{stageUncertain:true}:{})});
   }
   if(byteLength(data)>backupLimit)throw Error('too large');
   const href=URL.createObjectURL(new Blob([data],{type:'application/json'})),a=el('a');
   a.href=href;a.download='2bl-market-draft-'+(backupMonth||'source')+'.json';document.body.append(a);a.click();a.remove();
   setTimeout(()=>URL.revokeObjectURL(href),1000);
   message.textContent=rawOnly?'已建立未整理原文備份；不會整理、送件或上架。':monthQueue?'已建立整月剩餘進度備份；不會送件或上架。':'已建立草稿下載；尚未送入待審。';
  }catch{message.textContent='無法建立備份，請確認來源、筆數及檔案大小。';}
 });
 backupFile.addEventListener('change',async()=>{
  const f=backupFile.files?.[0];backupFile.value='';
  if(!f||busy||rows.length||monthQueue)return;
  if(rawInputs.some(n=>n.value.trim())||url.value.trim()){message.textContent='請先清空目前來源，再匯入草稿，避免覆寫。';return;}
  lock(true);
  try{
   if(!f.size||f.size>backupLimit)throw Error('size');
   const data=JSON.parse(await f.text()),s=data?.source;
   if(data?.version===3){
    if(!s||data.stageUncertain!==undefined||data.rows!==undefined||data.batches!==undefined||
     typeof s.thread_month!=='string'||!(/^(?:[0-9]{4}-[0-9]{2})?$/.test(s.thread_month))||
     typeof s.thread_url!=='string'||s.thread_url.length>2048||!['original','ai_summary'].includes(s.source_kind)||
     !Array.isArray(s.raw_fields)||s.raw_fields.length!==4||s.raw_fields.some(x=>typeof x!=='string')||
     byteLength(s.raw_fields.join('\n\n'))>240000||(!s.thread_url.trim()&&!s.raw_fields.some(x=>x.trim())))throw Error('raw source');
    const checkedMonth=input('month',s.thread_month);
    if(checkedMonth.value!==s.thread_month)throw Error('month');
    month.value=s.thread_month;url.value=s.thread_url;kind.value=s.source_kind;
    rawInputs.forEach((n,i)=>n.value=s.raw_fields[i]);extra.open=s.raw_fields.slice(1).some(x=>x.length);
    sourcePending=true;base=null;generation++;render();
    message.textContent='已復原未整理原文；請核對來源，再自行整理，不會自動送件。';return;
   }
   if(![1,2].includes(data?.version)||!s||!Array.isArray(s.chunks)||!s.chunks.length||s.chunks.length>4||s.chunks.some(x=>typeof x!=='string'||!x.trim())||!Array.isArray(data.rows)||(data.version===1&&!data.rows.length)||data.rows.length>100||data.rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw Error('shape');
   const b={thread_month:s.thread_month,thread_url:s.thread_url,source_kind:s.source_kind,source_text:s.chunks.join('\n\n'),chunks:s.chunks};
   const restored=projectRows(data.rows);validateSource(b);
   if(data.stageUncertain!==undefined&&typeof data.stageUncertain!=='boolean')throw Error('receipt state');
   const restoredPreview=restored.length?previewBatch({...b,events:restored}):[];
   if(data.stageUncertain&&(!restored.length||restoredPreview.some(x=>x.issues.some(i=>blocking.has(i)))))throw Error('unconfirmed receipt');
   let restoredQueue=null;
   if(data.version===2){
    const batches=data.batches;
    const validChunks=c=>Array.isArray(c)&&c.length>0&&c.length<=4&&c.every(x=>typeof x==='string'&&x.trim());
    if(!Array.isArray(batches)||!batches.length||batches.length>100||!batches.every(validChunks)||JSON.stringify(batches[0])!==JSON.stringify(s.chunks))throw Error('queue');
    if(byteLength(batches.flat().join('\n\n'))>240000)throw Error('queue limit');
    for(const chunks of batches)validateSource({...b,chunks,source_text:chunks.join('\n\n')});
    restoredQueue={batches,index:0,done:false};
   }
   month.value=b.thread_month;url.value=b.thread_url;kind.value=b.source_kind;
   rawInputs.forEach((n,i)=>{n.value=b.chunks[i]??'';});extra.open=b.chunks.length>1;
   base=payload();rows=restored;monthQueue=restoredQueue;stageUncertain=data.stageUncertain===true;sourcePending=true;generation++;render();
   message.textContent=stageUncertain?'已復原結果未確認的送件；僅可重送原批，不會自動送件。':monthQueue?'已復原整月剩餘 '+monthQueue.batches.length+' 批及 '+rows.length+' 筆草稿；請重新核對，不會自動送件。':'已復原 '+rows.length+' 筆未送件草稿；請重新核對，尚未送入待審。';
  }catch{message.textContent='草稿檔格式、來源或大小無效，未匯入。';}
  finally{lock(false);}
 });
 const sourceHint=el('p');
 function syncControls(){
  const hasDrafts=rows.length>0;
  for(const n of source.querySelectorAll('input,select,textarea,button'))n.disabled=busy||hasDrafts||!!monthQueue;
  for(const n of drafts.querySelectorAll('input,textarea,button'))n.disabled=busy||stageUncertain;
  preview.disabled=busy||hasDrafts||!!monthQueue?.done;manual.disabled=fallback.disabled=busy||stageUncertain||!!monthQueue?.done;save.disabled=busy||reviewBusy||!hasDrafts;exportDraft.disabled=busy||(monthQueue?!remainingBatches().length:!hasDrafts&&!sourceOnly());exportDraft.textContent=monthQueue?'下載整月剩餘進度及草稿':hasDrafts?'下載未送件草稿':'下載未整理原文';backupFile.disabled=busy||hasDrafts||!!monthQueue;
  monthStatus.textContent=monthQueue?'整月分批：第 '+(monthQueue.index+1)+' / '+monthQueue.batches.length+' 批；'+(monthQueue.done?'本批已處理':'尚待核對或送件')+'。可下載剩餘進度備份。':'';
  monthStatus.hidden=!monthQueue;
  nextMonthBatch.hidden=!monthQueue?.done||monthQueue.index+1>=monthQueue.batches.length;
  skipMonthBatch.hidden=!monthQueue||monthQueue.done;
  finishMonthBatch.hidden=!monthQueue;
  nextMonthBatch.disabled=skipMonthBatch.disabled=finishMonthBatch.disabled=busy||hasDrafts;
  if(typeof registerCloseGuard==='function')registerCloseGuard(closeState);
  sourceHint.textContent=stageUncertain?'上次送件結果未確認；為避免重複收件，僅能重送相同原批或下載備份。確認收件後再到待審修正。':hasDrafts?'草稿尚未送件；為避免覆寫，來源與 AI 重新整理已暫時鎖定。送入待審或移除所有草稿後即可修改來源。':'';
 }
 function lock(value){busy=value;syncControls();}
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
    n.addEventListener('input',()=>{if(busy||stageUncertain)return;r[k]=k==='categories'?n.value.split(/[,，]/).map(x=>x.trim()).filter(Boolean):n.value;validate();});
    f.append(label(t,n));
   }
   hints.push(hint);f.append(hint,btn('移除這筆',()=>{if(!busy&&!stageUncertain){rows.splice(i,1);render();}}));drafts.append(f);
  });
  if(rows.length)validate();
  syncControls();
 }
 for(const n of [month,url,kind,...rawInputs])n.addEventListener('input',()=>{if(busy||rows.length||monthQueue||stageUncertain)return;generation++;rows=[];base=null;sourcePending=true;render();message.textContent='來源已變更，請重新整理；尚未儲存';});
 async function runPreview(){
  if(busy||rows.length)return;
  const b=payload();const seq=++generation;
  try{validateSource(b);}catch{message.textContent='請確認月串網址與文字；每段最多 12 KB，合計最多 40 KB';return;}
  lock(true);message.textContent='AI 整理中，尚未儲存';
  const r=await request('preview',{thread_month:b.thread_month,thread_url:b.thread_url,source_kind:b.source_kind,chunks:b.chunks});
  lock(false);if(seq!==generation)return;
  if(!r?.ok||!Array.isArray(r.rows)){message.textContent=(r?.error||'整理失敗')+'；可依段落建立人工草稿，不需等待 AI。';return;}
  base=b;rows=r.rows.map(x=>({...x.record,comment_url:typeof x.candidateCommentUrl==='string'?x.candidateCommentUrl:x.record.source_url}));render();
  message.textContent='已整理 '+rows.length+' 筆；AI 不保證完整，請核對原文及欄位後再送待審。';
 }
 async function stage(){
  if(busy||reviewBusy||!same()||!rows.length)return;
  try{validateSource(base);const p=previewBatch({...base,events:rows});if(p.some(x=>x.issues.some(i=>blocking.has(i))))throw Error();}catch{message.textContent='請先修正所有缺漏，尚未送件';return;}
  // Canonicalize the first attempt to the same public-field shape as a downloaded backup.
  // A lost receipt must never permit edits that change the deduplication key.
  let events;try{events=projectRows(rows);}catch{message.textContent='草稿欄位格式錯誤，尚未送件';return;}
  lock(true);const {chunks,...stageBase}=base;const result=await request('stage',{...stageBase,events});
  if(!result?.ok||!Array.isArray(result.rows)||result.rows.length!==rows.length||!result.rows.every(x=>x&&typeof x.id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x.id)&&['staged','duplicate'].includes(x.outcome))){stageUncertain=true;lock(false);message.textContent=(result?.error||'無法確認送件')+'；請重送相同原批或下載備份。';return;}
  stageUncertain=false;lock(false);
  message.textContent='已新增 '+result.rows.filter(x=>x.outcome==='staged').length+' 筆待審；重複 '+result.rows.filter(x=>x.outcome==='duplicate').length+' 筆不覆寫。尚未上架。';
  rows=[];sourcePending=false;if(monthQueue)monthQueue.done=true;render();filter.value='pending';await load();
 }
 section.append(source,monthStatus,nextMonthBatch,skipMonthBatch,finishMonthBatch,sourceHint,preview,fallback,manual,drafts,save,backupHint,exportDraft,label('匯入未送件草稿 JSON',backupFile),message);
 const queue=el('section'),filter=select(statuses),list=el('div'),detail=el('div'),qmsg=status(),more=btn('下一頁',()=>void load(true));more.hidden=true;
 let cursor=null,version=0,detailVersion=0,loadingQueue=false;
 const refresh=btn('重新整理',()=>void load());
 queue.append(el('h2','2. 活動審核'),label('審核狀態',filter),refresh,qmsg,list,more,detail);
 function syncQueue(){
  const locked=reviewBusy||loadingQueue;
  filter.disabled=refresh.disabled=more.disabled=locked;
  for(const n of list.querySelectorAll('button'))n.disabled=locked;
  for(const n of detail.querySelectorAll('fieldset'))n.disabled=locked;
 }
 function clearQueue(){cursor=null;list.replaceChildren();detail.replaceChildren();detailVersion++;more.hidden=true;}
 async function load(append=false,afterReview=false){
  if(reviewBusy&&!afterReview)return false;
  const seq=++version;if(!append)clearQueue();
  loadingQueue=true;syncQueue();more.hidden=true;qmsg.textContent='讀取中';
  const r=await request('inbox',{reviewStatus:filter.value,after:cursor});
  if(seq!==version)return false;
  loadingQueue=false;
  if(!r?.ok||!Array.isArray(r.rows)){clearQueue();syncQueue();qmsg.textContent=(r?.error||'無法讀取')+'；請重新整理';return false;}
  for(const row of r.rows)list.append(btn((row.record?.name||'未命名')+'｜'+(row.record?.city||'')+'｜'+(row.record?.start_date||''),()=>show(row)));
  cursor=r.next??null;more.hidden=!cursor;syncQueue();qmsg.textContent=list.children.length?'已顯示 '+list.children.length+' 筆':'目前沒有活動';return true;
 }
 function show(row){
  if(reviewBusy||loadingQueue)return;
  const seq=++detailVersion,r=row.record??{},msg=status(),controls=el('fieldset'),lat=input('number',row.public_snapshot?.latitude),lon=input('number',row.public_snapshot?.longitude),recruit=select({unknown:'未確認',open:'招募中',closed:'停止招募'});
  lat.step=lon.step='any';lat.min=20;lat.max=27;lon.min=117;lon.max=125;
  detail.replaceChildren(el('h3',r.name||'未命名'),el('p',statuses[row.review_status]||''),el('p',[r.organizer,r.city,r.address,r.start_date,r.end_date,'截止：'+(r.deadline||'未確認')].join('｜')),el('p','費用：'+(r.fee||'未提供')),el('p','原文證據：'+(r.evidence||'')),el('p',(row.issues??[]).map(x=>issues[x]||x).join('；')),safeLink(r.source_url,'開啟 Facebook 原串核對'),safeLink(r.application_url,'開啟原報名網址核對'));
  const consent=input('checkbox'),source=input('checkbox'),location=input('checkbox'),confirmed=input('checkbox');
  // A location acknowledgement applies only to the currently entered coordinates.
  for(const n of [lat,lon])n.addEventListener('input',()=>{if(location.checked){location.checked=false;msg.textContent='座標已變更，請重新核對日期、地址及地圖座標';}});
  async function submit(action,change){
   if(reviewBusy||loadingQueue||seq!==detailVersion)return;
   if(busy){msg.textContent='月串整理或送件進行中，請完成後再審核';return;}
   reviewBusy=true;syncQueue();syncControls();qmsg.textContent='審核儲存中，請稍候';
   const result=await request('review',{eventId:row.id,revision:row.revision,action,change});
   const expected={approve:'active',pause:'paused',reject:'rejected',correct:'pending',reopen:'pending'}[action];
   if(result?.ok&&result.reviewStatus===expected&&result.revision===row.revision+1){
    filter.value=expected;const loaded=await load(false,true);
    qmsg.textContent=loaded?'審核已儲存，請查看最新狀態':'審核已儲存，但清單未讀取成功；請重新整理核對';
   }else{
    // A lost or malformed receipt may follow a committed transaction.
    // Discard all stale row actions and require a fresh read before another write.
    clearQueue();qmsg.textContent=(result?.error||'審核未確認，請核對最新狀態')+'；請重新整理後核對各狀態，不要重送舊審核';
   }
   reviewBusy=false;syncQueue();syncControls();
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
  if(row.review_status==='rejected'){
   controls.append(el('p','復原原收件為待審，保留原文、活動識別及歷史紀錄，不會自動上架。'),label('確認恢復原收件為待審',confirmed),btn('恢復待審',()=>{
    if(!confirmed.checked){msg.textContent='請先勾選確認';return;}void submit('reopen',{});
   }));
  }
  detail.append(controls,msg);
 }
 filter.addEventListener('change',()=>void load());
 root.replaceChildren(section,queue,mountOwnLocation({request,getSessions,setWriteBusy:value=>{ownWriteBusy=value;syncControls();}}));render();return load();
}

const ownCities='台北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 台中市 彰化縣 南投縣 嘉義市 嘉義縣 雲林縣 台南市 高雄市 屏東縣 宜蘭縣 花蓮縣 台東縣 澎湖縣 金門縣 連江縣'.split(' ');
const validOwnId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(id);
// Uses fresh owner-only location reads; the dashboard list is only a selector,
// never a source of verified venue or revision. No registration mutation.
function mountOwnLocation({request,getSessions,setWriteBusy}){
 const section=el('section'),chooser=select({'':'請先載入場次清單'}),id=input('text'),msg=status(),detail=el('div');
 id.maxLength=120;
 let epoch=0,busy=false,listEpoch=0,listLoading=false;
 function syncOwnControls(){id.disabled=chooser.disabled=read.disabled=busy;loadList.disabled=busy||listLoading;}
 const loadList=btn('載入自家場次清單',async()=>{
  if(busy||listLoading)return;
  const seq=++listEpoch;listLoading=true;syncOwnControls();
  try{
   const rows=typeof getSessions==='function'?await getSessions():[];
   if(seq!==listEpoch)return;
   chooser.replaceChildren();const placeholder=el('option','請選擇場次');placeholder.value='';chooser.append(placeholder);
   for(const row of Array.isArray(rows)?rows:[]){
    if(!validOwnId(row?.id)||typeof row.name!=='string')continue;
    const option=el('option',row.name+'｜'+row.id);option.value=row.id;chooser.append(option);
   }
   if(chooser.options.length===1)msg.textContent='清單無資料，可直接輸入場次編號';
  }catch{if(seq===listEpoch)msg.textContent='場次清單讀取失敗，可直接輸入場次編號';}
  finally{if(seq===listEpoch){listLoading=false;syncOwnControls();}}
 });
 function reset(){epoch++;detail.replaceChildren();msg.textContent='請讀取場次最新定位';}
 chooser.addEventListener('change',()=>{id.value=chooser.value;reset();});
 id.addEventListener('input',()=>{chooser.value='';reset();});
 const read=btn('讀取自家場次定位',()=>void load());
 async function load(afterWrite=false){
  if(busy&&!afterWrite)return false;
  const sessionId=id.value.trim(),seq=++epoch;detail.replaceChildren();
  if(!validOwnId(sessionId)){msg.textContent='請選擇場次或輸入正確場次編號';return false;}
  msg.textContent='讀取最新場次及定位';
  const r=await request('own-location-read',{sessionId});
  if(seq!==epoch)return false;
  if(!r?.ok||r.session?.id!==sessionId||!Number.isInteger(r.revision)||r.revision<0||r.revision>=2147483647||
    (r.location===null?r.revision!==0:!r.location||r.location.revision!==r.revision||typeof r.location.enabled!=='boolean')){
   msg.textContent=r?.error||'無法確認定位資料';return false;
  }
  const s=r.session,l=r.location;
  const currentVenue=typeof s.venue==='string'&&s.venue.trim()&&typeof s.region==='string';
  const eligible=!!currentVenue&&['報名中','開放中'].includes(s.status)&&(s.force_cancel===false||s.force_cancel==null);
  const match=!!l&&l.verified_venue===s.venue&&l.verified_region===s.region;
  const active=!!l&&l.enabled&&match&&eligible;
  const city=select(Object.fromEntries([['','請選擇縣市'],...ownCities.map(c=>[c,c])]));
  const address=input('text',match?l.address:'');
  const lat=input('number',match?l.latitude:''),lon=input('number',match?l.longitude:'');
  if(match)city.value=l.city;
  address.maxLength=240;lat.min=20;lat.max=27;lon.min=117;lon.max=125;lat.step=lon.step='any';
  const verify=input('checkbox'),pause=input('checkbox'),controls=el('fieldset');
  for(const n of [city,address,lat,lon])n.addEventListener('input',()=>{verify.checked=false;});
  detail.append(el('h3',s.name||sessionId),el('p','原場次：'+[s.venue||'未填場地',s.region||'未填區域',s.status||'未知狀態'].join('｜')),
   el('p',active?'定位已啟用（實際顯示仍依日期篩選）':l?'定位已停用，須重新核對':'尚未設定定位'));
  if(l&&!match)detail.append(el('p','原場地已變更，舊地址及座標不沿用。'));
  async function save(action,change){
   if(busy||seq!==epoch)return;
   busy=true;setWriteBusy(true);controls.disabled=true;syncOwnControls();msg.textContent='定位儲存中，請稍候';
   try{
    const result=await request('own-location-review',{sessionId,revision:r.revision,action,change});
    // Keep selector and close guard locked through the readback, not just the POST.
    detail.replaceChildren();epoch++;
    if(result?.ok&&result.revision===r.revision+1&&result.enabled===(action==='verify')){
     const loaded=await load(true);
     msg.textContent=loaded?'定位已儲存，已讀取最新定位':'定位已儲存，但回讀失敗；請重新讀取定位後再操作';
    }else msg.textContent=(result?.error||'無法確認儲存結果')+'；請重新讀取定位後再操作';
   }finally{busy=false;syncOwnControls();setWriteBusy(false);}
  }
  if(eligible){
   controls.append(label('自家場次縣市',city),label('自家場次公開地址',address),label('自家場次緯度',lat),label('自家場次經度',lon),label('已核對原場地及地址座標，同意公開',verify),btn('核對並啟用定位',()=>{
    if(!verify.checked||!city.value||!address.value.trim()||!lat.value||!lon.value||!lat.checkValidity()||!lon.checkValidity()){
     msg.textContent='請核對原場地及完整地址座標';return;
    }
    void save('verify',{verified:true,verified_venue:s.venue,verified_region:s.region,city:city.value,address:address.value.trim(),latitude:Number(lat.value),longitude:Number(lon.value)});
   }));
  }else controls.append(el('p','場次未公開、已取消或缺少場地，不能啟用定位。請回原場次管理修正。'));
  if(active)controls.append(label('確認暫停自家活動地圖定位',pause),btn('暫停自家活動定位',()=>{
   if(!pause.checked){msg.textContent='請先確認暫停定位';return;}void save('pause',{});
  }));
  detail.append(controls);msg.textContent='已讀取場次最新定位';return true;
 }
 section.append(el('h2','3. 兔彼樂自家活動定位'),el('p','只管理地圖定位，不修改原報名、費用或活動資料。請由場次清單選擇，並核對實際地址座標。'),loadList,label('自家場次清單',chooser),label('自家場次編號',id),read,msg,detail);
 return section;
}
