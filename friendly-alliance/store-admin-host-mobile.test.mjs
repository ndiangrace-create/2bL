import {readFile} from 'node:fs/promises';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {buildAdminHost} from './build-admin-host.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MAP_PLAYWRIGHT_MODULE||'playwright');
const binary=process.env.MAP_BROWSER_MODULE?(await import(process.env.MAP_BROWSER_MODULE)).default:null;
const reviewed=process.env.ALLIANCE_REVIEWED_ADMIN;
const staticType={'.mjs':'text/javascript','.css':'text/css','.html':'text/html'};
const email='owner@example.invalid',token='local.synthetic.session';
test('real 2BL Settings entry opens scoped management in-place with normal sign-in',{skip:!reviewed},async t=>{
 const raw=await readFile(reviewed,'utf8');
 a.throws(()=>buildAdminHost(raw+'x'),/differs/);
 const app=buildAdminHost(raw);
 const browser=await chromium.launch(binary?{executablePath:await binary.executablePath(),
   args:binary.args.filter(x=>x!=='--disable-web-security'&&x!=='--allow-running-insecure-content'),headless:true}:{headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.addInitScript(({email,token})=>{
  if(location.origin==='https://2b-love.com'){
    const valid=JSON.stringify({email,token,role:'organizer_owner',tenantId:'tuibile'});
    localStorage.setItem('tb_v3',valid);
  }
 },{email,token});
 const calls=[];
 let restricted=false,pageRole='platform_super_admin';
 await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin==='https://2b-love.com'){
     if(u.pathname==='/admin.html')return route.fulfill({body:app,contentType:'text/html'});
     if(u.pathname==='/s/api/admin/me')return route.fulfill({json:{email,tenant_id:pageRole==='platform_super_admin'?'platform':'tuibile',display_name:'測試帳號',
       role:pageRole,normalized_role:pageRole,authorization:{role:pageRole,scopeType:pageRole==='platform_super_admin'?'platform':pageRole==='organizer_owner'?'all':'event',
        allowedSessionIds:pageRole==='organizer_admin'?['TEST']:null,capabilities:{canManageTenantSettings:pageRole!=='organizer_admin',canPlatform:pageRole==='platform_super_admin'}}}});
     if(u.pathname==='/s/api')return route.fulfill({json:{data:[]}});
     if(u.pathname.startsWith('/alliance/admin/')){
       const f=u.pathname.slice('/alliance/admin/'.length);
       if(!/^[\w.-]+\.(mjs|html|css)$/.test(f))return route.abort();
       a.equal(u.search,'');a.equal(req.postData(),null);
       const source=await readFile(new URL('admin/'+f,import.meta.url)).catch(()=>null);
       return source?route.fulfill({body:source,contentType:staticType[f.slice(f.lastIndexOf('.'))]}):route.abort();
     }
   }
   if(u.origin==='https://2bl-v7.ndiangrace.workers.dev'&&u.pathname==='/friendly-alliance/admin'){
     const headers={'access-control-allow-origin':'https://2b-love.com','access-control-allow-methods':'POST, OPTIONS',
       'access-control-allow-headers':'Content-Type'};
     if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
     a.equal(req.method(),'POST');a.equal(u.search,'?tenant=tuibile');
     const body=JSON.parse(req.postData());calls.push(body);
     a.equal(body.email,email);a.equal(body.token,token);a.equal(body.action,'readFriendlyStoreAdmin');
     return restricted?route.fulfill({status:403,headers,json:{ok:false,error:'無管理權限'}}):
       route.fulfill({headers,json:{ok:true,rows:[{id:'11111111-1111-4111-8111-111111111111',name:'合成後台名單',city:'臺中市',status:'pending'}],nextCursor:null}});
   }
   return route.abort();
 });
 await page.goto('https://2b-love.com/admin.html?tenant=tuibile');
 await page.locator('#tab-settings').click({timeout:8000});
 const tile=page.getByRole('button',{name:/友善店家聯盟/});
 await tile.click();
 const dialog=page.getByRole('dialog',{name:'友善店家管理'});
 await dialog.getByText('合成後台名單',{exact:false}).waitFor({timeout:8000});
 a.equal(page.url(),'https://2b-love.com/admin.html?tenant=tuibile');
 a.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await dialog.getByRole('button',{name:'返回系統設定'}).click();
 a.equal(await page.locator('dialog[aria-label="友善店家管理"]').count(),0);
 restricted=true;
 await tile.click();
 await dialog.getByText('目前無法使用店家管理。請返回設定確認管理權限。').waitFor({timeout:8000});
 a.equal(await dialog.getByText('合成後台名單',{exact:false}).count(),0);
 await dialog.getByRole('button',{name:'返回系統設定'}).click();
 const prior=calls.length;
 pageRole='organizer_admin';
 await page.reload();
 await page.locator('#tab-settings').click({timeout:8000});
 a.equal(await tile.count(),0);a.equal(calls.length,prior);
});
