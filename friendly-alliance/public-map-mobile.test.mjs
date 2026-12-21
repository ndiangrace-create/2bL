import { readFile } from 'node:fs/promises';
import { strict as a } from 'node:assert';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { readFriendlyMap } from './public-map-api.mjs';
import {stageMarketBatch} from './market-intel/stage-api.mjs';
import {reviewMarketEvent,listPublicMarketEvents} from './market-intel/review-api.mjs';
import {taipeiDay} from './market-intel/event-contract.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MAP_PLAYWRIGHT_MODULE||'playwright');
const binary=process.env.MAP_BROWSER_MODULE?(await import(process.env.MAP_BROWSER_MODULE)).default:null;
const staticType={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html'};
test('390px official-shaped map UI → shared Worker adapter → PostgreSQL', async t=>{
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role;');
 for(const f of ['schema.candidate.sql','public-map-rpc.candidate.sql','market-intel/inbox.candidate.sql','market-intel/review.candidate.sql']) await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
 for(const [i,name,city,lat,lng] of [[1,'光盒','臺中市',24.148,120.67],[2,'小島','澎湖縣',23.56,119.59]]){
  await db.query("insert into friendly_alliance.stores (id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent,product_categories) values ($1,'tuibile','import',$2,$3,'合成測試地址',$4,$5,$6,'active',true,array['紙品'])",['10000000-0000-4000-a000-00000000000'+i,name,city,lat,lng,'test-'+i]);
 }
 await db.query("insert into friendly_alliance.offers(store_id,kind,application_url,application_verified_url,application_verified_at) values ('10000000-0000-4000-a000-000000000001','consignment','https://example.invalid/open-form','https://example.invalid/open-form',now())");
 const day=taipeiDay(new Date()),offset=n=>{const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const source='https://www.facebook.com/groups/example/posts/123/';
 const e={name:'隔離市集<img>',organizer:'隔離主辦',city:'台中市',address:'隔離活動地址',start_date:offset(3),end_date:offset(4),deadline:offset(2),application_url:'https://example.invalid/market-form',evidence:'private test evidence',categories:['手作']};
 const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:'10000000-0000-4000-a000-000000000099'};
 const auth={_tenantId:'tuibile',email:'synthetic',token:'synthetic'};
 const marketRpc=async(_,fn,p)=>{a.ok(['friendly_market_stage','friendly_market_review','friendly_market_public'].includes(fn));return (await db.query('select public.'+fn+'('+Object.keys(p).map((_,i)=>'$'+(i+1)).join(',')+') result',Object.values(p))).rows[0].result;};
 const ctx={env:{},loadFreshAdminAuthorization:async()=>owner,dbRpc:marketRpc};
 const stage=await stageMarketBatch({...ctx,body:{...auth,source_kind:'original',thread_month:e.start_date.slice(0,7),thread_url:source,source_text:e.evidence,events:[e]}});a.equal(stage.ok,true);
 const eventId=stage.rows[0].id;
 const review=(revision,action,change={})=>reviewMarketEvent({...ctx,body:{...auth,eventId,revision,action,change}});
 const approve={public_consent:true,source_verified:true,location_verified:true,application_verified_url:e.application_url,source_verified_url:source,verified_start_date:e.start_date,verified_end_date:e.end_date,verified_address:e.address,verified_city:e.city,latitude:24.2,longitude:120.7,recruitment_status:'open'};
 a.equal((await review(0,'approve',approve)).reviewStatus,'active');
 const browser=await chromium.launch(binary?{executablePath:await binary.executablePath(),args:binary.args,headless:true}:{headless:true}); t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const requests=[],errors=[];let shopPageMode='normal',eventPageMode='normal',ownPageMode='empty';const ownRequests=[];let holdExternal=null,holdOwn=null,cancelledHold=null;let applyMode='closed',applyRequests=0;
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='fixture.invalid'){
    const f=url.pathname.split('/').at(-1)||'index.html',dir=url.pathname.includes('/vendor/')?'site/vendor/':'site/';
    if(!/^[A-Za-z0-9_.-]+$/.test(f))return route.abort();
    const bytes=await readFile(new URL(dir+f,import.meta.url)).catch(()=>null);
    return bytes?route.fulfill({body:bytes,contentType:staticType[f.slice(f.lastIndexOf('.'))]}):route.abort();
  }
  if(url.hostname==='tile.openstreetmap.org')return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
  if(url.hostname!=='2bl-v7.ndiangrace.workers.dev')return route.abort();
  const headers={'access-control-allow-origin':'*'};
  if(url.pathname==='/friendly-shops/apply-config'){
   applyRequests++;
   if(applyMode==='fail')return route.fulfill({status:503,json:{ok:false},headers});
   const json=applyMode==='open'?{ready:true,site_key:'fixture-public-key',action:'friendly_store_application'}:applyMode==='invalid'?{ready:true}:{ready:false};
   return route.fulfill({json,headers});
  }
  const q=Object.fromEntries(url.searchParams);
  if(url.pathname==='/market-intel/own-public'){
   ownRequests.push(q);
   const held=holdOwn;if(held)await held;
   if(ownPageMode==='fail')return route.fulfill({status:503,json:{ok:false},headers});
   if(ownPageMode==='page'||ownPageMode==='single'){
    if(ownPageMode==='page'&&!q.after)return route.fulfill({json:{ok:true,rows:[],next:'S_0'},headers});
    const own={id:'S_1',resource_type:'own_market_session',origin:'2bl',name:'自家非連續活動',city:'台中市',address:'自家測試地址',dates:[offset(1),offset(3)],start_date:offset(1),end_date:offset(3),latitude:24.1,longitude:120.6,application_url:'https://2b-love.com/?page=session&ses=S_1',recruitment_status:'closed'};
    return route.fulfill({json:{ok:true,rows:[own],next:null},headers});
   }
   return route.fulfill({json:{ok:true,rows:[],next:null},headers});
  }
  requests.push(q);
  if(url.pathname==='/market-intel/public'){
    const held=holdExternal;
    if(held)await held;
    if(held&&held===cancelledHold)return route.abort().catch(()=>{});
    if(eventPageMode==='fail')return route.fulfill({status:503,json:{ok:false},headers});
    const data=await listPublicMarketEvents({env:{},query:{...q,limit:eventPageMode==='page'?1:Number(q.limit),recruiting:q.recruiting==='true'},dbRpc:marketRpc});
    return route.fulfill({json:data,status:data.status||200,headers});
  }
  a.equal(q.action,'getFriendlyMap');
  if(shopPageMode==='outage'||(shopPageMode==='fail'&&q.after))return route.fulfill({status:503,json:{ok:false},headers});
  if(shopPageMode==='repeat'&&q.after)return route.fulfill({json:{ok:true,stores:[],next_cursor:q.after},headers});
  if(shopPageMode==='overlap'&&q.after){
   const stale={id:q.after,name:'撤權舊店家',slug:'stale',city:'台中市',address:'舊地址',latitude:24.1,longitude:120.6};
   return route.fulfill({json:{ok:true,stores:[stale],next_cursor:null},headers});
  }
  if(shopPageMode!=='normal'&&!q.slug)q.limit='1';
  const data=await readFriendlyMap({p:{...q,_tenantId:q.tenant},dbRpc:async(_,name,p)=>{
   a.equal(name,'friendly_map_page');
   return (await db.query('select public.friendly_map_page($1,$2,$3,$4,$5,$6,$7) as data',Object.values(p))).rows[0].data;
  }});
  return route.fulfill({json:data,status:data.status||200,headers});
 });
 // Direct entry from the actual homepage: no organizer login and no shop
 // query for event-only mode. Date range stays the existing Taipei month.
 const requestStart=requests.length;
 await page.goto('https://fixture.invalid/index.html?view=events');
 await page.waitForFunction(()=>/顯示|目前沒有公開市集/.test(document.querySelector('#eventMessage').textContent));
 a.equal(await page.locator('#mapView').inputValue(),'events');
 a.equal(await page.locator('#eventRange').inputValue(),'month');
 a.equal(await page.locator('#shopResults').isVisible(),false);
 a.ok(requests.slice(requestStart).some(x=>x.kind==='month'));
 a.ok(!requests.slice(requestStart).some(x=>x.action==='getFriendlyMap'));
 a.equal(await page.getByRole('link',{name:'回兔彼樂活動報名首頁'}).getAttribute('href'),'/?tenant=tuibile');
 await page.goto('https://fixture.invalid/index.html?view=all');
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 a.equal(await page.locator('#mapView').inputValue(),'all');
 a.equal(await page.locator('#eventFilters').isVisible(),true);
 await page.goto('https://fixture.invalid/index.html?view=events&view=all');
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 a.equal(await page.locator('#mapView').inputValue(),'shops');
 await page.goto('https://fixture.invalid/'); 
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.getByRole('heading',{name:'小島'}).waitFor();
 a.equal(await page.locator('.leaflet-marker-icon').count(),2);
 a.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),'https://example.invalid/open-form');
 a.match(await page.getByRole('link',{name:'導航',exact:true}).first().getAttribute('href'),/destination=24.148%2C120.67/);
 a.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await page.locator('#city').selectOption('澎湖縣');
 await page.waitForFunction(()=>document.querySelectorAll('#cards article').length===1&&document.querySelector('#cards h3').textContent==='小島');
 a.ok(requests.some(x=>x.city==='澎湖縣'));
 await page.getByRole('button',{name:'只看店家列表'}).click();
 a.equal(await page.locator('#map').isVisible(),false);
 await page.getByRole('button',{name:'顯示地圖'}).click();
 a.equal(await page.locator('#map').isVisible(),true);
 await page.locator('#query').fill('不存在');
 await page.locator('#query').press('Enter');
 await page.getByText('目前篩選條件沒有符合的店家。').waitFor();
 a.equal(await page.locator('#cards article').count(),0);
 await page.goto('https://fixture.invalid/?shop=test-1&view=events');
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 a.equal(await page.locator('#cards article').count(),1);
 a.equal(await page.locator('#shopFilters').isVisible(),false);
 a.equal(await page.locator('#eventFilters').isVisible(),false);
 a.equal(await page.locator('#mapViewLabel').isVisible(),false);
 // Test the actual combined map, using a range independent of the current month boundary.
 await page.goto('https://fixture.invalid/');
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.locator('#mapView').selectOption('all');
 await page.locator('#eventRange').selectOption('custom');
 await page.locator('#eventFrom').fill(day);
 await page.locator('#eventTo').fill(e.end_date);
 await page.locator('#eventGo').click();
 const eventCard=page.locator('#eventCards article');
 const eventHeading=eventCard.getByRole('heading',{name:e.name,exact:true});
 await eventHeading.waitFor();
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.getByRole('heading',{name:'小島'}).waitFor();
 a.equal(await page.locator('#shopFilters').isVisible(),true);
 a.equal(await page.locator('#eventFilters').isVisible(),true);
 a.equal(await page.locator('.leaflet-marker-icon').count(),3);
 a.equal(await page.locator('.market-event-pin').count(),1);
 a.equal(await eventCard.getByRole('link',{name:'原主辦報名網址'}).getAttribute('href'),e.application_url);
 a.equal(await eventCard.getByRole('link',{name:'原始公告'}).getAttribute('href'),source);
 a.equal(await eventCard.locator('img').count(),0);
 a.equal((await page.locator('body').innerText()).includes(e.evidence),false);
 a.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 a.ok(requests.some(x=>x.kind==='custom'&&x.from===day&&x.to===e.end_date));
 // The reverse slow-peer case uses the real approved external event RPC.
 // Its original application link and on-map marker must be usable before
 // the own feed returns, and the final merge must not recreate its card.
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 let releaseOwn;
 holdOwn=new Promise(resolve=>{releaseOwn=resolve;});
 try{
  await page.locator('#eventGo').click();
  await page.getByText('部分市集已載入，另一來源查核中…',{exact:true}).waitFor();
  a.equal(await eventCard.getByRole('link',{name:'原主辦報名網址'}).getAttribute('href'),e.application_url);
  a.equal(await page.locator('.market-event-pin').count(),1);
  a.equal(await page.locator('#eventMore').isDisabled(),true);
  await page.evaluate(()=>{window.__partialExternal=document.querySelector('#eventCards article');});
 }finally{holdOwn=null;releaseOwn();}
 await page.getByText('顯示 1 場市集',{exact:true}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 a.equal(await page.evaluate(()=>window.__partialExternal===document.querySelector('#eventCards article')),true);
 // Keep the exact live card nodes during unrelated refreshes, not only their text.
 await page.evaluate(()=>{window.__originalShopCards=[...document.querySelectorAll('#cards article')];});
 // A paused event disappears on refresh without affecting existing shops.
 a.equal((await review(1,'pause')).reviewStatus,'paused');
 await page.locator('#eventGo').click();
 await page.getByText('此日期區間目前沒有公開市集。').waitFor();
 a.equal(await eventCard.count(),0);
 a.equal(await page.locator('.leaflet-marker-icon').count(),2);
 a.equal(await page.evaluate(()=>window.__originalShopCards.every((card,i)=>card===document.querySelectorAll('#cards article')[i])),true,'event refresh must not recreate either shop card');
 a.equal((await review(2,'approve',approve)).reviewStatus,'active');
 await page.locator('#eventRecruiting').check();
 await eventHeading.waitFor();
 a.ok(requests.some(x=>x.kind==='custom'&&x.recruiting==='true'));
 await page.evaluate(()=>{window.__originalEventCard=document.querySelector('#eventCards article');});
 await page.locator('#city').selectOption('澎湖縣');
 await page.waitForFunction(()=>document.querySelectorAll('#cards article').length===1&&document.querySelector('#cards h3').textContent==='小島');
 a.equal(await page.evaluate(()=>window.__originalEventCard===document.querySelector('#eventCards article')),true,'shop refresh must not recreate the event card');
 a.equal(await page.locator('.leaflet-marker-icon').count(),2);
 // Switching to event-only must hide shops and preserve the selected date range.
 await page.locator('#mapView').selectOption('events');
 await eventHeading.waitFor();
 a.equal(await page.locator('#shopFilters').isVisible(),false);
 a.equal(await page.locator('#shopResults').isVisible(),false);
 a.equal(await page.locator('.leaflet-marker-icon').count(),1);
 await page.getByRole('button',{name:'只看列表',exact:true}).click();
 a.equal(await page.locator('#map').isVisible(),false);
 await page.getByRole('button',{name:'顯示地圖',exact:true}).click();
 a.equal(await page.locator('#map').isVisible(),true);
 // Failed pagination removes stale public cards/pins and preserves the other layer.
 shopPageMode='fail';
 await page.locator('#mapView').selectOption('all');
 await page.locator('#city').selectOption('');
 await page.locator('#query').fill('');
 await page.locator('#query').press('Enter');
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await eventHeading.waitFor();
 await page.locator('#more').waitFor({state:'visible'});
 a.equal(await page.locator('#cards article').count(),1);
 await page.locator('#query').fill('尚未送出的搜尋');
 await page.locator('#more').click();
 await page.getByText('目前無法讀取店家。').waitFor();
 a.equal(await page.locator('#cards article').count(),0);
 a.equal(await page.locator('.leaflet-marker-icon').count(),1);
 a.equal(await eventHeading.count(),1);
 a.ok(requests.some(x=>x.after==='10000000-0000-4000-a000-000000000001'&&!x.q));
 shopPageMode='normal';
 await db.exec("update friendly_alliance.stores set status='paused' where slug='test-1'");
 await page.locator('#more').click();
 await page.getByRole('heading',{name:'小島'}).waitFor();
 a.equal(await page.locator('#cards article').count(),1);
 a.equal(await page.getByRole('heading',{name:'光盒'}).count(),0);
 a.equal(await page.locator('#query').inputValue(),'尚未送出的搜尋');
 await page.locator('#query').fill('');
 // A non-advancing cursor must not create an endless load-more loop.
 await db.exec("update friendly_alliance.stores set status='active' where slug='test-1'");
 shopPageMode='repeat';
 await page.locator('#filterGo').click();
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.locator('#more').click();
 await page.getByText('目前無法讀取店家。').waitFor();
 a.equal(await page.locator('#cards article').count(),0);
 a.equal(await page.locator('.leaflet-marker-icon').count(),1);
 a.equal(await eventHeading.count(),1);
 shopPageMode='overlap';
 await page.locator('#filterGo').click();
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.locator('#more').click();
 await page.getByText('目前無法讀取店家。').waitFor();
 a.equal(await page.locator('#cards article').count(),0);
 a.equal(await page.locator('.leaflet-marker-icon').count(),1);
 a.equal(await eventHeading.count(),1);
 // Restoring the page must invalidate already rendered data without applying draft filters.
 shopPageMode='normal';
 await page.locator('#filterGo').click();
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.getByRole('heading',{name:'小島'}).waitFor();
 await eventHeading.waitFor();
 await db.exec("update friendly_alliance.stores set status='paused' where slug='test-1'");
 a.equal((await review(3,'pause')).reviewStatus,'paused');
 await page.locator('#query').fill('未套用的搜尋');
 await page.locator('#eventTo').fill(offset(5));
 const beforeRestore=requests.length;
 const restoreReads=await page.evaluate(()=>{
  const original=window.fetch, calls=[];
  window.fetch=(url,...args)=>{calls.push(String(url));return original.call(window,url,...args);};
  try{
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
   // Count initiated reads, including requests aborted before route interception.
   return calls;
  }finally{window.fetch=original;}
 });
 a.equal(restoreReads.filter(x=>new URL(x).searchParams.get('action')==='getFriendlyMap').length,1);
 a.equal(restoreReads.filter(x=>new URL(x).pathname==='/market-intel/public').length,1);
 await page.getByText('此日期區間目前沒有公開市集。').waitFor();
 await page.getByText('顯示 1 間店家',{exact:true}).waitFor();
 a.equal(await page.getByRole('heading',{name:'光盒'}).count(),0);
 a.equal(await page.getByRole('heading',{name:'小島'}).count(),1);
 a.equal(await page.locator('.leaflet-marker-icon').count(),1);
 a.equal(await page.locator('#query').inputValue(),'未套用的搜尋');
 a.equal(await page.locator('#eventTo').inputValue(),offset(5));
 a.ok(requests.slice(beforeRestore).some(x=>x.action==='getFriendlyMap'&&!x.q&&!x.after));
 a.ok(requests.slice(beforeRestore).some(x=>x.kind==='custom'&&x.to===e.end_date&&!x.after));
 // A later visibility return must fetch again, not reuse a completed restore.
 // Visibility-based return also fetches the previously applied filters, not drafts.
 await db.exec("update friendly_alliance.stores set status='active' where slug='test-1'");
 a.equal((await review(4,'approve',approve)).reviewStatus,'active');
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await eventHeading.waitFor();
 a.equal(await page.locator('.leaflet-marker-icon').count(),3);
 // A continuously visible idle tab must revalidate all already loaded pages,
 // without discarding unchanged cards or applying draft search/date inputs.
 await page.clock.install();
 shopPageMode='page';
 await page.goto('https://fixture.invalid/');
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.locator('#mapView').selectOption('all');
 await page.locator('#eventRange').selectOption('custom');
 await page.locator('#eventFrom').fill(day);
 await page.locator('#eventTo').fill(e.end_date);
 await page.locator('#eventGo').click();
 await eventHeading.waitFor();
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.evaluate(()=>{window.__firstCard=document.querySelector('#cards article');window.__firstPin=document.querySelector('.leaflet-marker-icon[title="光盒"]');});
 await page.locator('#more').click();
 await page.getByRole('heading',{name:'小島'}).waitFor();
 a.equal(await page.evaluate(()=>window.__firstCard===document.querySelector('#cards article')&&!!window.__firstPin&&window.__firstPin===document.querySelector('.leaflet-marker-icon[title="光盒"]')),true,'load-more must reuse the first validated card and marker');
 // Restore from a hidden tab must keep the loaded prefix, not silently drop page 2.
 const beforePrefixRestore=requests.length;
 await page.evaluate(()=>{window.__restoreFitCount=0;const original=L.Map.prototype.fitBounds;L.Map.prototype.fitBounds=function(...args){window.__restoreFitCount++;return original.apply(this,args);};document.dispatchEvent(new Event('visibilitychange'));});
 await page.getByText('顯示 2 間店家',{exact:true}).waitFor();
 await eventHeading.waitFor();
 a.ok(requests.slice(beforePrefixRestore).some(x=>x.action==='getFriendlyMap'&&x.after==='10000000-0000-4000-a000-000000000001'));
 a.equal(await page.evaluate(()=>window.__restoreFitCount),0,'restore must preserve map viewport');
 await page.evaluate(()=>{window.__firstCard=document.querySelector('#cards article');window.__firstPin=document.querySelector('.leaflet-marker-icon[title="光盒"]');});
 await page.evaluate(()=>{window.__idleCards=[...document.querySelectorAll('#cards article,#eventCards article')];window.__survivor=document.querySelector('#shop-10000000-0000-4000-a000-000000000002');window.__fitCount=0;const original=L.Map.prototype.fitBounds;L.Map.prototype.fitBounds=function(...args){window.__fitCount++;return original.apply(this,args);};});
 await page.locator('#query').fill('未套用搜尋');
 await page.locator('#eventTo').fill(offset(5));
 let before=requests.length;
 await page.clock.fastForward(120000);
 await page.waitForFunction(()=>!document.querySelector('#more').disabled&&!document.querySelector('#eventMore').disabled);
 a.ok(requests.slice(before).some(x=>x.after==='10000000-0000-4000-a000-000000000001'&&!x.q));
 a.ok(requests.slice(before).some(x=>x.kind==='custom'&&x.to===e.end_date));
 a.equal(await page.evaluate(()=>window.__idleCards.every((card,i)=>card===document.querySelectorAll('#cards article,#eventCards article')[i])),true);
 // A complete shop outage must clear unverified cards and pins, recover
 // both pages automatically, and retain the applied rather than draft search.
 shopPageMode='outage';
 await page.clock.fastForward(120000);
 await page.getByText('目前無法讀取店家。').waitFor();
 a.equal(await page.locator('#cards article').count(),0);
 a.equal(await page.locator('.leaflet-marker-icon[title="光盒"],.leaflet-marker-icon[title="小島"]').count(),0);
 await eventHeading.waitFor();
 shopPageMode='page';
 let shopRecovery=requests.length;
 await page.clock.fastForward(120000);
 await page.getByText('顯示 2 間店家',{exact:true}).waitFor();
 a.ok(requests.slice(shopRecovery).some(x=>x.action==='getFriendlyMap'&&x.after==='10000000-0000-4000-a000-000000000001'&&!x.q));
 a.equal(await page.locator('#query').inputValue(),'未套用搜尋');
 // Failure on the second page also preserves depth for an explicit retry.
 shopPageMode='fail';
 await page.clock.fastForward(120000);
 await page.getByText('目前無法讀取店家。').waitFor();
 a.equal(await page.locator('#cards article').count(),0);
 shopPageMode='page';
 shopRecovery=requests.length;
 await page.locator('#more').click();
 await page.getByText('顯示 2 間店家',{exact:true}).waitFor();
 a.ok(requests.slice(shopRecovery).some(x=>x.action==='getFriendlyMap'&&x.after==='10000000-0000-4000-a000-000000000001'&&!x.q));
 a.equal(await page.locator('#more').getAttribute('data-retry'),null);
 // Refresh identity assertions below refer to the recovered nodes.
 await page.evaluate(()=>{window.__firstCard=document.querySelector('#cards article');window.__firstPin=document.querySelector('.leaflet-marker-icon[title="光盒"]');window.__survivor=document.querySelector('#shop-10000000-0000-4000-a000-000000000002');window.__fitCount=0;});
 await db.exec("update friendly_alliance.stores set status='paused' where slug='test-1'");
 a.equal((await review(5,'pause')).reviewStatus,'paused');
 await page.clock.fastForward(120000);
 await page.getByText('顯示 1 間店家',{exact:true}).waitFor();
 await page.getByText('此日期區間目前沒有公開市集。').waitFor();
 a.equal(await page.getByRole('heading',{name:'光盒'}).count(),0);
 a.equal(await page.getByRole('heading',{name:'小島'}).count(),1);
 a.equal(await page.locator('.leaflet-marker-icon').count(),1);
 a.equal(await page.locator('#query').inputValue(),'未套用搜尋');
 a.equal(await page.evaluate(()=>window.__survivor===document.querySelector('#cards article')&&!window.__firstCard.isConnected&&!window.__firstPin.isConnected),true,'withdrawn card and pin disappear, surviving card is reused');
 a.equal(await page.evaluate(()=>window.__fitCount),0,'background refresh must not reset user map viewport');
 a.equal(await page.locator('#eventTo').inputValue(),offset(5));
 // Load-more itself must revalidate the first page, rather than append to
 // a stale prefix when the first record is withdrawn before the next timer.
 await db.exec("update friendly_alliance.stores set status='active' where slug='test-1'");
 await page.locator('#query').fill('');
 await page.locator('#filterGo').click();
 await page.getByRole('heading',{name:'光盒'}).waitFor();
 await page.locator('#more').waitFor({state:'visible'});
 await db.exec("update friendly_alliance.stores set status='paused' where slug='test-1'");
 before=requests.length;
 await page.locator('#more').click();
 await page.getByText('顯示 1 間店家',{exact:true}).waitFor();
 a.equal(await page.getByRole('heading',{name:'光盒'}).count(),0);
 a.equal(await page.getByRole('heading',{name:'小島'}).count(),1);
 a.ok(requests.slice(before).some(x=>x.action==='getFriendlyMap'&&!x.after));
 a.ok(!requests.slice(before).some(x=>x.action==='getFriendlyMap'&&x.after));
 // Exercise the same withdrawal on the real market RPC with two active events.
 const e2={...e,name:'第二隔離市集',address:'第二隔離活動地址',evidence:'second private test evidence'};
 const stage2=await stageMarketBatch({...ctx,body:{...auth,source_kind:'original',thread_month:e2.start_date.slice(0,7),thread_url:source,source_text:e2.evidence,events:[e2]}});
 a.equal(stage2.ok,true);
 const id2=stage2.rows[0].id;
 a.notEqual(id2,eventId);
 const review2=(revision,action,change={})=>reviewMarketEvent({...ctx,body:{...auth,eventId:id2,revision,action,change}});
 a.equal((await review2(0,'approve',{...approve,verified_address:e2.address})).reviewStatus,'active');
 a.equal((await review(6,'approve',approve)).reviewStatus,'active');
 eventPageMode='page';
 await page.locator('#eventTo').fill(e.end_date);
 await page.locator('#eventGo').click();
 await page.locator('#eventMore').waitFor({state:'visible'});
 a.equal(await eventCard.count(),1);
 // Two-page event restore must also re-read the entire loaded prefix.
 await page.locator('#eventMore').click();
 await page.getByText('顯示 2 場市集',{exact:true}).waitFor();
 const beforeEventRestore=requests.length;
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await page.getByText('顯示 2 場市集',{exact:true}).waitFor();
 a.ok(requests.slice(beforeEventRestore).some(x=>x.kind==='custom'&&x.after));
 await page.locator('#eventGo').click();
 await page.locator('#eventMore').waitFor({state:'visible'});
 a.equal(await eventCard.count(),1);
 const first=await eventCard.getAttribute('id');
 a.ok(['event-'+eventId,'event-'+id2].includes(first));
 if(first==='event-'+eventId)a.equal((await review(7,'pause')).reviewStatus,'paused');
 else a.equal((await review2(1,'pause')).reviewStatus,'paused');
 before=requests.length;
 await page.locator('#eventMore').click();
 await page.getByText('顯示 1 場市集',{exact:true}).waitFor();
 a.equal(await eventCard.count(),1);
 a.notEqual(await eventCard.getAttribute('id'),first);
 a.ok(requests.slice(before).some(x=>x.kind==='custom'&&!x.after));
 a.ok(!requests.slice(before).some(x=>x.kind==='custom'&&x.after));
 a.equal(await page.locator('.leaflet-marker-icon').count(),2);
 // Own feed can return a filtered empty page with a valid continuation.
 ownPageMode='page';
 await page.locator('#eventRecruiting').uncheck();
 await page.locator('#eventGo').click();
 await page.locator('#eventMore').waitFor({state:'visible'});
 await page.locator('#eventMore').click();
 const ownCard=page.locator('#event-own-S_1');
 await ownCard.waitFor();
 a.ok(ownRequests.some(x=>x.after==='S_0'&&x.kind==='custom'&&x.recruiting==='false'));
 a.equal(await ownCard.getByRole('link',{name:'兔彼樂活動詳情'}).getAttribute('href'),'https://2b-love.com/?tenant=tuibile&page=session&ses=S_1');
 a.ok((await ownCard.innerText()).includes(offset(1)+'、'+offset(3)));
 a.equal(await ownCard.getByRole('link',{name:'原始公告'}).count(),0);
 // A failed own source must remove its stale card but preserve external cards.
 ownPageMode='fail';
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await page.getByText(/兔彼樂場次暫時無法讀取/).waitFor();
 a.equal(await ownCard.count(),0);
 a.equal(await page.locator('#eventCards article').count(),1);
 // Do not leave a surviving feed frozen just because the other feed failed.
 // Withdraw the remaining external event while the own endpoint is still down.
 if(first==='event-'+eventId)a.equal((await review2(1,'pause')).reviewStatus,'paused');
 else a.equal((await review(7,'pause')).reviewStatus,'paused');
 const partialBefore=requests.length, ownBefore=ownRequests.length;
 await page.clock.fastForward(120000);
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled&&document.querySelector('#eventCards').children.length===0);
 a.ok(requests.slice(partialBefore).some(x=>x.kind==='custom'&&!x.after));
 a.ok(ownRequests.length>ownBefore);
 a.equal(await page.locator('#eventCards article').count(),0);
 // Recovery needs to revisit the previously loaded second own page, without
 // requiring a click on retry or using unapplied date filters.
 ownPageMode='page';
 const recoveryBefore=ownRequests.length;
 await page.clock.fastForward(120000);
 await ownCard.waitFor();
 a.ok(ownRequests.slice(recoveryBefore).some(x=>x.after==='S_0'));
 a.equal(await page.locator('#eventCards article').count(),1);
 a.equal(await page.locator('#eventMore').getAttribute('data-retry'),null);
 // A total outage clears all data but preserves the applied filters and prefix.
 eventPageMode='fail';ownPageMode='fail';
 await page.clock.fastForward(120000);
 await page.getByText('目前無法讀取市集活動。',{exact:true}).waitFor();
 a.equal(await ownCard.count(),0);
 a.equal(await page.locator('.market-event-pin').count(),0);
 a.equal(await page.locator('#eventCards article').count(),0);
 eventPageMode='page';ownPageMode='page';
 await page.locator('#eventTo').fill(offset(6));
 const totalRecovery=ownRequests.length;
 await page.clock.fastForward(120000);
 await ownCard.waitFor();
 a.ok(ownRequests.slice(totalRecovery).some(x=>x.after==='S_0'&&x.to===e.end_date));
 // Explicit retry during a partial outage must restore the same second page.
 ownPageMode='fail';
 await page.clock.fastForward(120000);
 await page.getByText(/兔彼樂場次暫時無法讀取/).waitFor();
 ownPageMode='page';
 const manualRecovery=ownRequests.length;
 await page.locator('#eventMore').click();
 await ownCard.waitFor();
 a.ok(ownRequests.slice(manualRecovery).some(x=>x.after==='S_0'&&x.to===e.end_date));
 a.equal(await page.locator('#eventTo').inputValue(),offset(6));
 a.equal(await page.locator('#eventCards article').count(),1);
 // A known failed feed must disappear before a slow peer settles.
 // This is a background refresh: old cards are still present at start.
 let releaseExternal;
 holdExternal=new Promise(resolve=>{releaseExternal=resolve;});
 try{
  ownPageMode='fail';
  await page.clock.fastForward(120000);
  await page.getByText('一個市集來源查核失敗，另一來源查核中…',{exact:true}).waitFor();
  a.equal(await ownCard.count(),0);
  a.equal(await page.locator('.market-event-pin').count(),0);
  a.equal(await page.locator('#eventMore').isDisabled(),true);
 }finally{holdExternal=null;releaseExternal();}
 await page.getByText(/兔彼樂場次暫時無法讀取/).waitFor();
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 a.equal(await page.locator('#eventMore').getAttribute('data-retry'),'1');
 // Successful empty response is also a revocation: do not wait for
 // another slow feed to remove a formerly public card.
 ownPageMode='page';
 await page.locator('#eventMore').click();
 await ownCard.waitFor();
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 holdExternal=new Promise(resolve=>{releaseExternal=resolve;});
 try{
  ownPageMode='empty';
  await page.clock.fastForward(120000);
  await ownCard.waitFor({state:'detached'});
  a.equal(await page.locator('.market-event-pin').count(),0);
  a.equal(await page.locator('#eventMore').isDisabled(),true);
 }finally{holdExternal=null;releaseExternal();}
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 a.equal(await page.locator('#eventCards article').count(),0);
 a.equal(await page.locator('#eventMore').getAttribute('data-retry'),null);
 // Foreground performance: an independently validated own event must be
 // visible and navigable while the external source is deliberately held.
 // Do not mistake the partial result for a completed two-source snapshot.
 ownPageMode='single';
 await page.evaluate(()=>{window.__fitCount=0;});
 holdExternal=new Promise(resolve=>{releaseExternal=resolve;});
 try{
  await page.locator('#eventGo').click();
  await ownCard.waitFor();
  a.equal(await ownCard.getByRole('link',{name:'兔彼樂活動詳情'}).getAttribute('href'),'https://2b-love.com/?tenant=tuibile&page=session&ses=S_1');
  a.equal(await page.locator('.market-event-pin').count(),1);
  a.equal(await page.locator('#eventMore').isDisabled(),true);
  a.equal(await page.locator('#eventMessage').textContent(),'部分市集已載入，另一來源查核中…');
  a.equal(await page.evaluate(()=>window.__fitCount),1,'partial result fits its map immediately');
  a.equal(await page.evaluate(()=>{const m=document.querySelector('#map').getBoundingClientRect(),p=document.querySelector('.market-event-pin').getBoundingClientRect();return p.left>=m.left&&p.right<=m.right&&p.top>=m.top&&p.bottom<=m.bottom;}),true,'partial marker is within the map viewport');
 }finally{holdExternal=null;releaseExternal();}
 await page.getByText('顯示 1 場市集',{exact:true}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 a.equal(await page.locator('#eventCards article').count(),1);
 a.equal(await page.evaluate(()=>window.__fitCount),1,'an empty peer must not refit the usable map');
 // A hidden tab must cancel an already-running idle refresh, not merely
 // skip the next timer. Restore still revalidates the entire loaded prefix.
 ownPageMode='page';
 await page.locator('#eventGo').click();
 await page.locator('#eventMore').waitFor({state:'visible'});
 await page.locator('#eventMore').click();
 await ownCard.waitFor();
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 holdExternal=new Promise(resolve=>{releaseExternal=resolve;});
 const idleRequest=page.waitForRequest(r=>new URL(r.url()).pathname==='/market-intel/public');
 try{
  await page.clock.fastForward(120000);
  const pending=await idleRequest;
  const cancelled=page.waitForEvent('requestfailed',{predicate:r=>r===pending});
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  await cancelled;
  a.equal(await page.locator('#eventMore').isDisabled(),false);
  cancelledHold=holdExternal;
 }finally{holdExternal=null;releaseExternal();}
 const hiddenCount=requests.length,hiddenOwn=ownRequests.length;
 await page.clock.fastForward(240000);
 a.equal(requests.length,hiddenCount,'hidden tab must not poll shops or external events');
 a.equal(ownRequests.length,hiddenOwn,'hidden tab must not poll own events');
 await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 await ownCard.waitFor();
 await page.waitForFunction(()=>!document.querySelector('#eventMore').disabled);
 a.ok(ownRequests.slice(hiddenOwn).some(x=>x.after==='S_0'),'visible restore revalidates second own page');
 // Public recruitment configuration follows the backend independently of
 // the data feeds and never advertises an unverified or disabled form.
 const applyLink=page.locator('#applyLink');
 a.equal(await applyLink.isVisible(),false);
 applyMode='open';
 await page.clock.fastForward(120000);
 await applyLink.waitFor({state:'visible'});
 a.equal(await applyLink.getAttribute('href'),'/alliance/apply.html');
 applyMode='closed';
 await page.clock.fastForward(120000);
 await applyLink.waitFor({state:'hidden'});
 applyMode='open';
 await page.clock.fastForward(120000);
 await applyLink.waitFor({state:'visible'});
 applyMode='fail';
 await page.clock.fastForward(120000);
 await applyLink.waitFor({state:'hidden'});
 applyMode='invalid';
 const invalidResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/friendly-shops/apply-config');
 await page.clock.fastForward(120000);
 await invalidResponse;
 a.equal(await applyLink.isVisible(),false);
 applyMode='open';
 await page.clock.fastForward(120000);
 await applyLink.waitFor({state:'visible'});
 await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
 const configHiddenCount=applyRequests;
 await page.clock.fastForward(240000);
 a.equal(applyRequests,configHiddenCount,'hidden tab must not poll recruitment config');
 applyMode='closed';
 await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 await applyLink.waitFor({state:'hidden'});
 a.equal(await page.evaluate(()=>document.querySelector('#applyLink').hidden),true);
 a.deepEqual(errors,[]);
});
