import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {patchSocialReconciliation} from './patch-social-reconciliation.mjs';

test('390px existing social calendar: read-only reconciliation, errors, timeout and logout',async t=>{
 const html=patchSocialReconciliation(await readFile(new URL('../reviewed-main/social.html',import.meta.url),'utf8'));
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const origin='https://2b-love.com',api='https://2bl-v7.ndiangrace.workers.dev';
 const session={email:'owner@example.invalid',token:'synthetic-test',tenantId:'tuibile'};
 const requests=[],unexpected=[],errors=[];
 let mode='success',pending=null;
 page.on('pageerror',err=>errors.push(String(err)));
 await page.addInitScript(s=>localStorage.setItem('tb_v3',JSON.stringify(s)),session);
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===origin&&url.pathname==='/social.html')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
  if(url.origin!==api){return route.abort();}
  const headers={'Access-Control-Allow-Origin':origin};
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
  if(url.pathname==='/friendly-alliance/social-reconcile'){
   assert.equal(req.method(),'POST');
   const body=req.postDataJSON();requests.push(body);
   const respond=()=>route.fulfill({status:mode==='denied'?403:200,headers,json:mode==='denied'?{ok:false,error:'SECRET_INTERNAL_ERROR'}:{ok:true,postId:body.postId,requiresManualCheck:true,rows:[
    {platform:'facebook',requested:true,status:'unknown',attemptCount:1,remoteId:'FB123'},
    {platform:'instagram',requested:true,status:'published',attemptCount:2,remoteId:'IG456'},
    {platform:'threads',requested:true,status:'not_recorded',attemptCount:0}
   ]}});
   if(mode==='hold'){pending=()=>respond().catch(()=>{});return;}
   return respond();
  }
  if(req.method()!=='GET'){unexpected.push(req.method());return route.abort();}
  const action=url.searchParams.get('action');
  const data=action==='socialBootstrap'?{role:'platform_super_admin',sessions:[],partners:[]}:
   action==='socialMetaStatus'?{}:action==='socialListCampaigns'?[]:action==='socialCalendar'?[
    {id:'P1',campaignId:'C1',scheduledAt:'2027-01-01T01:00:00Z',angle:'隔離待核對',status:'failed',platforms:['facebook','instagram','threads']},
    {id:'P2',campaignId:'C1',scheduledAt:'2027-01-01T02:00:00Z',angle:'尚未發布',status:'scheduled',platforms:['facebook']}
   ]:null;
  if(data===null){unexpected.push(action);return route.abort();}
  return route.fulfill({json:{data},headers});
 });
 await page.goto(origin+'/social.html');
 await page.locator('#sourceSession').getByText('請選擇活動').waitFor({state:'attached'});
 await page.locator('#tab-calendar').click();
 const button=page.getByRole('button',{name:'核對發布紀錄',exact:true});
 await button.waitFor();assert.equal(await button.count(),1);
 const dialog=page.getByRole('dialog',{name:'社群發布紀錄核對'});
 await button.click();
 await dialog.getByText('遠端識別碼：IG456',{exact:true}).waitFor();
 assert.deepEqual(requests[0],{tenant:'tuibile',email:session.email,token:session.token,postId:'P1'});
 for(const label of ['遠端結果未知','本系統記錄已發布','沒有本系統發布紀錄'])assert.equal(await dialog.getByText(label,{exact:true}).count(),1);
 assert.equal(await dialog.evaluate(el=>el.getBoundingClientRect().width<=innerWidth&&el.scrollWidth<=el.clientWidth+1),true);
 await dialog.getByRole('button',{name:'關閉',exact:true}).click();
 await dialog.waitFor({state:'detached'});
 mode='denied';await button.click();
 await dialog.getByText('無法核對發布紀錄，請重新查詢；不要依此重試。',{exact:true}).waitFor();
 assert.doesNotMatch(await dialog.innerText(),/SECRET_INTERNAL_ERROR|IG456/);
 await dialog.getByRole('button',{name:'關閉',exact:true}).click();
 await dialog.waitFor({state:'detached'});
 mode='hold';await page.clock.install();await button.click();
 await page.waitForFunction(()=>document.querySelector('dialog [role=status]')?.textContent==='查詢中…');
 await page.clock.fastForward(15001);
 await dialog.getByText('核對逾時，請關閉後重新查詢；不要依此重試。',{exact:true}).waitFor();
 await dialog.getByRole('button',{name:'關閉',exact:true}).click();
 await dialog.waitFor({state:'detached'});if(pending)await pending();
 mode='success';await button.click();
 await dialog.getByText('遠端識別碼：IG456',{exact:true}).waitFor();
 await page.evaluate(()=>{localStorage.removeItem('tb_v3');window.dispatchEvent(new StorageEvent('storage',{key:'tb_v3'}));});
 await dialog.waitFor({state:'detached'});
 await button.click();assert.equal(await dialog.count(),0);
 assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
});
