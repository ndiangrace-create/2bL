import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const origin='https://2b-love.com',thread='https://www.facebook.com/groups/example/posts/123/';
const record={name:'<img src=x onerror=alert(1)>隔離市集',organizer:'隔離主辦',city:'台中市',address:'測試地址',start_date:'2027-01-16',end_date:'2027-01-17',deadline:'2027-01-15',application_url:'https://example.invalid/apply',source_url:thread,fee:'',categories:['手作'],evidence:'公開原文'};
for(const width of [320,390])test('market owner UI '+width+'px: correction, stage, attest, stale and pause',async t=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});page.setDefaultTimeout(10000);
 const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(String(e)));
 const html=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/market/admin.css"><main class="market-admin"></main><script type="module">
 import {mountMarketAdmin} from '/market/admin.mjs';
 const record=${JSON.stringify(record)};let rows=[],lost=true,malformed=true,stale=true,lostReview=false,failInbox=false;
 window.loseReview=()=>{lostReview=true;};window.failNextInbox=()=>{failInbox=true;};
 window.calls=[];
 async function call(route,p){
 window.calls.push([route,structuredClone(p)]);
 if(route==='preview')return {ok:true,rows:[{record:{...record,address:''},candidateCommentUrl:'https://www.facebook.com/groups/example/posts/999/'}]};
 if(route==='stage'){
  if(lost){lost=false;return {ok:false,error:'隔離斷線'};}
  rows=[{id:'00000000-0000-0000-0000-000000000001',record:{...record,address:p.events[0].address},review_status:'pending',revision:0,issues:[]}];
  if(malformed){malformed=false;return {ok:true,rows:[{outcome:'staged'}]};}
  return {ok:true,rows:[{id:rows[0].id,outcome:'duplicate'}]};
 }
 if(route==='inbox'){if(failInbox){failInbox=false;return {ok:false,error:'隔離清單斷線'};}return {ok:true,rows:structuredClone(rows.filter(r=>r.review_status===p.reviewStatus)),next:null};}
 if(route==='review'){
  if(p.action==='reopen')await new Promise(resolve=>{window.releaseReopen=resolve;});
  if(stale){stale=false;return {ok:false,status:409,error:'資料已更新，請重新讀取'};}
  const r=rows[0];r.review_status=p.action==='approve'?'active':['correct','reopen'].includes(p.action)?'pending':p.action==='reject'?'rejected':'paused';if(p.action==='correct')r.record={...r.record,...p.change};r.revision++;
  if(lostReview){lostReview=false;throw Error('committed but response lost');}
  return {ok:true,reviewStatus:r.review_status,revision:r.revision};
 }
 throw Error('unexpected route');
 }
 mountMarketAdmin(document.querySelector('main'),{call,registerCloseGuard:fn=>{window.marketCloseState=fn;}});
 </script></html>`;
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin===origin&&u.pathname==='/market/index.html')return route.fulfill({body:html,contentType:'text/html'});
  if(u.origin===origin&&['/market/admin.mjs','/market/event-contract.mjs','/market/admin.css'].includes(u.pathname)){
   const file=u.pathname.split('/').at(-1);return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:file.endsWith('.css')?'text/css':'text/javascript'});
  }
  unexpected.push(u.href);return route.abort();
 });
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 await page.goto(origin+'/market/index.html');
 // Raw paste can be backed up before validation or AI, including an oversized first batch.
 await page.getByLabel('串文月份').fill('2027-01');
 await page.getByLabel('公開活動原文').fill('字'.repeat(15000));
 const sourceDownload=page.waitForEvent('download');
 await click('下載未整理原文');
 const sourcePath=await (await sourceDownload).path();assert.ok(sourcePath);
 const sourceBackup=JSON.parse(await readFile(sourcePath,'utf8'));
 assert.equal(sourceBackup.version,3);assert.equal(sourceBackup.source.raw_fields[0],'字'.repeat(15000));assert.equal(sourceBackup.source.thread_url,'');
 await page.reload();
 await page.getByLabel('匯入未送件草稿 JSON').setInputFiles(sourcePath);
 await page.getByText('已復原未整理原文；請核對來源，再自行整理，不會自動送件。').waitFor();
 assert.equal(await page.getByLabel('公開活動原文').inputValue(),'字'.repeat(15000));
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='preview'||x[0]==='stage').length),0);
 await page.getByLabel('串文月份').fill('2027-01');
 await page.getByLabel('Facebook 月串原始網址').fill(thread);
 await page.getByLabel('公開活動原文').fill(record.evidence);
 await page.getByText('增加文字段落（最多四段）',{exact:true}).click();
 const extra=page.getByLabel('第 2 段文字（選填）');
 await extra.fill('字'.repeat(4001));await click('AI 整理');
 await page.getByText('請確認月串網址與文字；每段最多 12 KB，合計最多 40 KB',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='preview').length),0);
 await click('整批貼上後分段');
 await page.getByText('已有其他段落，請先保留或清空，避免覆寫。',{exact:true}).waitFor();
 assert.equal(await extra.inputValue(),'字'.repeat(4001));
 await extra.fill('');
 const raw=page.getByLabel('公開活動原文');
 const oversized='字'.repeat(4001)+'\n\n第二段公開公告';
 await raw.fill(oversized);await click('整批貼上後分段');
 await page.getByText(/無法安全分段/).waitFor();
 assert.equal(await raw.inputValue(),oversized);
 assert.equal(await extra.inputValue(),'');
 await raw.fill(record.evidence+'\n\n第二段公開公告');
 await click('整批貼上後分段');
 await page.getByText(/已分為 2 段，原文完整保留/).waitFor();
 assert.equal(await raw.inputValue(),record.evidence);
 assert.equal(await extra.inputValue(),'第二段公開公告');
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='preview'||x[0]==='stage').length),0);
 await extra.fill('');
 const longMonth=[record.evidence,...Array.from({length:5},(_,i)=>String(i)+'字'.repeat(3000))].join('\n\n');
 const parts=longMonth.split('\n\n'),firstChunks=[parts.slice(0,2).join('\n\n'),...parts.slice(2,5)];
 await raw.fill(longMonth);await click('長月串分批整理');
 await page.getByText(/整月分批：第 1 \/ 2 批；尚待核對或送件/).waitFor();
 assert.equal(await raw.isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'進入下一批',exact:true}).isVisible(),false);
 await click('AI 整理');
 assert.equal(await page.getByRole('button',{name:'整批貼上後分段',exact:true}).isDisabled(),true);
 await page.getByText('名稱／主辦／地址／縣市缺漏；留言來源不同串文',{exact:true}).waitFor();
 assert.equal(await page.locator('img').count(),0);
 await click('送入待審（不上架）');
 await page.getByText('請先修正所有缺漏，尚未送件').waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='stage').length),0);
 await page.getByLabel('地址',{exact:true}).fill(record.address);
 await page.getByText('留言來源不同串文',{exact:true}).waitFor();
 await click('送入待審（不上架）');
 await page.getByText('請先修正所有缺漏，尚未送件').waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='stage').length),0);
 await page.getByLabel('原串文網址（選填）').fill(thread);
 await page.getByText('欄位初檢通過，仍須人工審核',{exact:true}).waitFor();
 await click('人工新增一筆');
 const second=page.getByRole('group',{name:'活動 2'});
 for(const [label,value] of [['活動名稱',record.name],['主辦單位',record.organizer],['縣市',record.city],['地址',record.address],['開始日期',record.start_date],['結束日期',record.end_date],['原報名網址',record.application_url],['原文證據',record.evidence]])await second.getByLabel(label,{exact:true}).fill(value);
 await second.getByText('可能重複',{exact:true}).waitFor();
 await second.getByLabel('開始日期',{exact:true}).fill('2027-01-17');
 await second.getByText('欄位初檢通過，仍須人工審核',{exact:true}).waitFor();
 await second.getByRole('button',{name:'移除這筆'}).click();
 await click('送入待審（不上架）');
 await page.getByText('隔離斷線；請重送相同原批或下載備份。').waitFor();
 assert.equal(await page.getByLabel('地址',{exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'移除這筆',exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'人工新增一筆',exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'進入下一批',exact:true}).isVisible(),false);
 assert.equal(await page.getByLabel('地址',{exact:true}).inputValue(),record.address);
 const draftDownload=page.waitForEvent('download');
 await click('下載整月剩餘進度及草稿');
 const draftPath=await (await draftDownload).path();assert.ok(draftPath);
 const checkpoint=JSON.parse(await readFile(draftPath,'utf8'));
 assert.equal(checkpoint.stageUncertain,true);assert.equal(checkpoint.version,2);assert.equal(checkpoint.batches.flat().join('\n\n'),longMonth);
 assert.equal(checkpoint.rows[0].address,record.address);
 await click('送入待審（不上架）');
 await page.getByText('無法確認送件；請重送相同原批或下載備份。').waitFor();
 assert.equal(await page.getByLabel('地址',{exact:true}).isDisabled(),true);
 await click('送入待審（不上架）');
 await page.getByText('已新增 0 筆待審；重複 1 筆不覆寫。尚未上架。').waitFor();
 await page.getByText(/整月分批：第 1 \/ 2 批；本批已處理/).waitFor();
 const progressDownload=page.waitForEvent('download');
 await click('下載整月剩餘進度及草稿');
 const progressPath=await (await progressDownload).path();assert.ok(progressPath);
 const progress=JSON.parse(await readFile(progressPath,'utf8'));
 assert.equal(progress.version,2);assert.deepEqual(progress.batches.flat(),[parts[5]]);assert.deepEqual(progress.rows,[]);
 await click('進入下一批');
 await page.getByText(/整月分批：第 2 \/ 2 批；尚待核對或送件/).waitFor();
 await click('結束分批並取回剩餘原文');
 assert.equal(await raw.inputValue(),parts.slice(5).join('\n\n'));
 assert.equal(await raw.isEnabled(),true);
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 assert.equal(await page.locator('img').count(),0);
 await click('核准上架');
 await page.getByText('請完成三項核對及有效座標').waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='review').length),0);
 await page.getByLabel('確認可公開此活動資訊').check();
 await page.getByLabel('已核對原串文及報名網址').check();
 await page.getByText('修正已收件資料',{exact:true}).click();
 await page.getByLabel('修正外部報名網址').fill('https://example.invalid/unsaved');
 assert.equal(await page.getByLabel('確認可公開此活動資訊').isChecked(),false);
 assert.equal(await page.getByLabel('已核對原串文及報名網址').isChecked(),false);
 await page.getByLabel('緯度',{exact:true}).fill('24.1');
 await page.getByLabel('經度',{exact:true}).fill('120.6');
 for(const s of ['確認可公開此活動資訊','已核對原串文及報名網址','已核對日期、地址與地圖座標'])await page.getByLabel(s).check();
 await click('核准上架');
 await page.getByText('有未儲存的修正，請先儲存並重新核對',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='review').length),0);
 await page.getByLabel('修正外部報名網址').fill(record.application_url);
 assert.equal(await page.getByLabel('確認可公開此活動資訊').isChecked(),false);
 await page.getByText('已還原原資料，請重新核對',{exact:true}).waitFor();
 await page.getByLabel('確認可公開此活動資訊').check();
 await page.getByLabel('已核對原串文及報名網址').check();
 await page.getByLabel('緯度',{exact:true}).fill('24.1');
 await page.getByLabel('經度',{exact:true}).fill('120.6');
 await page.getByLabel('已核對日期、地址與地圖座標').check();
 await page.getByLabel('經度',{exact:true}).fill('120.7');
 assert.equal(await page.getByLabel('已核對日期、地址與地圖座標').isChecked(),false);
 await page.getByText('座標已變更，請重新核對日期、地址及地圖座標').waitFor();
 await click('核准上架');
 await page.getByText('請完成三項核對及有效座標').waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='review').length),0);
 await page.getByLabel('經度',{exact:true}).fill('120.6');
 await page.getByLabel('已核對日期、地址與地圖座標').check();
 await click('核准上架');
 await page.getByText('資料已更新，請重新讀取；請重新整理後核對各狀態，不要重送舊審核',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'核准上架',exact:true}).count(),0);
 await click('重新整理');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 assert.equal(await page.getByLabel('確認可公開此活動資訊').isChecked(),false);
 await page.getByLabel('緯度',{exact:true}).fill('24.1');
 await page.getByLabel('經度',{exact:true}).fill('120.6');
 for(const s of ['確認可公開此活動資訊','已核對原串文及報名網址','已核對日期、地址與地圖座標'])await page.getByLabel(s).check();
 await click('核准上架');
 await page.getByText('審核已儲存，請查看最新狀態').waitFor();
 assert.equal(await page.getByLabel('審核狀態').inputValue(),'active');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 await page.getByLabel('確認立即下架').check();await click('暫停下架');
 await page.getByText('審核已儲存，請查看最新狀態').waitFor();
 assert.equal(await page.getByLabel('審核狀態').inputValue(),'paused');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 await page.getByText('修正已收件資料',{exact:true}).click();
 await click('儲存修正並回待審');await page.getByText('欄位未變更',{exact:true}).waitFor();
 await page.getByLabel('修正外部報名網址').fill('https://example.invalid/new-form');
 await page.getByLabel('修正費用').fill('500');
 await click('儲存修正並回待審');
 await page.getByText('審核已儲存，請查看最新狀態').waitFor();
 assert.equal(await page.getByLabel('審核狀態').inputValue(),'pending');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 assert.equal(await page.getByRole('link',{name:'開啟原報名網址核對'}).getAttribute('href'),'https://example.invalid/new-form');
 assert.equal(await page.getByLabel('確認可公開此活動資訊').isChecked(),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await page.getByLabel('確認退回，不公開').check();await click('退回');
 await page.getByText('審核已儲存，請查看最新狀態').waitFor();
 assert.equal(await page.getByLabel('審核狀態').inputValue(),'rejected');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 assert.equal(await page.getByRole('button',{name:'核准上架'}).count(),0);
 await click('恢復待審');await page.getByText('請先勾選確認',{exact:true}).waitFor();
 await page.getByLabel('確認恢復原收件為待審').check();await click('恢復待審');
 await page.getByText('審核儲存中，請稍候',{exact:true}).waitFor();
 assert.equal(await page.getByText('審核已儲存，請查看最新狀態',{exact:true}).count(),0);
 assert.equal(await page.getByLabel('審核狀態').inputValue(),'rejected');
 assert.equal(await page.getByLabel('審核狀態').isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'重新整理',exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:/隔離市集｜台中市/}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.marketCloseState()),'busy','cannot dismiss the editor while a review is in flight');
 await page.evaluate(()=>window.releaseReopen());
 await page.getByText('審核已儲存，請查看最新狀態',{exact:true}).waitFor();
 assert.notEqual(await page.evaluate(()=>window.marketCloseState()),'busy','close guard released after confirmed review readback');
 assert.equal(await page.getByLabel('審核狀態').inputValue(),'pending');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 assert.equal(await page.getByLabel('確認可公開此活動資訊').isChecked(),false);
 assert.equal(await page.getByRole('link',{name:'開啟原報名網址核對'}).getAttribute('href'),'https://example.invalid/new-form');
 const calls=await page.evaluate(()=>window.calls);
 const previews=calls.filter(x=>x[0]==='preview');assert.equal(previews.length,1);assert.deepEqual(previews[0][1].chunks,firstChunks);
 const stages=calls.filter(x=>x[0]==='stage');assert.equal(stages.length,3);assert.deepEqual(stages[0],stages[1]);assert.deepEqual(stages[1],stages[2]);assert.equal(stages[0][1].source_text,firstChunks.join('\n\n'));assert.equal('chunks' in stages[0][1],false);
 const reviews=calls.filter(x=>x[0]==='review');assert.equal(reviews.length,6);assert.equal(reviews[4][1].action,'reject');assert.equal(reviews[5][1].action,'reopen');assert.deepEqual(reviews[5][1].change,{});assert.equal(reviews[1][1].change.verified_address,record.address);assert.equal(reviews[2][1].revision,1);assert.equal(reviews[3][1].revision,2);assert.equal(reviews[3][1].action,'correct');assert.deepEqual(reviews[3][1].change,{application_url:'https://example.invalid/new-form',fee:'500'});
 // A committed reject with a lost receipt must not leave actionable stale rows.
 await page.evaluate(()=>window.loseReview());
 await page.getByLabel('確認退回，不公開').check();await click('退回');
 await page.getByText('連線未完成，請重試；請重新整理後核對各狀態，不要重送舊審核',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'退回',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:/隔離市集｜台中市/}).count(),0);
 await click('重新整理');await page.getByText('目前沒有活動',{exact:true}).waitFor();
 await page.getByLabel('審核狀態').selectOption('rejected');
 await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 await page.getByLabel('確認恢復原收件為待審').check();await click('恢復待審');
 await page.getByText('審核儲存中，請稍候',{exact:true}).waitFor();
 await page.evaluate(()=>{window.failNextInbox();window.releaseReopen();});
 await page.getByText('審核已儲存，但清單未讀取成功；請重新整理核對',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/隔離市集｜台中市/}).count(),0);
 await click('重新整理');await page.getByRole('button',{name:/隔離市集｜台中市/}).click();
 assert.equal(await page.getByLabel('確認可公開此活動資訊').isChecked(),false);
 assert.equal(await page.evaluate(()=>calls.filter(x=>x[0]==='review').length),8);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
});

test('own location owner UI: choose session, verify, stale response, pause and changed venue',async t=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:320,height:844},isMobile:true,hasTouch:true});page.setDefaultTimeout(10000);
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const html=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/market/admin.css"><main class="market-admin"></main><script type="module">
 import {mountMarketAdmin} from '/market/admin.mjs';
 let revision=0,location=null,venue='隔離場地',stale=false,delayRead=false,failRead=false;
 window.delayNextOwnRead=()=>{delayRead=true;};window.failNextOwnRead=()=>{failRead=true;};
 window.calls=[];window.changeVenue=()=>{venue='新場地';revision++;location={...location,revision,enabled:false};};window.makeStale=()=>{stale=true;};
 const getSessions=async()=>[{id:'OWN-1',name:'隔離場次'}];
 const call=async(route,p)=>{
  window.calls.push([route,structuredClone(p)]);
  if(route==='inbox')return {ok:true,rows:[],next:null};
  if(route==='own-location-read'){
   if(delayRead){delayRead=false;await new Promise(resolve=>{window.releaseOwnRead=resolve;});}
   if(failRead){failRead=false;return {ok:false,error:'隔離定位回讀斷線'};}
   return {ok:true,session:{id:p.sessionId,name:'隔離場次',venue,region:'台中',status:'報名中',force_cancel:false},location:structuredClone(location),revision};
  }
  if(route==='own-location-review'){
   if(p.action==='verify')await new Promise(resolve=>{window.releaseOwnWrite=resolve;});
   if(stale){stale=false;return {ok:false,status:409,error:'版本衝突'};}
   revision++;location=p.action==='verify'?{...p.change,revision,enabled:true}:{...location,revision,enabled:false};
   return {ok:true,revision,enabled:location.enabled};
  }
  throw Error('unexpected route');
 };
 mountMarketAdmin(document.querySelector('main'),{call,getSessions,registerCloseGuard:fn=>{window.marketCloseState=fn;}});
 </script>`;
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin===origin&&u.pathname==='/market/index.html')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
  if(u.origin===origin&&['/market/admin.mjs','/market/event-contract.mjs','/market/admin.css'].includes(u.pathname)){
   const file=u.pathname.split('/').at(-1);return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:file.endsWith('.css')?'text/css':'text/javascript'});
  }
  return route.abort();
 });
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 await page.goto(origin+'/market/index.html');
 assert.equal(await page.evaluate(()=>document.characterSet),'UTF-8');
 await click('載入自家場次清單');await page.getByLabel('自家場次清單').selectOption('OWN-1');
 await click('讀取自家場次定位');await page.getByText('尚未設定定位',{exact:true}).waitFor();
 assert.match(await page.locator('main').innerText(),/原場次：隔離場地｜台中｜報名中/);
 await click('核對並啟用定位');await page.getByText('請核對原場地及完整地址座標').waitFor();
 await page.getByLabel('自家場次縣市').selectOption('台中市');
 await page.getByLabel('自家場次公開地址').fill('隔離地址');
 await page.getByLabel('自家場次緯度').fill('24.1');await page.getByLabel('自家場次經度').fill('120.6');
 await page.getByLabel('已核對原場地及地址座標，同意公開').check();
 await page.getByLabel('自家場次公開地址').fill('隔離地址2');
 assert.equal(await page.getByLabel('已核對原場地及地址座標，同意公開').isChecked(),false);
 await page.getByLabel('已核對原場地及地址座標，同意公開').check();await click('核對並啟用定位');
 await page.waitForFunction(()=>typeof window.releaseOwnWrite==='function');
 assert.equal(await page.evaluate(()=>window.marketCloseState()),'busy','cannot dismiss while own location writes');
 await page.evaluate(()=>{window.delayNextOwnRead();window.releaseOwnWrite();});
 await page.waitForFunction(()=>typeof window.releaseOwnRead==='function');
 for(const name of ['載入自家場次清單','讀取自家場次定位'])assert.equal(await page.getByRole('button',{name,exact:true}).isDisabled(),true);
 assert.equal(await page.getByLabel('自家場次編號').isDisabled(),true);
 assert.equal(await page.getByLabel('自家場次清單').isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.marketCloseState()),'busy','readback must retain the close guard');
 await page.evaluate(()=>window.releaseOwnRead());
 await page.getByText('定位已儲存，已讀取最新定位',{exact:true}).waitFor();
 await page.getByText('定位已啟用（實際顯示仍依日期篩選）').waitFor();
 assert.notEqual(await page.evaluate(()=>window.marketCloseState()),'busy');
 assert.deepEqual(await page.evaluate(()=>calls.find(x=>x[0]==='own-location-review')[1]),{sessionId:'OWN-1',revision:0,action:'verify',change:{verified:true,verified_venue:'隔離場地',verified_region:'台中',city:'台中市',address:'隔離地址2',latitude:24.1,longitude:120.6}});
 await page.evaluate(()=>makeStale());await page.getByLabel('確認暫停自家活動地圖定位').check();await click('暫停自家活動定位');
 await page.getByText('版本衝突；請重新讀取定位後再操作').waitFor();
 assert.equal(await page.getByRole('button',{name:'暫停自家活動定位'}).count(),0);
 await click('讀取自家場次定位');await page.getByLabel('確認暫停自家活動地圖定位').check();
 await page.evaluate(()=>window.failNextOwnRead());await click('暫停自家活動定位');
 await page.getByText('定位已儲存，但回讀失敗；請重新讀取定位後再操作',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'暫停自家活動定位'}).count(),0);
 assert.notEqual(await page.evaluate(()=>window.marketCloseState()),'busy');
 await click('讀取自家場次定位');await page.getByText('定位已停用，須重新核對').waitFor();
 await page.evaluate(()=>changeVenue());await click('讀取自家場次定位');
 await page.getByText('原場地已變更，舊地址及座標不沿用。').waitFor();
 assert.equal(await page.getByLabel('自家場次公開地址').inputValue(),'');
 assert.equal(await page.getByLabel('自家場次緯度').inputValue(),'');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 assert.deepEqual(errors,[]);
});
