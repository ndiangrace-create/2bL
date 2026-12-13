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
 const requests=[],errors=[];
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
  if(url.pathname==='/friendly-shops/apply-config')return route.fulfill({json:{ready:false},headers});
  const q=Object.fromEntries(url.searchParams);requests.push(q);
  if(url.pathname==='/market-intel/public'){
    const data=await listPublicMarketEvents({env:{},query:{...q,limit:Number(q.limit),recruiting:q.recruiting==='true'},dbRpc:marketRpc});
    return route.fulfill({json:data,status:data.status||200,headers});
  }
  a.equal(q.action,'getFriendlyMap');
  const data=await readFriendlyMap({p:{...q,_tenantId:q.tenant},dbRpc:async(_,name,p)=>{
   a.equal(name,'friendly_map_page');
   return (await db.query('select public.friendly_map_page($1,$2,$3,$4,$5,$6,$7) as data',Object.values(p))).rows[0].data;
  }});
  return route.fulfill({json:data,status:data.status||200,headers});
 });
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
 await page.goto('https://fixture.invalid/?shop=test-1');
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
 a.deepEqual(errors,[]);
});
