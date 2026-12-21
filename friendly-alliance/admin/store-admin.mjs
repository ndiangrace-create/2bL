import {parseStoreCsv,previewStoreRows,storeCities,validStoreUrl,headerTemplate,offerHeaderTemplate} from './store-import-preview.mjs';
import {readRosterXlsx} from './xlsx-preview.mjs';
const stateNames={pending:'待審核',discussing:'洽談中',active:'合作中',paused:'暫停'};
const collaborationNames={consignment:'商品寄賣',rental:'格位出租',residency:'品牌進駐',popup:'快閃活動',workshop:'課程或體驗',cross_promotion:'跨店合作'};
const sourceNames={application:'店家自行申請',manual:'管理員手動新增',import:'批次匯入'};
const reviewNames={status:'狀態調整',verify_consignment_url:'寄賣網址核對',correct_consignment_url:'寄賣網址更正',correct_profile:'公開資料更正',correct_offer:'合作條件更正',correct_contact:'私人聯絡資料更正',remove_offer:'停止合作方式',photo_consent:'個別照片授權',public_consent:'公開同意紀錄',intake_manual:'手動收件',intake_import:'批次收件'};
const outcomes={added:'已新增',duplicate:'已有店家，不覆寫',invalid:'資料需修正',replayed:'已處理'};
const nextStates={pending:['discussing','active','paused'],discussing:['active','paused'],active:['paused'],paused:['discussing','active']};
const field=(tag,text)=>{const el=document.createElement(tag); if(text!=null)el.textContent=text; return el;};
const button=(name,fn)=>{const el=field('button',name);el.type='button';el.addEventListener('click',fn);return el;};


// Only the exact server preview can be confirmed; no default accounts or
// automatic scheduling. Dates are explicitly Taiwan time on all devices.
async function mountScheduleReview(panel,{request,alive,campaignId,storeRevision,lockParent}){
 const status=field('p','讀取可用發布帳號…');status.setAttribute('role','status');
 panel.replaceChildren(field('h4','審核與排程'),status);
 const options=await request('readFriendlySocialScheduleOptions',{campaignId,storeRevision});
 if(!alive())return;
 if(!options?.ok||options.campaignId!==campaignId||options.storeRevision!==storeRevision||
    !Number.isSafeInteger(options.postRevision)||options.postRevision<1||!options.accounts){
  status.textContent=options?.error||'無法確認目前草稿，請重新預覽。';return;
 }
 const names={facebook:'Facebook',instagram:'Instagram',threads:'Threads'};
 const keys={facebook:'facebookPageId',instagram:'instagramId',threads:'threadsId'};
 const label=(txt,input)=>{const el=field('label',txt);el.append(input);return el;};
 const selects={};
 const form=field('div'),review=field('div');
 for(const p of Object.keys(names)){
  const select=field('select');select.append(new Option('不發布此平台',''));
  const rows=options.accounts[p];
  if(Array.isArray(rows))for(const a of rows){
   if(typeof a?.id==='string'&&/^[0-9]{1,40}$/.test(a.id)&&typeof a.label==='string')
    select.append(new Option(a.label+'（'+a.id+'）',a.id));
  }
  select.disabled=select.options.length===1;selects[p]=select;form.append(label(names[p]+' 發布帳號',select));
 }
 if(Object.values(selects).every(s=>s.disabled)){status.textContent='目前沒有可用的已連結帳號，請先至社群管理確認。';return;}
 const when=field('input');when.type='datetime-local';when.step='60';
 const tags=field('input');tags.type='text';tags.maxLength=2500;tags.placeholder='#友善店家 #市集';
 form.append(label('發布日期時間（台灣時間）',when),label('Hashtag（空格分隔）',tags));
 const read=()=>{
  const platforms=Object.keys(names).filter(p=>selects[p].value),destinations=Object.fromEntries(platforms.map(p=>[keys[p],selects[p].value]));
  const time=/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(when.value)?new Date(when.value+':00+08:00'):null;
  const hashtags=tags.value.trim().split(/\s+/).filter(Boolean);
  if(!platforms.length||!time||!Number.isFinite(+time)||+time<=Date.now()||!hashtags.length||hashtags.length>30||
   new Set(hashtags).size!==hashtags.length||hashtags.some(x=>!/^#[\p{L}\p{N}_]{1,80}$/u.test(x)))return null;
  return {campaignId,storeRevision,postRevision:options.postRevision,platforms,destinations,scheduledAt:time.toISOString(),hashtags};
 };
 let generation=0,confirming=false;
 const invalidate=()=>{if(confirming)return;++generation;review.replaceChildren();status.textContent='設定已變更，請重新預覽。';preview.disabled=false;};
 form.addEventListener('input',invalidate);form.addEventListener('change',invalidate);
 const preview=button('預覽正式排程',async()=>{
  const input=read();if(!input){status.textContent='請確認至少一個發布帳號、未來的台灣時間及 Hashtag。';return;}
  const seq=++generation;review.replaceChildren();preview.disabled=true;status.textContent='核對當前店家素材與排程…';
  const r=await request('previewFriendlySocialSchedule',input);
  if(!alive()||seq!==generation)return;
  preview.disabled=false;
  const v=r?.review;
  if(!r?.ok||r.campaignId!==campaignId||r.postRevision!==input.postRevision||r.storeRevision!==storeRevision||
    !/^[a-f0-9]{64}$/.test(r.previewFingerprint||'')||typeof v?.body!=='string'||
    !/^https:\/\/2bl-v7\.ndiangrace\.workers\.dev\/friendly-alliance\/photo\/[a-f0-9-]{36}$/.test(v.coverUrl||'')||
    v.scheduledAt!==input.scheduledAt||JSON.stringify(v.platforms)!==JSON.stringify(input.platforms)||
    JSON.stringify(v.hashtags)!==JSON.stringify(input.hashtags)||
    input.platforms.some(p=>v.destinations?.[keys[p]]!==input.destinations[keys[p]])){
   status.textContent=r?.error||'排程預覽不符，請重新讀取草稿。';return;
  }
  status.textContent='尚未建立排程，請逐項核對。';
  const text=field('textarea');text.readOnly=true;text.rows=6;text.value=v.body;text.style.cssText='width:100%;max-width:100%;font:inherit';text.setAttribute('aria-label','正式排程文案');
  const img=field('img');img.alt='正式排程授權封面';img.referrerPolicy='no-referrer';img.style.cssText='max-width:100%;max-height:240px;object-fit:contain';
  const imageStatus=field('p','載入授權封面…'),check=field('input');check.type='checkbox';check.style.cssText='width:20px;min-height:20px';
  let imageReady=false;
  const refresh=()=>{confirm.disabled=confirming||!imageReady||!check.checked;};
  const confirm=button('確認審核並建立排程',async()=>{
   if(confirm.disabled||!alive()||seq!==generation||JSON.stringify(read())!==JSON.stringify(input))return;
   confirming=true;refresh();lockParent(true);preview.disabled=true;
   for(const el of [...Object.values(selects),when,tags,check])el.disabled=true;
   status.textContent='正在建立排程…';
   const result=await request('scheduleFriendlySocialDraft',{...input,previewFingerprint:r.previewFingerprint});
   if(!alive())return;
   lockParent(false);
   review.replaceChildren();
   if(result?.ok&&result.campaignId===campaignId&&result.postStatus==='scheduled'&&result.revision===input.postRevision+1){
    status.textContent='已建立排程，尚未發布。請至原社群管理核對。';
   }else status.textContent=(result?.error||'無法確認排程結果')+'。請重新預覽草稿或至原社群管理核對，不要直接重送。';
  });
  confirm.disabled=true;check.addEventListener('change',refresh);
  img.addEventListener('load',()=>{imageReady=true;imageStatus.textContent='請確認這張授權封面。';refresh();},{once:true});
  img.addEventListener('error',()=>{imageReady=false;imageStatus.textContent='封面無法載入，不可建立排程。';refresh();},{once:true});
  const local=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'medium',timeStyle:'short'}).format(new Date(v.scheduledAt));
  review.replaceChildren(field('h4','最後核對'),field('p','台灣時間：'+local),...input.platforms.map(p=>field('p',names[p]+'｜'+String(v.labels?.[p]||input.destinations[keys[p]])+'（'+input.destinations[keys[p]]+'）')),text,field('p',v.hashtags.join(' ')),img,imageStatus,label('我已核對文案、圖片、帳號及時間',check),confirm);
  // A new exact review must retrieve the current authorized image, not reuse
  // an already decoded image from the earlier preview of this same URL.
  const reviewNonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  img.src=v.coverUrl+'?review='+reviewNonce;
 });
 panel.append(form,preview,review);status.textContent='請選擇發布帳號、時間與 Hashtag；預覽不會儲存排程。';
}

// Read the existing owner-only projection before approving. Never place these
// private fields in public-map or social-preview markup, and never render HTML
// supplied by a shop. Review history is limited to the server's newest 20.
function storeReviewSummary(s){
 const section=field('div');
 const textRow=(label,value)=>field('p',label+'：'+(typeof value==='string'&&value.trim()?value:'未提供'));
 const listText=value=>Array.isArray(value)?value.filter(x=>typeof x==='string').join('、'):'';
 section.append(field('h4','店家申請資料'),textRow('收件來源',sourceNames[s.source]),
  textRow('店家類型',s.store_type),textRow('營業時間',s.hours),textRow('店家簡介',s.description),
  textRow('適合商品類別',listText(s.product_categories)));
 const website=textRow('官網或社群',s.website);
 if(typeof s.website==='string'&&validStoreUrl(s.website)){
  const link=field('a','開啟官網或社群核對');link.href=s.website;link.target='_blank';link.rel='noopener noreferrer';
  website.append(document.createTextNode(' '),link);
 }
 section.append(website,field('h4','合作方式與條件（管理員核對）'));
 const offers=Array.isArray(s.offers)?s.offers:[];
 if(!offers.length)section.append(field('p','未提供合作方式。'));
 for(const offer of offers){
  section.append(field('h5',collaborationNames[offer.kind]||'其他合作'),
   textRow('合作條件（不公開）',offer.private_terms),
   textRow('公開合作說明',offer.public_terms),textRow('團友優惠',offer.benefit));
  if(offer.benefit_start||offer.benefit_end) section.append(textRow('優惠期間',[offer.benefit_start||'未設定開始日',offer.benefit_end||'未設定結束日'].join(' 至 ')));
  if(offer.once_per_brand===true)section.append(field('p','每品牌限一次（資格核銷尚未提供）'));
 }
 const history=field('details');
 history.append(field('summary','最近審核紀錄（僅管理員）'));
 const reviews=Array.isArray(s.recent_reviews)?s.recent_reviews:[];
 if(!reviews.length)history.append(field('p','目前沒有管理員審核紀錄。'));
 for(const r of reviews){
  const date=new Date(r.created_at);
  const time=Number.isFinite(+date)?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'short',timeStyle:'short'}).format(date):'時間未提供';
  history.append(field('p',time+'｜'+(reviewNames[r.action]||'審核')+'｜'+(stateNames[r.previous_status]||'初次收件')+' → '+(stateNames[r.next_status]||'未提供')));
  if(typeof r.note==='string'&&r.note.trim())history.append(textRow('審核備註（不公開）',r.note));
 }
 section.append(field('h4','內部資料（不公開）'),textRow('內部備註',s.contact?.internal_notes),history);
 return section;
}

// Host must inject the authenticated owner transport. No embedded secrets or
// alternate login. Without the host this isolated page cannot write anything.
export function mountStoreAdmin(root,{call}){
  const get=(id)=>root.querySelector('#'+id);
  const file=get('store-file'),preview=get('import-preview'),confirmation=get('import-confirm'),importStatus=get('import-status');
  const picker=get('queue-state'),items=get('queue-items'),detail=get('store-detail'),more=get('queue-more'),queueStatus=get('queue-status');
  let reviewView=0, queueId=0,fileId=0,selected='',cursor=null,current=[],previewRows=[],importing=false;
  const request=async (action,payload)=>{
    try{return await call(action,payload);}catch{return {ok:false,error:'連線未完成，請再試一次'};}
  };
  const journalRows=(target,result,storeId,paged=false,after=null)=>{
    const names={pending:'待核對',registered:'已登記',removed:'已確認補償'};
    target.replaceChildren(field('p',paged?'目前待核對共 '+result.pending+' 筆；本頁 '+result.rows.length+' 筆（依識別碼排序）。':'待核對共 '+result.pending+' 筆；最多顯示50筆，優先列入待核對紀錄。'));
    for(const row of result.rows){
      const entry=field('div'),out=field('p');out.setAttribute('role','status');
      entry.append(field('p',row.photoId+'｜'+(names[row.state]||'未知')+'｜'+row.createdAt));
      if(row.state==='pending'){
        const check=button('核對私人儲存',async()=>{
          check.disabled=true;out.textContent='核對中…';cleanup.replaceChildren();
          const r=await request('inspectFriendlyPhotoUpload',{storeId,photoId:row.photoId});
          if(!entry.isConnected)return;
          check.disabled=false;
          if(!r?.ok||r.photoId!==row.photoId){out.textContent=r?.error||'無法核對';return;}
          out.textContent=(r.storage==='readable'?'私人儲存可讀取':'私人儲存讀取未確認')+'｜'+
            (r.linked?'資料庫已登記':'資料庫未登記')+'｜'+(r.storeExists?'店家存在':'店家已不存在')+'｜'+
            (names[r.state]||'未知')+'。僅供核對，不代表可刪除。';
          if(r.cleanupReady===true){
            const note=field('textarea');note.maxLength=760;note.setAttribute('aria-label','補償重試原因');
            const confirmed=field('input');confirmed.type='checkbox';const label=field('label','確認僅重試已鎖定的未登記物件');label.prepend(confirmed);
            const retry=button('重試安全補償',async()=>{
              if(!note.value.trim()||!confirmed.checked){out.textContent='請填寫補償原因及勾選確認';return;}
              retry.disabled=true;check.disabled=true;out.textContent='重試補償中…';
              const result=await request('retryFriendlyPhotoCleanup',{storeId,photoId:row.photoId,note:note.value.trim(),confirmed:true});
              if(!entry.isConnected)return;
              check.disabled=false;cleanup.replaceChildren();
              out.textContent=result?.ok&&result.photoId===row.photoId&&result.state==='removed'?'已確認補償，請重新讀取對帳紀錄。':(result?.error||'補償未確認，請重新核對');
            });
            cleanup.append(field('p','此紀錄已在登記前安全鎖定，只能重試原未登記物件，不會清除已入庫照片。'),note,label,retry);
          }
        });
        const cleanup=field('div');entry.append(check,out,cleanup);
      }
      target.append(entry);
    }
    if(paged||result.pending>result.rows.filter(x=>x.state==='pending').length){
      const navigation=field('div'),status=field('p');status.setAttribute('role','status');
      let busy=false;
      const load=async(cursor,mode=true)=>{
        if(busy)return;busy=true;
        for(const b of navigation.querySelectorAll('button'))b.disabled=true;
        status.textContent='讀取中…';
        const r=await request('readFriendlyPhotoUploadAttempts',mode?{storeId,pendingAfter:cursor}:{storeId});
        if(!navigation.isConnected)return;
        busy=false;for(const b of navigation.querySelectorAll('button'))b.disabled=false;
        if(!r?.ok||!Array.isArray(r.rows)){status.textContent=r?.error||'無法讀取對帳紀錄';return;}
        journalRows(target,r,storeId,mode,cursor);
      };
      if(!paged)navigation.append(button('分頁查看全部待核對',()=>load(null)));
      else {
        if(result.nextCursor)navigation.append(button('下一頁待核對',()=>load(result.nextCursor)));
        if(after!==null)navigation.append(button('回第一頁待核對',()=>load(null)));
        navigation.append(button('返回近期對帳紀錄',()=>load(null,false)),
          field('p','每頁即時讀取；如有新收件或狀態變動，請回第一頁重新核對。'));
      }
      navigation.append(status);target.append(navigation);
    }
  };
  // Explicit read-only query; no bulk deletion or implicit changes to the detail form.
  const overview=field('details'),overviewRows=field('div'),overviewStatus=field('p');
  overviewStatus.setAttribute('role','status');
  overview.append(field('summary','跨店照片待核對總覽（僅管理員）'),
   field('p','僅顯示仍待核對的店家。可能仍在處理或結果不明，不能據此刪除照片。店家已不存在也會保留紀錄。'));
  let overviewCursor=null,overviewLoading=false;
  const readOverview=async(append=false)=>{
    if(overviewLoading)return;
    overviewLoading=true;overviewRead.disabled=overviewMore.disabled=true;
    if(!append){overviewCursor=null;overviewRows.replaceChildren();}
    overviewStatus.textContent='讀取中…';
    const r=await request('readFriendlyPhotoUploadOverview',{after:overviewCursor});
    if(!root.isConnected)return;
    overviewLoading=false;overviewRead.disabled=overviewMore.disabled=false;
    if(!r?.ok||!Array.isArray(r.rows)){
      overviewStatus.textContent=r?.error||'無法讀取跨店對帳';overviewMore.hidden=!overviewCursor;return;
    }
    overviewCursor=r.nextCursor;
    for(const x of r.rows){
      const entry=field('div'),date=new Date(x.oldestAt);
      const oldest=Number.isFinite(+date)?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'short',timeStyle:'short'}).format(date):'時間未確認';
      entry.append(field('p',(x.name??'店家已不存在')+'｜待核對 '+x.pending+' 筆'),
       field('p','店家識別碼：'+x.storeId+'｜'+(stateNames[x.storeStatus]||'無店家資料')+'｜最早：'+oldest+'（台灣時間）'));
      const results=field('div');
      const open=button('讀取此店家照片紀錄',async()=>{
        open.disabled=true;results.replaceChildren(field('p','讀取中…'));
        const r=await request('readFriendlyPhotoUploadAttempts',{storeId:x.storeId});
        if(!entry.isConnected)return;
        open.disabled=false;
        if(!r?.ok||!Array.isArray(r.rows)){results.replaceChildren(field('p',r?.error||'無法讀取對帳紀錄'));return;}
        journalRows(results,r,x.storeId);
      });
      entry.append(open,results);
      overviewRows.append(entry);
    }
    overviewMore.hidden=!overviewCursor;
    overviewStatus.textContent=overviewRows.childElementCount?'已列出 '+overviewRows.childElementCount+' 間待核對店家'+(overviewCursor?'，可繼續載入':''):'目前沒有待核對店家。';
  };
  const overviewRead=button('讀取跨店照片待核對',()=>void readOverview());
  const overviewMore=button('載入更多待核對店家',()=>void readOverview(true));overviewMore.hidden=true;
  overview.append(overviewRead,overviewStatus,overviewRows,overviewMore);
  queueStatus.insertAdjacentElement('beforebegin',overview);
  const templates=field('div');
  const downloadTemplate=(name,text)=>{
    const href=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/csv;charset=utf-8'}));
    const link=field('a');link.href=href;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
  };
  templates.append(button('下載基本 CSV 範本',()=>downloadTemplate('2BL-店家名單.csv',headerTemplate)),
    button('下載含各合作優惠 CSV 範本',()=>downloadTemplate('2BL-店家名單含合作優惠.csv',offerHeaderTemplate)),
    field('p','合作優惠須使用對應合作方式欄名；日期填 YYYY-MM-DD，限一次填是或否。所有匯入均為待審，不會自動公開。'));
  file.insertAdjacentElement('afterend',templates);
  file.addEventListener('change',async()=>{
    const seq=++fileId;
    previewRows=[];preview.replaceChildren();confirmation.disabled=true;
    const selectedFile=file.files?.[0];
    if(!selectedFile){importStatus.textContent='';return;}
    importStatus.textContent='正在讀取新名單，尚未儲存。';
    try{
      const excel=/\.xlsx$/i.test(selectedFile.name);
      if(!excel&&!/\.csv$/i.test(selectedFile.name))throw new Error('請選 Excel (.xlsx) 或 UTF-8 CSV。');
      if(!excel&&selectedFile.size>250000)throw new Error('CSV 檔案超過 250 KB，請拆成多個名單。');
      const rows=previewStoreRows(excel?await readRosterXlsx(selectedFile):parseStoreCsv(await selectedFile.text()));
      if(seq!==fileId)return;
      previewRows=rows;
      for(const r of rows){
        const li=field('li','第 '+r.line+' 行｜'+(r.name||'未填店名')+'｜'+(r.issues.join('、')||r.city));
        for(const [kind,offer] of Object.entries(r.request?.shop.offer_details||{})){
          const summary=field('details');summary.append(field('summary',collaborationNames[kind]+'｜合作條件預覽'));
          for(const [key,label] of Object.entries({private_terms:'私人條件（不公開）',public_terms:'公開說明',benefit:'團友優惠',benefit_start:'優惠開始日',benefit_end:'優惠結束日',once_per_brand:'每品牌限一次'})){
            if(Object.hasOwn(offer,key))summary.append(field('p',label+'：'+(typeof offer[key]==='boolean'?(offer[key]?'是':'否'):offer[key])));
          }
          li.append(summary);
        }
        preview.append(li);
      }
      const n=rows.filter(r=>r.request).length;
      importStatus.textContent='可匯入 '+n+' 筆，需修正 '+(rows.length-n)+' 筆。尚未儲存。';
      confirmation.disabled=!n;
    }catch(e){if(seq===fileId)importStatus.textContent=e.message;}
  });
  confirmation.addEventListener('click',async()=>{
    const batch=previewRows.filter(r=>r.request);
    if(importing||!batch.length)return;
    if(new TextEncoder().encode(JSON.stringify(batch.map(x=>x.request))).length>290000){
      importStatus.textContent='名單內容過多，請拆成較小的檔案再匯入；本次尚未儲存。';return;
    }
    importing=true;file.disabled=true;confirmation.disabled=true;
    const r=await request('addFriendlyStoreRows',{source:'import',rows:batch.map(x=>x.request)});
    importing=false;file.disabled=false;
    if(!r?.ok||!Array.isArray(r.rows)||r.rows.length!==batch.length||r.rows.some((x,i)=>x?.row!==i+1||!Object.hasOwn(outcomes,x.outcome))){
      importStatus.textContent=r?.error||'無法確認匯入結果，請重試同一批；已處理的資料不會重複新增。';confirmation.disabled=false;return;
    }
    // Keep locally rejected rows visible alongside server results, in source order.
    let index=0;
    preview.replaceChildren(...previewRows.map(x=>field('li','第 '+x.line+' 行｜'+(x.name||'未填店名')+'｜'+(x.request?outcomes[r.rows[index++].outcome]:x.issues.join('、')))));
    const count=k=>r.rows.filter(x=>x.outcome===k).length;
    importStatus.textContent='匯入處理完畢。已新增 '+count('added')+' 筆待審店家；已有店家 '+count('duplicate')+' 筆；已處理 '+count('replayed')+' 筆；需修正 '+(count('invalid')+previewRows.length-batch.length)+' 筆。';
    previewRows=[];file.value='';picker.value='pending';await load();
  });
  const showDetail=async(id)=>{
    selected=id;
    for(const b of items.querySelectorAll('button')){if(b.dataset.storeId===id)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current');}
    const seq=++reviewView;
    detail.hidden=false;detail.replaceChildren(field('p','讀取店家中…'));
    const r=await request('readFriendlyStoreAdmin',{storeId:id});
    if(seq!==reviewView)return;
    if(!r?.ok){detail.replaceChildren(field('p',r?.error||'無法讀取店家'));return;}
    const s=r.store;
    const msg=field('p');msg.setAttribute('role','status');
    const posLat=field('input'),posLon=field('input'),note=field('input');
    const label=(txt,input)=>{const wrapper=field('label',txt);wrapper.append(input);return wrapper;};
    posLat.type=posLon.type='number';posLat.step=posLon.step='any';posLat.value=s.latitude??'';posLon.value=s.longitude??'';
    // Active coordinates cannot be changed by the status RPC. Make the
    // existing pause → correct → approve path explicit instead of silently
    // accepting unsaved input while a shop is already public.
    posLat.min='-90';posLat.max='90';posLon.min='-180';posLon.max='180';
    posLat.readOnly=posLon.readOnly=s.status==='active';
    const locationHint=field('p',s.status==='active'?'目前定位已公開；如需更正，請先暫停下架，再修改定位及核准上架。':'請核對店家地址及地圖定位，核准後才會公開。');
    const control=field('div');let saving=false;
    const reload=button('重新讀取店家（放棄未儲存修改）',()=>void showDetail(id));
    reload.hidden=true;
    const save=async(action,change,upload=false)=>{
      if(saving)return;
      saving=true;for(const b of control.querySelectorAll('button'))b.disabled=true;
      const result=upload?await request('uploadFriendlyStorePhoto',{storeId:id,revision:s.revision,...change}):await request('reviewFriendlyStore',{storeId:id,revision:s.revision,reviewAction:action,change});
      if(seq!==reviewView||!root.isConnected)return;
      if(result?.ok&&Object.hasOwn(stateNames,result.storeStatus)&&result.revision===s.revision+1){
        // Follow the saved status, not the old queue, and don't reopen a
        // stale detail if the owner changes queues during the list refresh.
        picker.value=result.storeStatus;
        const refreshed=load(),refreshView=reviewView;
        await refreshed;
        if(root.isConnected&&reviewView===refreshView)await showDetail(id);
        return;
      }
      const mustReload=result?.status===409||result?.status===503||!Number.isInteger(result?.status)||result?.ok===true;
      saving=mustReload;
      for(const b of control.querySelectorAll('button'))b.disabled=mustReload;
      reload.hidden=false;
      msg.textContent=(result?.error||'無法確認儲存結果')+(mustReload?'。請重新讀取並核對最新店家資料，避免重送舊審核。':'');
    };
    const consent=s.consent?'記錄撤回公開同意':'記錄公開同意';
    control.append(button(consent,()=>{
      if(!note.value.trim()){msg.textContent='請先寫下同意或撤回的依據。';note.focus();return;}
      void save('public_consent',{consent:!s.consent,note:note.value});
    }));
    for(const to of nextStates[s.status]??[]){
      control.append(button(to==='active'?'核准上地圖':to==='paused'?'暫停下架':stateNames[to],()=>{
        if(to==='active'&&!s.consent){msg.textContent='尚未取得公開同意，請先記錄同意來源；店家不會上架。';note.focus();return;}
        if(to==='active'&&(!posLat.value||!posLon.value)){msg.textContent='請先填寫店家定位。';return;}
        if(to==='active'&&(!posLat.checkValidity()||!posLon.checkValidity()||!Number.isFinite(Number(posLat.value))||!Number.isFinite(Number(posLon.value)))){msg.textContent='定位座標超出範圍，請重新核對。';return;}
        void save('status',{status:to,...(note.value.trim()?{note:note.value}:{}),
          ...(to==='active'?{latitude:Number(posLat.value),longitude:Number(posLon.value)}:{})});
      }));
    }
    const consignment=s.offers?.find(o=>o.kind==='consignment');
    if(consignment&&validStoreUrl(consignment.application_url)){
      const link=field('a','開啟店家自有表單核對');
      link.href=consignment.application_url;link.target='_blank';link.rel='noopener noreferrer';
      const attestation=field('input');attestation.type='checkbox';
      control.append(field('p',consignment.verified?'寄賣表單已核對':'寄賣表單尚未核對'),link,
        label('我已核對這個網址，可供品牌使用',attestation),button('記錄表單已核對',()=>{
          if(!attestation.checked){msg.textContent='請先開啟店家自有表單，核對內容與可使用狀態。';return;}
          void save('verify_consignment_url',{url:consignment.application_url});
        }));
    }
    if(consignment&&s.status!=='active'){
      const newUrl=field('input');newUrl.type='url';newUrl.maxLength=1500;newUrl.value=consignment.application_url||'';
      const confirmed=field('input');confirmed.type='checkbox';
      const correction=field('details');
      correction.append(field('summary','更正寄賣報名網址'),field('p','僅更正店家原有的外部報名網址；留空可移除。儲存後舊核對失效，須另行核對新網址，且不會自動上架。'),
        label('新的寄賣報名網址',newUrl),label('確認更正並取消原網址核對',confirmed),button('儲存寄賣網址更正',()=>{
          const url=newUrl.value.trim();
          if(url&&!validStoreUrl(url)){msg.textContent='寄賣網址請用有效 HTTPS 網址，不可含登入資訊。';return;}
          if(url===(consignment.application_url||'')){msg.textContent='網址尚未更改。';return;}
          if(!confirmed.checked||!note.value.trim()){msg.textContent='請填寫審核備註並確認更正。';return;}
          void save('correct_consignment_url',{url,note:note.value});
        }));
      control.append(correction);
    }else if(consignment)control.append(field('p','若要更正寄賣網址，請先暫停下架。'));
    if(s.status!=='active'){
      const editor=field('details'),inputs={};
      editor.append(field('summary','更正店家公開資料'),field('p','更正後仍不上架，原公開同意失效，須重新記錄同意。若縣市或地址有變，須重新核對定位。私人聯絡資料與合作網址不會改動。'));
      for(const [key,caption,max] of [['name','店家名稱',240],['city','所在縣市',240],['address','店面地址',240],['hours','營業時間',240],['store_type','店家類型',240],['description','店家簡介',1800],['website','官網或社群網址',1500],['categories','商品類別（以頓號分隔）',520]]){
        const input=field(key==='description'?'textarea':key==='city'?'select':'input');
        if(key==='city'){
          const current=String(s.city||'').replace('台','臺');
          for(const city of storeCities){const option=field('option',city);option.value=city;input.append(option);}
          input.value=current;
        }else{
          input.maxLength=max;input.value=key==='categories'?(s.product_categories||[]).join('、'):(s[key]||'');
          if(key==='website')input.type='url';
        }
        inputs[key]=input;editor.append(label('更正'+caption,input));
      }
      const agreed=field('input');agreed.type='checkbox';
      editor.append(label('已核對更正內容並同意重新取得公開同意',agreed),button('儲存店家公開資料更正',()=>{
        const change=Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.value.trim()]));
        change.categories=change.categories.split(/[、,，]/).map(x=>x.trim()).filter(Boolean);
        if(!change.name||!change.city||!change.address||change.categories.length>12||change.categories.some(x=>x.length>40)||(change.website&&!validStoreUrl(change.website))){
          msg.textContent='請確認店名、縣市、地址、HTTPS 網址及商品類別（最多12項，每項40字）。';return;
        }
        if(!agreed.checked||!note.value.trim()){msg.textContent='請填寫審核備註並確認公開資料更正。';return;}
        void save('correct_profile',{...change,note:note.value});
      }));
      control.append(editor);
    }else control.append(field('p','若要更正店家公開資料，請先暫停下架。'));

    if(s.status!=='active'){
      const editor=field('details');
      editor.append(field('summary','編輯各合作方式'),field('p','每次新增或編輯一種合作方式。私人條件不公開；公開說明與優惠須重新取得公開同意。原寄賣網址及核對不變。'));
      const kind=field('select');
      for(const [key,caption] of Object.entries(collaborationNames))kind.append(new Option(caption,key));
      const inputs={};
      editor.append(label('編輯合作類型',kind));
      for(const [key,caption] of [['private_terms','合作私人條件'],['public_terms','合作公開說明'],['benefit','合作團友優惠'],['benefit_start','優惠開始日'],['benefit_end','優惠結束日']]){
        const input=field(key.startsWith('benefit_')?'input':'textarea');
        if(key.startsWith('benefit_'))input.type='date';else input.maxLength=1800;
        inputs[key]=input;editor.append(label(caption,input));
      }
      const once=field('input'),agreed=field('input');once.type=agreed.type='checkbox';
      const populate=()=>{
        const o=(s.offers||[]).find(x=>x.kind===kind.value)||{};
        for(const [k,input] of Object.entries(inputs))input.value=o[k]||'';
        once.checked=o.once_per_brand===true;agreed.checked=false;
      };
      kind.addEventListener('change',populate);populate();
      editor.append(label('每品牌限一次（僅記錄條件，尚無資格核銷）',once),label('確認合作更正並重新取得公開同意',agreed),button('儲存合作方式更正',()=>{
        const change=Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.value.trim()]));
        if((change.benefit_start&&change.benefit_end&&change.benefit_start>change.benefit_end)||(!change.benefit&&(change.benefit_start||change.benefit_end||once.checked))){
          msg.textContent='請確認團友優惠及有效日期。';return;
        }
        if(!agreed.checked||!note.value.trim()){msg.textContent='請填寫審核備註並確認合作更正。';return;}
        void save('correct_offer',{kind:kind.value,...change,once_per_brand:once.checked,note:note.value});
      }));
      control.append(editor);
      if((s.offers||[]).length>1){
        const removal=field('details'),selected=field('select'),confirmed=field('input');
        confirmed.type='checkbox';
        for(const o of s.offers)selected.append(new Option(collaborationNames[o.kind]||o.kind,o.kind));
        selected.addEventListener('change',()=>{confirmed.checked=false;});
        removal.append(field('summary','停止指定合作方式'),field('p','僅停止選定方式，原條件與網址留在私人歷史紀錄。若停止寄賣，原寄賣連結也將不再公開。其他合作方式與店家資料保留；重新取得公開同意後才可上架。'),
          label('要停止的合作方式',selected),label('確認停止所選合作方式並重新取得公開同意',confirmed),
          button('儲存停止合作方式',()=>{
            if(!confirmed.checked||!note.value.trim()||note.value.length>760){msg.textContent='請填寫760字內審核備註並確認停止合作方式。';return;}
            void save('remove_offer',{kind:selected.value,note:note.value,confirmed:true});
          }));
        control.append(removal);
      }else if((s.offers||[]).length===1)control.append(field('p','至少保留一種合作方式；可先新增替代方式再停止原方式。'));
    }else control.append(field('p','若要新增、編輯或停止合作方式，請先暫停下架。'));
    if(s.status!=='active'){
      const editor=field('details'),inputs={};
      editor.append(field('summary','更正私人聯絡資料'),field('p','僅供管理員使用。可留空移除過時聯絡方式或照片連結；不公開、不改店家公開資料、照片授權或原寄賣連結。'));
      for(const [key,caption,max] of [['owner_name','負責人',240],['phone','電話',240],['email','電子郵件',240],['line_id','LINE ID',240],['venue_photo_url','場地照片連結',1500]]){
        const input=field('input');input.maxLength=max;input.value=s.contact?.[key]||'';
        if(key==='venue_photo_url')input.type='url';if(key==='phone')input.type='tel';
        inputs[key]=input;editor.append(label('更正私人'+caption,input));
      }
      const agreed=field('input');agreed.type='checkbox';
      editor.append(label('確認私人聯絡資料更正',agreed),button('儲存私人聯絡資料更正',()=>{
        const change=Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.value.trim()]));
        if(change.venue_photo_url&&!validStoreUrl(change.venue_photo_url)){msg.textContent='場地照片連結請使用有效 HTTPS 網址，不可含登入資訊。';return;}
        if(!agreed.checked||!note.value.trim()){msg.textContent='請填寫審核備註並確認私人資料更正。';return;}
        void save('correct_contact',{...change,note:note.value});
      }));
      control.append(editor);
    }else control.append(field('p','若要更正私人聯絡資料，請先暫停下架。'));
    // Managed photo grants and withdrawals are separate from the private
    // application photo link. Never disclose the storage object path.
    const photoEditor=field('section');
    photoEditor.append(field('h4','個別照片公開授權'));
    let selectApplicationPhoto=null;
    if(s.source==='application'){
      const staged=field('details'),view=field('div');
      staged.append(field('summary','招募申請附檔（僅管理員）'),field('p','申請附檔不會自動公開。確認內容後可直接選入下方私人入庫表單，或下載備存；仍須填備註、確認入庫並逐張授權。'));
      const read=button('查看申請附檔',async()=>{
        if(saving||read.disabled)return;read.disabled=true;view.replaceChildren(field('p','讀取中…'));
        const result=await request('readFriendlyApplicationPhoto',{storeId:id,revision:s.revision});
        if(seq!==reviewView||!root.isConnected||saving)return;read.disabled=false;
        if(!result?.ok){view.replaceChildren(field('p',result?.error||'無法讀取申請附檔'));return;}
        if(!result.found){view.replaceChildren(field('p',result.purged?'申請附檔已清理（收件紀錄保留）':'尚無申請照片附檔'));return;}
        if(result.revision!==s.revision||typeof result.base64!=='string'||result.base64.length>266668||!/^[A-Za-z0-9+/]+={0,2}$/.test(result.base64)){view.replaceChildren(field('p','無法讀取申請附檔'));return;}
        const img=field('img');img.alt='私人申請照片';img.style.cssText='display:block;max-width:100%;max-height:320px;object-fit:contain';img.src='data:image/webp;base64,'+result.base64;
        const download=field('a','下載私人申請照片');download.href=img.src;download.download='application-photo.webp';
        view.replaceChildren(img,download);
        if(s.status!=='active'){
          const select=button('選用申請附檔入庫',()=>{
            if(saving||seq!==reviewView||!view.contains(img)||!selectApplicationPhoto)return;
            selectApplicationPhoto(result.base64);
          });
          select.disabled=true;view.append(select);
          img.decode().then(()=>{if(view.contains(img))select.disabled=false;}).catch(()=>{if(view.contains(img))select.replaceWith(field('p','照片無法解碼，請核對原檔。'));});
        }
        if(result.purgeEligible===true){
          const reason=field('input');reason.maxLength=760;reason.setAttribute('aria-label','清理原因');
          const check=field('input');check.type='checkbox';check.setAttribute('aria-label','確認永久移除申請附檔');
          const label=field('label','確認已另行保存必要照片，永久移除暫存附檔');label.prepend(check);
          const purge=button('確認清理申請附檔',async()=>{
            if(purge.disabled||saving||seq!==reviewView||!root.isConnected||!check.checked||!reason.value.trim())return;
            purge.disabled=true;read.disabled=true;reason.disabled=true;check.disabled=true;
            const r=await request('purgeFriendlyApplicationPhoto',{storeId:id,revision:s.revision,confirmed:true,note:reason.value.trim()});
            if(seq!==reviewView||!root.isConnected)return;read.disabled=false;
            view.replaceChildren(field('p',r?.ok&&r.purged?'申請附檔已清理（收件紀錄保留）':(r?.error||'未能確認清理結果，請重新讀取申請附檔')));
          });
          purge.disabled=true;const refresh=()=>{purge.disabled=!check.checked||!reason.value.trim();};
          check.addEventListener('change',refresh);reason.addEventListener('input',refresh);
          view.append(field('p','此暫停店家附檔已保存滿90日；只清理此暫存檔，不刪除店家或已入庫照片。'),reason,label,purge);
        }
      });staged.append(read,view);photoEditor.append(staged);
    }
    const managed=Array.isArray(s.photos)?s.photos.filter(p=>typeof p.id==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(p.id)&&typeof p.consent==='boolean'):[];
    if(!managed.length)photoEditor.append(field('p','尚無已入庫照片；私人場地照片連結不會自動公開。'));
    else {
      const chooser=field('select');
      for(const p of managed){const option=field('option',p.id+'｜'+(p.consent?'已授權':'未授權'));option.value=p.id;chooser.append(option);}
      const status=field('p'),reason=field('input'),confirm=field('input');reason.maxLength=800;confirm.type='checkbox';
      const current=()=>managed.find(p=>p.id===chooser.value);
      const privateView=field('div');let previewSeq=0;
      const privateButton=button('查看私人照片（僅管理員）',async()=>{
        const p=current();if(!p||saving)return;
        const ticket=++previewSeq;
        privateButton.disabled=true;privateView.replaceChildren(field('p','讀取私人照片中…'));
        const result=await request('previewFriendlyStorePhoto',{storeId:id,photoId:p.id,revision:s.revision});
        if(ticket!==previewSeq||seq!==reviewView||!root.isConnected||saving)return;
        privateButton.disabled=false;
        if(!result?.ok||result.photoId!==p.id||result.revision!==s.revision||typeof result.base64!=='string'||
          result.base64.length>2666668||!/^[A-Za-z0-9+/]+={0,2}$/.test(result.base64)){
          privateView.replaceChildren(field('p',result?.error||'無法讀取私人照片'));return;
        }
        const img=field('img');img.alt='僅管理員可見的店家照片';img.style.cssText='display:block;max-width:100%;max-height:320px;object-fit:contain';
        img.onerror=()=>{if(ticket===previewSeq)privateView.replaceChildren(field('p','無法顯示照片，請核對原檔。'));};
        img.src='data:image/webp;base64,'+result.base64;privateView.replaceChildren(img);
      });
      const submit=button('儲存照片授權紀錄',()=>{
        const p=current();if(!p)return;
        if(!reason.value.trim()||!confirm.checked){msg.textContent='請填寫照片授權或撤回依據，並勾選確認。';return;}
        if(!p.consent&&s.status==='active'){msg.textContent='新增公開授權前請先暫停店家。';return;}
        void save('photo_consent',{photo_id:p.id,consent:!p.consent,note:reason.value,confirmed:true});
      });
      const refresh=()=>{previewSeq++;privateView.replaceChildren();privateButton.disabled=false;const p=current();status.textContent=p.consent?'目前照片已授權；儲存將撤回此照片公開授權。':'目前照片未授權；須先核對照片 ID 及權利人同意，店家暫停後才能新增授權。';confirm.checked=false;reason.value='';};
      chooser.addEventListener('change',refresh);refresh();
      photoEditor.append(label('已入庫照片識別碼',chooser),status,privateButton,privateView,label('照片授權或撤回依據',reason),label('確認此照片的授權變更',confirm),submit);
    }
    if(s.status!=='active'){
      const upload=field('details'),file=field('input'),why=field('input'),ack=field('input');
      file.type='file';file.accept='image/jpeg,image/png,image/webp';why.maxLength=760;ack.type='checkbox';
      // A different local photo must never inherit the previous file's attestation.
      file.addEventListener('change',()=>{why.value='';ack.checked=false;});
      upload.append(field('summary','新增私人店家照片'),field('p','每次一張 JPG、PNG 或 WebP，原檔最多10 MB；在裝置內轉為最長邊1280px、200 KB以下的 WebP。先私人入庫，再逐張預覽及授權；不會自動公開。'),label('選擇店家照片檔案',file),label('照片入庫備註',why),label('確認僅私人入庫',ack));
      const uploadButton=button('上傳私人照片',async()=>{
        if(saving||uploadButton.disabled)return;
        const chosen=file.files?.[0],reason=why.value.trim();
        if(!chosen||!['image/jpeg','image/png','image/webp'].includes(chosen.type)||chosen.size>10000000||!reason||!ack.checked){msg.textContent='請選擇10 MB內照片、填寫備註及確認私人入庫。';return;}
        uploadButton.disabled=true;file.disabled=true;why.disabled=true;ack.disabled=true;
        let image;
        try{
          image=await createImageBitmap(chosen);
          if(!image.width||!image.height||image.width*image.height>25000000)throw Error('dimensions');
          const ratio=Math.min(1,1280/Math.max(image.width,image.height)),canvas=field('canvas');
          canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
          canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
          let blob;
          for(const q of [0.82,0.65,0.48,0.32]){
            blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',q));
            if(blob?.type==='image/webp'&&blob.size<=200000)break;
          }
          if(!blob||blob.type!=='image/webp'||blob.size>200000)throw Error('compression');
          const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
          for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
          if(seq!==reviewView||!root.isConnected||saving)return;
          await save('photo_upload',{base64:btoa(binary),note:reason,confirmed:true},true);
        }catch{if(seq===reviewView&&root.isConnected)msg.textContent='照片無法轉檔，請改用較小的 JPG、PNG 或 WebP。';}
        finally{image?.close();if(!saving){uploadButton.disabled=false;file.disabled=false;why.disabled=false;ack.disabled=false;}}
      });
      selectApplicationPhoto=base64=>{
        if(saving||seq!==reviewView||!root.isConnected||uploadButton.disabled)return;
        if(file.files?.length){msg.textContent='已有待入庫照片，請先清除選取的檔案。';return;}
        try{
          const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
          if(!bytes.length||bytes.length>200000)throw Error('size');
          const transfer=new DataTransfer();
          transfer.items.add(new File([bytes],'application-photo.webp',{type:'image/webp'}));
          file.files=transfer.files;
          if(file.files?.[0]?.size!==bytes.length)throw Error('selection');
          upload.open=true;why.value='';ack.checked=false;
          msg.textContent='已選入申請附檔，尚未入庫。請填備註及確認僅私人入庫。';why.focus();
        }catch{file.value='';msg.textContent='此瀏覽器無法直接選入，請下載申請照片後手動選取。';}
      };
      const clear=button('清除選取的照片',()=>{if(!saving&&!uploadButton.disabled){file.value='';why.value='';ack.checked=false;}});
      upload.append(clear,uploadButton);photoEditor.append(upload);
    }else photoEditor.append(field('p','新增私人照片前請先暫停店家。'));
    const journal=field('details'),journalResult=field('div');
    journal.append(field('summary','照片入庫對帳紀錄（僅管理員）'),field('p','待核對不代表照片遺失或可刪除；可能仍處理中或結果未確認。此處只讀取紀錄，不會刪除照片。'));
    const readJournal=button('讀取照片對帳紀錄',async()=>{
      if(saving||readJournal.disabled)return;
      readJournal.disabled=true;journalResult.replaceChildren(field('p','讀取中…'));
      const result=await request('readFriendlyPhotoUploadAttempts',{storeId:id});
      if(seq!==reviewView||!root.isConnected||saving)return;
      readJournal.disabled=false;
      if(!result?.ok||!Array.isArray(result.rows)){journalResult.replaceChildren(field('p',result?.error||'無法讀取對帳紀錄'));return;}
      journalRows(journalResult,result,id);
    });
    journal.append(readJournal,journalResult);photoEditor.append(journal);
    control.append(photoEditor);
    // Preview first. Only explicit platform-admin confirmation creates an unscheduled draft.
    if(s.status==='active'&&s.consent){
      const draftView=field('div');
      const previewButton=button('預覽社群宣傳素材',async()=>{
        previewButton.disabled=true;draftView.replaceChildren(field('p','讀取公開素材中…'));
        const result=await request('previewFriendlySocialDraft',{storeId:id,revision:s.revision});
        if(seq!==reviewView||!draftView.isConnected)return;
        previewButton.disabled=false;
        if(!result?.ok||result.storeId!==id||result.revision!==s.revision||result.requiresReview!==true||typeof result.draft?.body!=='string'){
          draftView.replaceChildren(field('p',result?.error||'無法預覽社群素材'));return;
        }
        const draft=result.draft,body=field('textarea');body.readOnly=true;body.rows=6;body.value=draft.body;body.setAttribute('aria-label','社群宣傳文案預覽');
        draftView.replaceChildren(field('h4','待審核素材（尚未儲存或排程）'),body,
          field('p',draft.coverReady?'已找到公開授權封面網址，仍須核對圖片及審核。':'尚無公開授權封面，不可進入發布。'));
        const copyStatus=field('p');copyStatus.setAttribute('role','status');
        const copy=button('複製社群文案',async()=>{
          try{
            await navigator.clipboard.writeText(body.value);
            if(draftView.isConnected)copyStatus.textContent='已複製文案，尚未發布。';
          }catch{
            body.focus();body.select();
            if(draftView.isConnected)copyStatus.textContent='無法自動複製，已選取文案，請手動複製。';
          }
        });
        draftView.append(copy,copyStatus);
        if(draft.coverReady&&typeof draft.coverUrl==='string'&&/^https:\/\/2bl-v7\.ndiangrace\.workers\.dev\/friendly-alliance\/photo\/[a-f0-9-]{36}$/.test(draft.coverUrl)){
          const img=field('img');img.alt='已授權封面預覽';img.src=draft.coverUrl;img.referrerPolicy='no-referrer';img.style.cssText='max-width:100%;max-height:240px;object-fit:contain';img.addEventListener('error',()=>img.replaceWith(field('p','封面無法讀取，禁止直接發布。')),{once:true});draftView.append(img);
        }
        if(result.canSaveDraft===true&&typeof result.previewFingerprint==='string'&&/^[a-f0-9]{64}$/.test(result.previewFingerprint)){
          const saveStatus=field('p');saveStatus.setAttribute('role','status');
          const saveDraft=button('儲存待審草稿（不排程）',async()=>{
            if(saveDraft.disabled)return;
            saveDraft.disabled=true;previewButton.disabled=true;saveStatus.textContent='儲存待審草稿中…';
            const saved=await request('saveFriendlySocialDraft',{storeId:id,revision:s.revision,previewFingerprint:result.previewFingerprint});
            if(seq!==reviewView||!draftView.isConnected)return;
            previewButton.disabled=false;
            if(!saved?.ok||!['created','existing'].includes(saved.outcome)||saved.requiresReview!==true||typeof saved.campaignId!=='string'){
              saveStatus.textContent=saved?.error||'無法確認儲存結果，請重新預覽後重試。';return;
            }
            draftView.querySelector('h4').textContent=saved.postStatus==='draft'?'已儲存待審草稿':'已存在社群貼文';
            saveStatus.textContent=(saved.outcome==='created'?'已建立草稿，尚未排程或發布。':'已有此版本貼文，未重複建立或修改。')+' 請至原社群管理查看：'+saved.campaignId;
            if(saved.postStatus==='draft'&&draft.coverReady&&/^FAS_[a-f0-9]{32}_[1-9][0-9]{0,9}$/.test(saved.campaignId)){
              const panel=field('div'),open=button('開啟審核排程',async()=>{
                open.disabled=true;
                await mountScheduleReview(panel,{request,alive:()=>seq===reviewView&&panel.isConnected,campaignId:saved.campaignId,storeRevision:s.revision,lockParent:v=>{previewButton.disabled=v;}});
              });
              draftView.append(open,panel);
            }
          });
          draftView.append(field('p','確認後僅儲存素材，未經後續審核不會發布。'),saveDraft,saveStatus);
        }
      });
      control.append(previewButton,draftView);
    }
    const photo=s.contact?.venue_photo_url;
    const photoInfo=field('p','場地照片連結（僅供審核）：');
    if(typeof photo==='string'&&validStoreUrl(photo)){
      const link=field('a','開啟店家提供的場地照片');
      link.href=photo;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
      photoInfo.append(link);
    }else photoInfo.append(document.createTextNode(photo?'網址無效，請向店家確認':'未提供'));
    detail.replaceChildren(field('h3',s.name),field('p',stateNames[s.status]+'｜'+(s.consent?'已記錄公開同意':'未記錄公開同意')),
      field('p',[s.city,s.address].filter(Boolean).join(' ')),
      field('p',[s.contact?.owner_name,s.contact?.phone,s.contact?.email,s.contact?.line_id].filter(Boolean).join('｜')),
      storeReviewSummary(s),photoInfo,label('定位緯度',posLat),label('定位經度',posLon),locationHint,label('同意來源或審核備註',note),control,msg,reload);
  };
  async function load(append=false){
    const seq=++queueId, storeStatus=picker.value;
    more.hidden=true;
    if(!append){cursor=null;current=[];items.replaceChildren();detail.hidden=true;selected='';++reviewView;}
    queueStatus.textContent='讀取店家中…';
    const r=await request('readFriendlyStoreAdmin',{storeStatus,after:cursor});
    if(seq!==queueId)return;
    if(!r?.ok){queueStatus.textContent=r?.error||'無法讀取列表';more.hidden=!cursor;return;}
    current=[...current,...r.rows];cursor=r.nextCursor;
    items.replaceChildren(...current.map(x=>{
      const li=field('li'),b=button(x.name+'｜'+x.city,()=>void showDetail(x.id));
      if(selected===x.id)b.setAttribute('aria-current','true');b.dataset.storeId=x.id;li.append(b);return li;
    }));
    queueStatus.textContent=current.length?'已顯示 '+current.length+' 筆':'目前沒有店家';
    more.hidden=!cursor;
  }

  const manualForm=get('manual-form'),manualStatus=get('manual-status');
  if(manualForm){
    const city=manualForm.elements.namedItem('city');
    for(const name of storeCities){const opt=field('option',name);opt.value=name;city.append(opt);}
    // Keep the existing static host intact. Optional intake fields use the
    // same contract/validation as CSV and Excel, with no extra write endpoint.
    const submitButton=manualForm.querySelector('button[type=submit]');
    const additional=field('details');
    additional.append(field('summary','補充店家資料與合作方式（選填）'),
      field('p','聯絡資料與洽談條件僅供管理員核對。新增後仍須取得公開同意、核准定位才會上架。'));
    const extras=[['hours','營業時間',240],['store_type','店家類型',240],['description','店家簡介',1800],['website','官網或社群網址',1500],['venue_photo_url','場地照片連結（僅供審核，不公開）',1500],['owner_name','負責人',240],['email','電子郵件',240],['line_id','LINE ID',240],['categories','商品類別（以頓號分隔）',520],['private_terms','內部洽談條件（不公開）',1800]];
    const manualLabel=(caption,input)=>{const label=field('label',caption);label.append(input);return label;};
    for(const [key,caption,max] of extras){
      const input=field(['description','private_terms'].includes(key)?'textarea':'input');
      input.name=key;input.maxLength=max;
      if(key==='website'||key==='venue_photo_url')input.type='url';
      if(key==='email')input.type='email';
      additional.append(manualLabel(caption,input));
    }
    additional.append(field('h4','合作方式（可複選）'));
    for(const [key,caption] of Object.entries(collaborationNames)){
      const input=field('input');input.type='checkbox';input.name='kinds';input.value=key;
      input.style.cssText='width:20px;min-height:20px';
      additional.append(manualLabel(caption,input));
    }
    additional.append(field('p','填寫寄賣申請網址時，會同時列為商品寄賣合作。'));
    manualForm.insertBefore(additional,submitButton);
    let pending=null;
    manualForm.addEventListener('submit',async event=>{
      event.preventDefault();
      const submit=manualForm.querySelector('button[type=submit]');
      if(submit.disabled)return;
      const vals=new FormData(manualForm);
      const keys=['name','city','address','hours','store_type','description','website','owner_name','phone','email','line_id','kinds','categories','consignment_url','private_terms','venue_photo_url'];
      const headers=['店名','縣市','地址','營業時間','店家類型','介紹','網站','負責人','電話','Email','LINE ID','合作方式','商品類別','寄賣報名連結','內部洽談條件','場地照片連結'];
      const kinds=new Set(vals.getAll('kinds').map(String));
      if(String(vals.get('consignment_url')??'').trim())kinds.add('consignment');
      const cells=keys.map(k=>k==='kinds'?[...kinds].join('、'):String(vals.get(k)??'').trim());
      const [row]=previewStoreRows([{line:1,cells:headers},{line:2,cells}],()=> 'preview-only');
      if(!row.request){manualStatus.textContent='請修正：'+row.issues.join('、');return;}
      const shop=row.request.shop;
      const key=JSON.stringify(shop);
      if(pending?.key!==key)pending={key,id:crypto.randomUUID()};
      // Freeze the submitted snapshot until its result is known. In-flight
      // edits would otherwise be silently erased by reset() after success.
      const controls=[...manualForm.querySelectorAll('input,select,textarea,button')].map(el=>[el,el.disabled]);
      for(const [el] of controls)el.disabled=true;
      manualStatus.textContent='正在儲存店家資料…';
      let r;
      try{r=await request('addFriendlyStoreRows',{source:'manual',rows:[{request_id:pending.id,shop}]});}
      finally{for(const [el,disabled] of controls)el.disabled=disabled;}
      if(!root.isConnected)return;
      if(!r?.ok){manualStatus.textContent=r?.error||'儲存沒有完成，請再試一次。';return;}
      if(!Array.isArray(r.rows)||r.rows.length!==1||r.rows[0]?.row!==1||!Object.hasOwn(outcomes,r.rows[0]?.outcome)){
        manualStatus.textContent='無法確認是否儲存，資料仍保留，請再試一次。';return;
      }
      const outcome=r.rows[0].outcome;
      if(outcome==='invalid'){manualStatus.textContent='請重新檢查店名、縣市、地址與連結。';return;}
      if(!['added','duplicate','replayed'].includes(outcome)){manualStatus.textContent='無法確認是否儲存，請再試一次。';return;}
      manualStatus.textContent=outcome==='added'?'已新增為待審店家，尚未上地圖。':outcomes[outcome]+'。';
      pending=null;manualForm.reset();picker.value='pending';await load();
    });
  }

  picker.addEventListener('change',()=>void load());
  more.addEventListener('click',()=>void load(true));
  return load();
}
