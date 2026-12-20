import {readFile} from 'node:fs/promises';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
import {handleFriendlyApplication} from './store-application-http.mjs';
import {readFriendlyMap} from './public-map-api.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MAP_PLAYWRIGHT_MODULE||'playwright');
const binary=process.env.MAP_BROWSER_MODULE?(await import(process.env.MAP_BROWSER_MODULE)).default:null;
const staticType={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html'};
const allowedStatic=/^(?:vendor\/)?[A-Za-z0-9_.-]+\.(?:css|html|m?js)$/;
const fakeWidget=`globalThis.turnstile={ready(f){f()},render(el,options){
  const b=document.createElement('button');b.type='button';b.textContent='完成測試驗證';
  b.onclick=()=>{b.disabled=true;options.callback('fixture-challenge');};el.append(b);
  this.reset=()=>{b.disabled=false};this.remove=()=>b.remove();return 'fixture-widget';
 }};window.twoBlFriendlyProofReady();`;
test('390px store application from real map, natural retry and private review queue',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon;create role authenticated;create role service_role;');
 for(const n of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read'])
   await db.exec(await readFile(new URL(n+'.candidate.sql',import.meta.url),'utf8'));
 const browser=await chromium.launch(binary?{executablePath:await binary.executablePath(),args:binary.args.filter(x=>x!=='--disable-web-security'&&x!=='--allow-running-insecure-content'),headless:true}:{headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const env={FRIENDLY_APPLICATION_ENABLED:'false',FRIENDLY_TURNSTILE_SITE_KEY:'fixture-site-key',FRIENDLY_TURNSTILE_SECRET:'fixture-secret',
   FRIENDLY_APPLICATION_LIMITER:{limit:async()=>({success:true})}};
 const errors=[],seen=[];
 page.on('pageerror',e=>errors.push(String(e)));
 let ackLost=true,verdictOk=true;
 const rpc=new Map([['friendly_submit_store_application',3],['friendly_map_page',7]]);
 const dbRpc=async(_,n,p)=>{
   a.ok(rpc.has(n));
   const placeholders=Array.from({length:rpc.get(n)},(_,i)=>'$'+(i+1)).join(',');
   return (await db.query('select public.'+n+'('+placeholders+') data',Object.values(p))).rows[0].data;
 };
 await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname==='2b-love.com'){
     const f=u.pathname==='/alliance/'?'index.html':u.pathname.slice('/alliance/'.length);
     if(!u.pathname.startsWith('/alliance/')||!allowedStatic.test(f))return route.abort();
     const content=await readFile(new URL('site/'+f,import.meta.url)).catch(()=>null);
     return content?route.fulfill({body:content,contentType:staticType[f.slice(f.lastIndexOf('.'))]}):route.abort();
   }
   if(u.hostname==='challenges.cloudflare.com'&&u.pathname==='/turnstile/v0/api.js'&&u.searchParams.get('onload')==='twoBlFriendlyProofReady')
     return route.fulfill({body:fakeWidget,contentType:'text/javascript'});
   if(u.hostname==='tile.openstreetmap.org')return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
   if(u.hostname!=='2bl-v7.ndiangrace.workers.dev')return route.abort();
   if(u.pathname==='/'){
     const p=Object.fromEntries(u.searchParams);p._tenantId=p.tenant;
     const data=await readFriendlyMap({env,p,dbRpc});
     return route.fulfill({status:data.status||200,json:data,headers:{'access-control-allow-origin':'https://2b-love.com'}});
   }
   const headers=new Headers(req.headers());headers.set('CF-Connecting-IP','192.0.2.1');
   const body=req.postData();
   const response=await handleFriendlyApplication({env,request:new Request(u,{method:req.method(),headers,body:body??undefined}),
    dbRpc,verifyFetch:async()=>Response.json({success:verdictOk,hostname:'2b-love.com',action:'friendly_store_application'})});
   if(req.method()==='POST'){
     seen.push(JSON.parse(body));
     if(ackLost&&response.status===202){ackLost=false;return route.abort();}
   }
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
 });
 await page.goto('https://2b-love.com/alliance/apply.html');
 await page.getByText('店家申請暫未開放。').waitFor({timeout:6000});
 a.equal(await page.locator('#applyForm').isVisible(),false);
 env.FRIENDLY_APPLICATION_ENABLED='true';
 await page.getByRole('button',{name:'重試連線'}).click();
 await page.getByRole('button',{name:'完成測試驗證'}).waitFor();
 await page.goto('https://2b-love.com/alliance/');
 await page.getByRole('link',{name:'我是店家｜申請加入聯盟'}).click();
 await page.getByRole('button',{name:'完成測試驗證'}).waitFor();
 a.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await page.setViewportSize({width:320,height:800});
 a.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await page.setViewportSize({width:390,height:844});
 a.equal(await page.getByRole('button',{name:'送出加入申請'}).isEnabled(),false);
 await page.getByLabel('店家名稱（必填）').fill('手機合成店');
 await page.getByLabel('所在縣市（必填）').selectOption('臺中市');
 await page.getByLabel('店面地址（必填）').fill('虛構測試路');
 await page.getByLabel('聯絡人（必填）').fill('合成聯絡人');
 await page.getByLabel('電子郵件',{exact:true}).fill('private@example.invalid');
 await page.getByLabel('商品寄賣').check();
 await page.getByLabel(/^店家自有的寄賣報名表連結/).fill('https://shop.example.invalid/form');
 await page.getByLabel('同意審核後刊登店家資訊').check();
 await page.getByRole('button',{name:'完成測試驗證'}).click();
 // Individually valid Traditional Chinese fields can exceed the existing
 // PostgreSQL byte budget; keep the form editable and avoid any POST.
 await page.locator('[name=description]').fill('店'.repeat(1800));
 await page.locator('[name=private_terms]').fill('條'.repeat(1800));
 await page.locator('[name=website]').fill('https://example.invalid/'+'a'.repeat(1400));
 await page.locator('[name=venue_photo_url]').fill('https://example.invalid/'+'b'.repeat(1400));
 await page.locator('[name=consignment_url]').fill('https://example.invalid/'+'c'.repeat(800));
 await page.getByRole('button',{name:'送出加入申請'}).click();
 await page.getByText('申請資料總量過大，請縮短簡介、合作條件或照片連結後再送出。',{exact:true}).waitFor();
 a.equal(seen.length,0);
 a.equal(await page.locator('[name=private_terms]').isEnabled(),true);
 a.equal(await page.locator('#uncertainNotice').isVisible(),false);
 a.equal(await page.locator('[name=description]').inputValue(),'店'.repeat(1800));
 // Shortening the same form must not require abandoning the verification.
 for(const field of ['description','private_terms','website','venue_photo_url'])await page.locator('[name='+field+']').fill('');
 await page.locator('[name=consignment_url]').fill('https://shop.example.invalid/form');
 env.FRIENDLY_APPLICATION_ENABLED='false';
 await page.getByRole('button',{name:'送出加入申請'}).click();
 await page.getByText('店家申請暫未開放，資料仍保留。開放後可再試。').waitFor();
 a.equal(seen.length,0);
 a.equal(await page.getByLabel('店家名稱（必填）').inputValue(),'手機合成店');
 env.FRIENDLY_APPLICATION_ENABLED='true';
 verdictOk=false;
 await page.getByRole('button',{name:'送出加入申請'}).click();
 await page.getByText('驗證未通過或已過期，請重新驗證').waitFor();
 a.equal(await page.locator('[name=private_terms]').isEnabled(),true);
 a.equal(await page.locator('#uncertainNotice').isVisible(),false);
 a.equal((await db.query('select count(*)::int n from friendly_alliance.stores')).rows[0].n,0);
 await page.locator('[name=private_terms]').fill('確認拒絕後可修改');
 verdictOk=true;
 await page.getByRole('button',{name:'完成測試驗證'}).click();
 await page.getByRole('button',{name:'送出加入申請'}).click();
 await page.getByText('尚未收到送出確認，資料仍保留在這頁。請驗證後再試。').waitFor();
 a.equal(await page.getByLabel('店家名稱（必填）').inputValue(),'手機合成店');
 a.equal(await page.locator('#uncertainNotice').isVisible(),true);
 a.equal(await page.locator('[name=private_terms]').isEnabled(),false);
 a.equal(await page.locator('[name=private_terms]').inputValue(),'確認拒絕後可修改');
 // A later definite rejection does not resolve an earlier ambiguous receipt.
 verdictOk=false;
 await page.getByRole('button',{name:'完成測試驗證'}).click();
 await page.getByRole('button',{name:'送出加入申請'}).click();
 await page.getByText('驗證未通過或已過期，請重新驗證').waitFor();
 a.equal(await page.locator('[name=private_terms]').isEnabled(),false);
 a.equal(await page.locator('#uncertainNotice').isVisible(),true);
 verdictOk=true;
 await page.getByRole('button',{name:'完成測試驗證'}).click();
 await page.getByRole('button',{name:'送出加入申請'}).click();
 await page.getByRole('heading',{name:'已收到店家加入申請'}).waitFor();
 a.equal(seen.length,4);
 a.notEqual(seen[0].request_id,seen[1].request_id);
 a.deepEqual(seen[1],seen[2]);a.deepEqual(seen[1],seen[3]);
 a.equal((await db.query("select private_terms from friendly_alliance.offers")).rows[0].private_terms,'確認拒絕後可修改');
 a.deepEqual((await db.query("select name,status from friendly_alliance.stores")).rows,[{name:'手機合成店',status:'pending'}]);
 await page.goto('https://2b-love.com/alliance/');
 await page.getByText('目前尚無公開店家。').waitFor();
 a.equal(await page.getByRole('heading',{name:'手機合成店'}).count(),0);
 a.deepEqual(errors,[]);
});
