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
