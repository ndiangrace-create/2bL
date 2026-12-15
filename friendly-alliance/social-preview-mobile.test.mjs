import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {buildSharedStaticRelease} from './build-shared-static-release.mjs';
import {previewFriendlySocialDraft,saveFriendlySocialDraft} from './social-preview-api.mjs';
const id='11111111-1111-4111-8111-111111111111';
const row={id,tenant_id:'tuibile',name:'隔離店家',city:'臺中市',address:'隔離地址',slug:'test-shop',status:'active',public_consent:true,review_revision:2,latitude:24,longitude:120,offers:[{kind:'rental'}],photos:[]};
const auth={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:'22222222-2222-4222-8222-222222222222'};
test('390px packaged owner host opens current social preview without creating a campaign',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'2bl-social-preview-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const out=join(dir,'static');await buildSharedStaticRelease({mainRoot:fileURLToPath(new URL('../reviewed-main/',import.meta.url)),destination:out});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const actions=[],errors=[];let revoked=false,platform=false,writes=0;
 page.on('pageerror',e=>errors.push(String(e)));
 const origin='https://2b-love.com';
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin===origin&&u.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name="viewport" content="width=device-width"><script type="module">import {openStoreAdminDialog} from '/alliance/admin/admin-host.mjs';openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:'owner@example.invalid',token:'a.b.c'})});</script>`});
  if(u.origin===origin&&u.pathname.startsWith('/alliance/admin/')&&!u.pathname.includes('..')){
   const body=await readFile(join(out,'public',u.pathname.slice(1))).catch(()=>null);
   return body?route.fulfill({body,contentType:({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css'})[extname(u.pathname)]||'application/octet-stream'}):route.abort();
  }
  if(u.origin!=='https://2bl-v7.ndiangrace.workers.dev'||u.pathname!=='/friendly-alliance/admin')return route.abort();
  const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'};
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const {action,payload,email,token}=req.postDataJSON();actions.push(action);
  if(action==='readFriendlyStoreAdmin')return route.fulfill({headers,json:payload.storeId?{ok:true,store:{...row,revision:2,consent:true,contact:{phone:'PRIVATE PHONE'}}}:{ok:true,rows:payload.storeStatus==='active'?[{id,name:row.name,city:row.city}]:[],nextCursor:null}});
  assert.ok(['previewFriendlySocialDraft','saveFriendlySocialDraft'].includes(action));
  const handler=action==='previewFriendlySocialDraft'?previewFriendlySocialDraft:saveFriendlySocialDraft;
  const result=await handler({env:{},body:{...payload,_tenantId:'tuibile',email,token},
    loadFreshAdminAuthorization:async()=>platform?{...auth,role:'platform_super_admin',scopeType:'platform',capabilities:{canPlatform:true}}:auth,
    dbRpc:async(e,n,p)=>{
      if(n==='friendly_social_source')return revoked?{...row,status:'paused'}:row;
      assert.equal(n,'friendly_create_social_draft');assert.equal(p.p_revision,2);assert.match(p.p_body,/格位出租/);assert.equal(p.p_cover,null);writes++;
      const campaignId='FAS_'+id.replace(/-/g,'')+'_2';return {outcome:'created',campaignId,postId:campaignId+'_1',postStatus:'draft'};
    }});
  return route.fulfill({status:result.status,json:result,headers});
 });
 await page.goto(origin+'/fixture');
 await page.getByLabel('顯示狀態').selectOption('active');
 await page.getByRole('button',{name:'隔離店家｜臺中市'}).click();
 await page.getByRole('button',{name:'預覽社群宣傳素材'}).click();
 await page.getByText('待審核素材（尚未儲存或排程）').waitFor();
 const body=page.getByLabel('社群宣傳文案預覽');
 assert.match(await body.inputValue(),/格位出租/);assert.doesNotMatch(await body.inputValue(),/PRIVATE PHONE/);
 assert.equal(await body.getAttribute('readonly'),'');
 await page.getByText('尚無公開授權封面，不可進入發布。').waitFor();
 assert.equal(await page.getByRole('button',{name:'儲存待審草稿（不排程）'}).count(),0);
 revoked=true;
 await page.getByRole('button',{name:'預覽社群宣傳素材'}).click();
 await page.getByText('店家尚未公開、合作資料不足或資料已變更，請重新確認').waitFor();
 assert.equal(await body.count(),0);
 assert.ok(actions.every(a=>['readFriendlyStoreAdmin','previewFriendlySocialDraft'].includes(a)));
 revoked=false;platform=true;
 await page.getByRole('button',{name:'預覽社群宣傳素材'}).click();
 const save=page.getByRole('button',{name:'儲存待審草稿（不排程）'});
 await save.waitFor();assert.equal(writes,0);
 await save.click();await page.getByText('已儲存待審草稿',{exact:true}).waitFor();
 assert.equal(writes,1);assert.equal(await save.isDisabled(),true);
 assert.match(await page.locator('main').innerText(),/尚未排程或發布/);
 assert.deepEqual(errors,[]);
});

test('390px packaged owner: choose accounts, review exact material, change input invalidates review, confirm once',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'2bl-social-schedule-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const out=join(dir,'static');await buildSharedStaticRelease({mainRoot:fileURLToPath(new URL('../reviewed-main/',import.meta.url)),destination:out});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const origin='https://2b-love.com',worker='https://2bl-v7.ndiangrace.workers.dev',cover=worker+'/friendly-alliance/photo/33333333-3333-4333-8333-333333333333';
 const campaignId='FAS_'+id.replace(/-/g,'')+'_2',postId=campaignId+'_1',body='核准的測試文案',fp='a'.repeat(64);
 const actions=[],errors=[],coverRequests=[];let writes=0,brokenImage=false;
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin===origin&&u.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name="viewport" content="width=device-width"><script type="module">import {openStoreAdminDialog} from '/alliance/admin/admin-host.mjs';openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:'owner@example.invalid',token:'a.b.c'})});</script>`});
  if(u.origin===origin&&u.pathname.startsWith('/alliance/admin/')&&!u.pathname.includes('..')){
   const bytes=await readFile(join(out,'public',u.pathname.slice(1))).catch(()=>null);
   return bytes?route.fulfill({body:bytes,contentType:({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css'})[extname(u.pathname)]||'application/octet-stream'}):route.abort();
  }
  if(u.origin+u.pathname===cover){
   assert.ok(!u.search||/^\?review=[a-f0-9]{32}$/.test(u.search));coverRequests.push(u.search);
   return brokenImage?route.fulfill({status:404,headers:{'cache-control':'no-store'},body:''}):route.fulfill({headers:{'cache-control':'no-store'},contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64')});
  }
  if(u.origin!==worker||u.pathname!=='/friendly-alliance/admin')return route.abort();
  const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'};
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const {action,payload}=req.postDataJSON();actions.push({action,payload});
  let json;
  if(action==='readFriendlyStoreAdmin')json=payload.storeId?{ok:true,store:{...row,revision:2,consent:true}}:{ok:true,rows:payload.storeStatus==='active'?[{id,name:row.name,city:row.city}]:[],nextCursor:null};
  else if(action==='previewFriendlySocialDraft')json={ok:true,storeId:id,revision:2,requiresReview:true,canSaveDraft:true,previewFingerprint:fp,draft:{body,coverReady:true,coverUrl:cover}};
  else if(action==='saveFriendlySocialDraft')json={ok:true,outcome:'created',requiresReview:true,campaignId,postId,postStatus:'draft'};
  else if(action==='readFriendlySocialScheduleOptions')json={ok:true,campaignId,postId,storeRevision:2,postRevision:1,accounts:{facebook:[{id:'123',label:'測試粉專'}],instagram:[],threads:[]}};
  else if(action==='previewFriendlySocialSchedule')json={ok:true,campaignId,postId,postRevision:1,storeRevision:2,previewFingerprint:fp,review:{body,coverUrl:cover,platforms:payload.platforms,destinations:payload.destinations,labels:{facebook:'測試粉專'},hashtags:payload.hashtags,scheduledAt:payload.scheduledAt}};
  else if(action==='scheduleFriendlySocialDraft'){writes++;assert.equal(payload.previewFingerprint,fp);assert.deepEqual(payload.hashtags,['#最後核對']);json={ok:true,campaignId,postId,revision:2,postStatus:'scheduled'};}
  else throw Error(action);
  return route.fulfill({headers,json});
 });
 await page.goto(origin+'/fixture');
 await page.getByLabel('顯示狀態').selectOption('active');
 await page.getByRole('button',{name:'隔離店家｜臺中市'}).click();
 await page.getByRole('button',{name:'預覽社群宣傳素材'}).click();
 await page.getByRole('button',{name:'儲存待審草稿（不排程）'}).click();
 await page.getByRole('button',{name:'開啟審核排程'}).click();
 const fb=page.getByLabel('Facebook 發布帳號');
 await fb.waitFor();assert.equal(await fb.inputValue(),'');
 assert.equal(await page.getByLabel('Instagram 發布帳號').isDisabled(),true);
 await fb.selectOption('123');
 await page.getByLabel('發布日期時間（台灣時間）').fill('2099-01-01T18:30');
 const tags=page.getByLabel('Hashtag（空格分隔）');
 await tags.fill('#第一次');
 const preview=page.getByRole('button',{name:'預覽正式排程'});
 await preview.click();
 const confirm=page.getByRole('button',{name:'確認審核並建立排程'});
 await confirm.waitFor();assert.equal(await confirm.isDisabled(),true);
 await page.getByText('請確認這張授權封面。',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('正式排程文案').inputValue(),body);
 assert.equal(actions.find(x=>x.action==='previewFriendlySocialSchedule').payload.scheduledAt,'2099-01-01T10:30:00.000Z');
 await tags.fill('#最後核對');assert.equal(await confirm.count(),0);assert.equal(writes,0);
 // Verify a failed image load blocks confirmation even with attestation.
 brokenImage=true;await preview.click();
 const check=page.getByLabel('我已核對文案、圖片、帳號及時間');
 await page.getByText('封面無法載入，不可建立排程。').waitFor();
 await check.check();assert.equal(await confirm.isDisabled(),true);
 brokenImage=false;await preview.click();
 await page.getByText('請確認這張授權封面。',{exact:true}).waitFor();
 await check.check();assert.equal(await confirm.isEnabled(),true);
 const reviews=coverRequests.filter(Boolean);assert.equal(reviews.length,3);assert.equal(new Set(reviews).size,3,'each review must fetch a fresh image');
 assert.ok(coverRequests.includes(''),'canonical draft image is retained');
 assert.equal(writes,0);await confirm.click();
 await page.getByText('已建立排程，尚未發布。請至原社群管理核對。',{exact:true}).waitFor();
 assert.equal(writes,1);assert.equal(await confirm.count(),0);assert.deepEqual(errors,[]);
});
