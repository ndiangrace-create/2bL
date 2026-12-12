import { readFile } from 'node:fs/promises';
import { strict as a } from 'node:assert';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { readFriendlyMap } from './public-map-api.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MAP_PLAYWRIGHT_MODULE||'playwright');
const binary=process.env.MAP_BROWSER_MODULE?(await import(process.env.MAP_BROWSER_MODULE)).default:null;
const staticType={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html'};
test('390px official-shaped map UI → shared Worker adapter → PostgreSQL', async t=>{
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role;');
 for(const f of ['schema.candidate.sql','public-map-rpc.candidate.sql']) await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
 for(const [i,name,city,lat,lng] of [[1,'光盒','臺中市',24.148,120.67],[2,'小島','澎湖縣',23.56,119.59]]){
  await db.query("insert into friendly_alliance.stores (id,tenant_id,source,name,city,address,latitude,longitude,slug,status,public_consent,product_categories) values ($1,'tuibile','import',$2,$3,'合成測試地址',$4,$5,$6,'active',true,array['紙品'])",['10000000-0000-4000-a000-00000000000'+i,name,city,lat,lng,'test-'+i]);
 }
 await db.query("insert into friendly_alliance.offers(store_id,kind,application_url,application_verified_url,application_verified_at) values ('10000000-0000-4000-a000-000000000001','consignment','https://example.invalid/open-form','https://example.invalid/open-form',now())");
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
 a.equal(await page.locator('.filters').isVisible(),false);
 a.deepEqual(errors,[]);
});
