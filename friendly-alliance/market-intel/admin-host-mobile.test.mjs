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
 const eventId='11111111-1111-4111-8111-111111111111';
 let eventStatus='pending',eventRevision=0,ownRevision=0,ownLocation=null;
 let reviewGate=null,ownWriteGate=null,ownReadGate=null;
 const deferred=()=>{let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};};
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
   assert.equal(req.method(),'POST');assert.equal(u.search,'');
   const body=JSON.parse(req.postData());calls.push(body);
   assert.equal(req.headers().cookie,undefined);
   assert.deepEqual({_tenantId:body._tenantId,email:body.email,token:body.token},{_tenantId:'tuibile',email,token});
   if(restricted)return route.fulfill({status:403,headers,json:{ok:false,error:'無管理權限'}});
   const reply=json=>route.fulfill({headers,json});
   if(u.pathname==='/market-intel/inbox'){
    assert.deepEqual(body,{reviewStatus:body.reviewStatus,after:null,_tenantId:'tuibile',email,token});
    return reply({ok:true,rows:body.reviewStatus===eventStatus?[{id:eventId,review_status:eventStatus,revision:eventRevision,issues:[],record:{name:'隔離市集',organizer:'隔離主辦',city:'台中市',address:'測試地址',start_date:'2027-01-16',end_date:'2027-01-17',deadline:null,application_url:'https://example.invalid/apply',source_url:'https://www.facebook.com/groups/example/posts/123/',fee:'',categories:['手作'],evidence:'測試原文'}}]:[],next:null});
   }
   if(u.pathname==='/market-intel/review'){
    assert.deepEqual(body,{eventId,revision:eventRevision,action:'reject',change:{},_tenantId:'tuibile',email,token});
    assert.ok(reviewGate);await reviewGate.promise;eventStatus='rejected';eventRevision++;
    return reply({ok:true,reviewStatus:eventStatus,revision:eventRevision});
   }
   if(u.pathname==='/market-intel/own-location-read'){
    assert.deepEqual(body,{sessionId:'OWN-1',_tenantId:'tuibile',email,token});
    if(ownRevision===1&&ownReadGate)await ownReadGate.promise;
    return reply({ok:true,session:{id:'OWN-1',name:'隔離自家場次',venue:'隔離場地',region:'台中',status:'報名中',force_cancel:false},location:ownLocation,revision:ownRevision});
   }
   if(u.pathname==='/market-intel/own-location-review'){
    assert.deepEqual(body,{sessionId:'OWN-1',revision:0,action:'verify',change:{verified:true,verified_venue:'隔離場地',verified_region:'台中',city:'台中市',address:'隔離地址',latitude:24.1,longitude:120.6},_tenantId:'tuibile',email,token});
    assert.ok(ownWriteGate);await ownWriteGate.promise;ownRevision++;ownLocation={...body.change,revision:ownRevision,enabled:true};
    return reply({ok:true,revision:ownRevision,enabled:true});
   }
   throw Error('unexpected market route '+u.pathname);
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
 // Exercise actual Settings dialog close and Escape, not merely the module guard callback.
 await tile.click();await dialog.getByRole('button',{name:/隔離市集/}).click();
 await dialog.getByLabel('確認退回，不公開').check();
 reviewGate=deferred();
 await dialog.getByRole('button',{name:'退回',exact:true}).click();
 await dialog.getByText('審核儲存中，請稍候',{exact:true}).waitFor();
 const expectBusyClose=async()=>{
  await dialog.getByRole('button',{name:'返回系統設定'}).click();
  await dialog.getByText('正在處理資料，請等本次操作結束，再下載備份或返回設定。',{exact:true}).waitFor();
  assert.equal(await dialog.isVisible(),true);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(),true);
  assert.equal(await hasUnloadWarning(),true);
 };
 await expectBusyClose();reviewGate.release();
 await dialog.getByText('審核已儲存，請查看最新狀態',{exact:true}).waitFor();
 assert.equal(await dialog.getByLabel('審核狀態').inputValue(),'rejected');
 assert.equal(await hasUnloadWarning(),false);
 await dialog.getByRole('button',{name:'返回系統設定'}).click();
 await dialog.waitFor({state:'detached'});
 await tile.click();await dialog.getByLabel('自家場次編號').fill('OWN-1');
 await dialog.getByRole('button',{name:'讀取自家場次定位',exact:true}).click();
 await dialog.getByText('尚未設定定位',{exact:true}).waitFor();
 await dialog.getByLabel('自家場次縣市').selectOption('台中市');
 await dialog.getByLabel('自家場次公開地址').fill('隔離地址');
 await dialog.getByLabel('自家場次緯度').fill('24.1');
 await dialog.getByLabel('自家場次經度').fill('120.6');
 await dialog.getByLabel('已核對原場地及地址座標，同意公開').check();
 ownWriteGate=deferred();ownReadGate=deferred();
 await dialog.getByRole('button',{name:'核對並啟用定位',exact:true}).click();
 await dialog.getByText('定位儲存中，請稍候',{exact:true}).waitFor();
 await expectBusyClose();ownWriteGate.release();
 await dialog.getByText('讀取最新場次及定位',{exact:true}).waitFor();
 await expectBusyClose();
 assert.equal(await dialog.getByLabel('自家場次編號').isDisabled(),true);
 ownReadGate.release();
 await dialog.getByText('定位已儲存，已讀取最新定位',{exact:true}).waitFor();
 assert.equal(await hasUnloadWarning(),false);
 assert.equal(await dialog.getByLabel('自家場次編號').isDisabled(),false);
 await dialog.getByRole('button',{name:'返回系統設定'}).click();
 await dialog.waitFor({state:'detached'});
 assert.equal(calls.filter(x=>x.eventId===eventId).length,1);
 assert.equal(calls.filter(x=>x.action==='verify').length,1);
 restricted=true;await tile.click();
 await dialog.getByText('目前無法使用市集情報管理。請返回設定確認管理權限。').waitFor();
 assert.equal(await dialog.getByText('隔離市集',{exact:false}).count(),0);
 await dialog.getByRole('button',{name:'返回系統設定'}).click();
 assert.equal(await page.locator('dialog[aria-label="全台市集情報管理"]').count(),0);
 const prior=calls.length;
 pageRole='organizer_admin';await page.reload();await page.locator('#tab-settings').click();
 assert.equal(await tile.count(),0);assert.equal(calls.length,prior);
});
