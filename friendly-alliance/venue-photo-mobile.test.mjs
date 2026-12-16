import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildSharedStaticRelease} from './build-shared-static-release.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const origin='https://2b-love.com', api='2bl-v7.ndiangrace.workers.dev';
const photo='https://photos.example.invalid/album?id=1';
const files={'apply.html':'text/html','apply.js':'text/javascript','core.js':'text/javascript','shared.css':'text/css','apply.css':'text/css'};
const widget=`globalThis.fixtureWidgetOptions=[];globalThis.turnstile={render(el,o){globalThis.fixtureWidgetOptions.push(o);const b=document.createElement('button');b.type='button';b.textContent='測試驗證';b.onclick=()=>{b.disabled=true;o.callback('fixture-proof')};el.append(b);this.reset=()=>{if(globalThis.fixtureResetFails)throw new Error('fixture reset failure');b.disabled=false};this.remove=()=>b.remove();return 'fixture-widget'}};window.twoBlFriendlyProofReady();`;
for(const [width,link] of [[320,photo],[390,'']]){
 test(`mobile ${width}px no fee promise, optional photo, invalid URL and lost acknowledgment`,async t=>{
  // The narrow-screen case must exercise the same bytes as the offline
  // release package, not just the source files in site/.
  let fixtureRoot=new URL('site/',import.meta.url);
  if(width===320){
   const dir=await mkdtemp(join(tmpdir(),'2bl-apply-package-'));
   t.after(()=>rm(dir,{recursive:true,force:true}));
   const destination=join(dir,'static');
   const manifest=await buildSharedStaticRelease({mainRoot:fileURLToPath(new URL('../reviewed-main/',import.meta.url)),destination});
   assert.equal(manifest.deployable,false);
   fixtureRoot=pathToFileURL(join(destination,'public','alliance')+'/');
  }
  const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(10000);
  const sent=[],unexpected=[],errors=[];
  let configMode='ready',siteKey='fixture-site-key';
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url());
   if(u.origin===origin&&u.pathname.startsWith('/alliance/')){
    const f=u.pathname.split('/').pop();
    if(Object.hasOwn(files,f))return r.fulfill({body:await readFile(new URL(f,fixtureRoot)),contentType:files[f]});
   }
   if(u.origin==='https://challenges.cloudflare.com'&&u.pathname==='/turnstile/v0/api.js'&&u.searchParams.get('onload')==='twoBlFriendlyProofReady')
    return r.fulfill({body:widget,contentType:'text/javascript'});
   if(u.hostname===api&&u.searchParams.get('tenant')==='tuibile'){
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'};
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(u.pathname==='/friendly-shops/apply-config'&&req.method()==='GET'){
     if(configMode==='unavailable')return r.fulfill({status:503,json:{error:'fixture unavailable'},headers});
     return r.fulfill({json:{ready:true,site_key:siteKey,action:'friendly_store_application'},headers});
    }
    if(u.pathname==='/friendly-shops/apply'&&req.method()==='POST'){
     sent.push(req.postDataJSON());
     if(sent.length===1)return r.abort();
     return r.fulfill({status:202,json:{accepted:true},headers});
    }
   }
   // Never contact an actual service, even on unexpected URLs.
   unexpected.push(req.url());return r.abort();
  });
  await page.goto(origin+'/alliance/apply.html');
  await page.getByRole('button',{name:'測試驗證'}).waitFor();
  assert.equal(await page.getByText(/首波|不收費|免費|不需付款|免付款|免收費|零費用/).count(),0);
  assert.equal(await page.getByRole('heading',{name:'邀請店家加入友善店家聯盟'}).isVisible(),true);
  assert.equal(await page.locator('[name=venue_photo_url]').isVisible(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  assert.equal(await page.locator('#send').isEnabled(),false);
  for(const [name,value] of Object.entries({name:'合成測試店',address:'測試路1號',owner_name:'測試人',email:'test@example.invalid',website:'https://shop.example.invalid'}))
   await page.locator('[name='+name+']').fill(value);
  await page.locator('[name=city]').selectOption('臺中市');
  await page.locator('[name=kinds][value=consignment]').check();
  await page.locator('[name=consignment_url]').fill('https://shop.example.invalid/form');
  await page.locator('[name=public_consent][value=yes]').check();
  await page.getByRole('button',{name:'測試驗證'}).click();
  await page.locator('[name=venue_photo_url]').fill('http://photos.example.invalid');
  await page.locator('#send').click();
  await page.getByText('場地照片連結請填寫有效 HTTPS 網址，不可含登入資訊。').waitFor();
  assert.equal(sent.length,0);
  await page.locator('[name=venue_photo_url]').fill(link);
  configMode='unavailable';
  await page.locator('#send').click();
  await page.getByText('暫時無法確認申請是否開放，資料仍保留。請稍後再試。').waitFor();
  assert.equal(sent.length,0);
  assert.equal(await page.locator('[name=venue_photo_url]').inputValue(),link);
  configMode='ready';siteKey='fixture-rotated-key';
  await page.locator('#send').click();
  await page.getByText('申請驗證設定已變更，資料仍保留。請重試連線。').waitFor();
  assert.equal(sent.length,0);
  assert.equal(await page.locator('#send').isEnabled(),false);
  // Delayed callbacks from a revoked site key must not re-enable submit.
  await page.evaluate(()=>globalThis.fixtureWidgetOptions[0].callback('stale-proof'));
  assert.equal(await page.locator('#send').isEnabled(),false);
  await page.getByRole('button',{name:'重試連線'}).click();
  await page.getByRole('button',{name:'測試驗證'}).waitFor();
  await page.evaluate(()=>globalThis.fixtureWidgetOptions[0].callback('stale-proof'));
  assert.equal(await page.locator('#send').isEnabled(),false);
  await page.getByRole('button',{name:'測試驗證'}).click();
  await page.evaluate(()=>{const old=globalThis.fixtureWidgetOptions[0];old['expired-callback']();old['error-callback']();old['timeout-callback']();old['unsupported-callback']();old.callback('stale-proof');});
  assert.equal(await page.locator('#send').isEnabled(),true);
  assert.equal(await page.getByRole('button',{name:'重試連線'}).isVisible(),false);
  assert.equal(await page.locator('[name=venue_photo_url]').inputValue(),link);
  assert.equal(await page.locator('[name=name]').inputValue(),'合成測試店');
  if(width===320)await page.evaluate(()=>{globalThis.fixtureResetFails=true;});
  await page.locator('#send').click();
  await page.getByText('尚未收到送出確認，資料仍保留在這頁。請驗證後再試。').waitFor();
  assert.equal(await page.locator('[name=venue_photo_url]').inputValue(),link);
  if(width===320){
   assert.equal(await page.getByRole('button',{name:'重試連線'}).isVisible(),true);
   await page.evaluate(()=>globalThis.fixtureWidgetOptions[1].callback('stale-after-reset'));
   assert.equal(await page.locator('#send').isEnabled(),false);
   await page.evaluate(()=>{globalThis.fixtureResetFails=false;});
   await page.getByRole('button',{name:'重試連線'}).click();
   await page.getByRole('button',{name:'測試驗證'}).waitFor();
   assert.equal(await page.locator('[name=name]').inputValue(),'合成測試店');
   assert.equal(await page.locator('[name=venue_photo_url]').inputValue(),link);
  }
  await page.getByRole('button',{name:'測試驗證'}).click();
  await page.locator('#send').click();
  await page.getByRole('heading',{name:'已收到店家加入申請'}).waitFor();
  assert.equal(sent.length,2);
  assert.equal(sent[0].turnstile_token,'fixture-proof');
  assert.equal(sent[1].turnstile_token,'fixture-proof');
  assert.equal(sent[0].request_id,sent[1].request_id);
  assert.deepEqual(sent[0].application,sent[1].application);
  assert.equal(sent[0].application.venue_photo_url??'',link);
  assert.equal(Object.hasOwn(sent[0].application,'venue_photo_url'),Boolean(link));
  assert.equal(sent[0].application.website,'https://shop.example.invalid');
  assert.equal(sent[0].application.consignment_url,'https://shop.example.invalid/form');
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 });
}
