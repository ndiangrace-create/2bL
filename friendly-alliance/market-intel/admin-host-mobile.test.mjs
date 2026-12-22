import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {patchMarketAdmin} from './patch-admin.mjs';
const origin='https://2b-love.com',api='https://2bl-v7.ndiangrace.workers.dev';
const email='owner@example.invalid',token='local.synthetic.session';
test('reviewed Settings host: owner-only entry, real transport, revoked session, no credentials in URL',async t=>{
 const raw=await readFile(process.env.MARKET_REVIEWED_ADMIN,'utf8');
 const reviewedCommit=process.env.MARKET_REVIEWED_ADMIN_COMMIT;
 const options=reviewedCommit?{reviewedCommit}:{};
 assert.throws(()=>patchMarketAdmin(raw+'x',options),/differs/);
 assert.throws(()=>patchMarketAdmin(raw,{reviewedCommit:'unreviewed'}),/differs/);
 const app=patchMarketAdmin(raw,options);
 assert.throws(()=>patchMarketAdmin(app,options),/differs/);
 if(reviewedCommit){
  assert.throws(()=>patchMarketAdmin(raw),/differs/,'unified candidate must not silently switch its baseline');
  const start="let correctionError;";
  const end="if(r?.code==='relink_available' && r.registrationId){";
  const memberBlock=s=>s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)));
  assert.ok(memberBlock(raw).includes("r.reviewStatus==='已接回'"));
  assert.ok(memberBlock(raw).includes("openMemberDetail(nextEmail,{replace:true,skipHistory:true})"));
  assert.equal(memberBlock(app),memberBlock(raw),'preserve previously linked member behavior');
 }
 assert.ok(app.includes('installFriendlyAllianceTile();'));
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:320,height:844},isMobile:true,hasTouch:true});
 page.setDefaultTimeout(15000);
 await page.addInitScript(({email,token})=>{
  if(location.origin==='https://2b-love.com')localStorage.setItem('tb_v3',JSON.stringify({email,token,role:'organizer_owner',tenantId:'tuibile'}));
 },{email,token});
 const calls=[];let restricted=false,pageRole='platform_super_admin';
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  // Legacy /admin/me uses a token query; the new market module must not.
  if((u.origin===origin&&u.pathname.startsWith('/alliance/market-intel/'))||(u.origin===api&&u.pathname.startsWith('/market-intel/'))){
   assert.ok(!u.href.includes(token)&&!u.href.includes(encodeURIComponent(token))&&!u.href.includes(email)&&!u.href.includes(encodeURIComponent(email)));
  }
  if(u.origin===origin){
   if(u.pathname==='/admin.html')return route.fulfill({body:app,contentType:'text/html'});
   if(u.pathname==='/s/api/admin/me')return route.fulfill({json:{email,tenant_id:pageRole==='platform_super_admin'?'platform':'tuibile',display_name:'測試帳號',
    role:pageRole,normalized_role:pageRole,authorization:{role:pageRole,scopeType:pageRole==='platform_super_admin'?'platform':pageRole==='organizer_owner'?'all':'event',
    allowedSessionIds:pageRole==='organizer_admin'?['TEST']:null,capabilities:{canManageTenantSettings:pageRole!=='organizer_admin',canPlatform:pageRole==='platform_super_admin'}}}});
   if(u.pathname==='/s/api')return route.fulfill({json:{data:[]}});
   if(u.pathname.startsWith('/alliance/market-intel/')){
    const f=u.pathname.split('/').at(-1);
    if(!['admin-host.mjs','admin.mjs','event-contract.mjs','admin.css'].includes(f))return route.abort();
    assert.equal(req.postData(),null);
    return route.fulfill({body:await readFile(new URL(f,import.meta.url)),contentType:f.endsWith('.css')?'text/css':'text/javascript'});
   }
  }
  if(u.origin===api&&u.pathname.startsWith('/market-intel/')){
   const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   assert.equal(req.method(),'POST');assert.equal(u.search,'');assert.equal(u.pathname,'/market-intel/inbox');
   const body=JSON.parse(req.postData());calls.push(body);
   assert.deepEqual(body,{reviewStatus:'pending',after:null,_tenantId:'tuibile',email,token});
   assert.equal(req.headers().cookie,undefined);
   return restricted?route.fulfill({status:403,headers,json:{ok:false,error:'無管理權限'}}):route.fulfill({headers,json:{ok:true,rows:[{id:'11111111-1111-4111-8111-111111111111',record:{name:'隔離市集',city:'臺中市',start_date:'2027-01-16'}}],next:null}});
  }
  return route.abort();
 });
 await page.goto(origin+'/admin.html?tenant=tuibile');
 await page.locator('#tab-settings').click();
 const tile=page.getByRole('button',{name:/全台市集情報/});
 await tile.click();
 const dialog=page.getByRole('dialog',{name:'全台市集情報管理'});
 await dialog.getByRole('button',{name:/隔離市集/}).waitFor();
 assert.equal(page.url(),origin+'/admin.html?tenant=tuibile');
 assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 await dialog.getByLabel('串文月份').fill('2027-01');
 await dialog.getByLabel('Facebook 月串原始網址').fill('https://www.facebook.com/groups/example/posts/123/');
 await dialog.getByLabel('公開活動原文').fill('測試公開活動');
 const hasUnloadWarning=()=>page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;});
 assert.equal(await hasUnloadWarning(),true);
 const sourceDismissed=page.waitForEvent('dialog').then(async d=>{assert.match(d.message(),/下載備份/);await d.dismiss();});
 await dialog.getByRole('button',{name:'返回系統設定'}).click();await sourceDismissed;
 assert.equal(await dialog.getByLabel('公開活動原文').inputValue(),'測試公開活動');
 await dialog.getByRole('button',{name:'依段落建立人工草稿'}).click();
 await dialog.getByRole('group',{name:'活動 1'}).waitFor();
 const dismissed=page.waitForEvent('dialog').then(async d=>{assert.match(d.message(),/下載備份/);await d.dismiss();});
 await dialog.getByRole('button',{name:'返回系統設定'}).click();await dismissed;
 assert.equal(await dialog.getByLabel('原文證據').inputValue(),'測試公開活動');
 const accepted=page.waitForEvent('dialog').then(async d=>{assert.match(d.message(),/放棄本頁進度/);await d.accept();});
 await page.keyboard.press('Escape');await accepted;
 assert.equal(await page.locator('dialog[aria-label="全台市集情報管理"]').count(),0);
 assert.equal(await hasUnloadWarning(),false,'retirement removes unload listener');
 restricted=true;await tile.click();
 await dialog.getByText('目前無法使用市集情報管理。請返回設定確認管理權限。').waitFor();
 assert.equal(await dialog.getByText('隔離市集',{exact:false}).count(),0);
 await dialog.getByRole('button',{name:'返回系統設定'}).click();
 assert.equal(await page.locator('dialog[aria-label="全台市集情報管理"]').count(),0);
 const prior=calls.length;
 pageRole='organizer_admin';await page.reload();await page.locator('#tab-settings').click();
 assert.equal(await tile.count(),0);assert.equal(calls.length,prior);
});
