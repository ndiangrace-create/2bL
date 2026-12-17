// Browser acceptance over the real combined Worker and loopback PostgREST.
// NO actual 2BL, external organizer or Facebook requests can leave the browser.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {chromium} from 'playwright';
import {buildSharedStaticRelease} from './build-shared-static-release.mjs';
import {reviewedIntegratedMain} from './market-intel/patch-admin.mjs';

export async function openPostgrestMapBrowser({mainRoot,worker,env}){
 const dir=await mkdtemp(join(tmpdir(),'2bl-real-map-browser-'));
 let browser;
 try{
  const out=join(dir,'static');
  await buildSharedStaticRelease({mainRoot,destination:out,reviewedCommit:reviewedIntegratedMain});
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  const origin='https://2b-love.com',api='https://2bl-v7.ndiangrace.workers.dev';
  const type={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png'};
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===origin){
    const path=url.pathname==='/alliance/'?'alliance/index.html':url.pathname.slice(1);
    if(!/^alliance\/[a-zA-Z0-9_./-]+$/.test(path)||path.split('/').includes('..'))return route.abort();
    const bytes=await readFile(join(out,'public',path)).catch(()=>null);
    return bytes?route.fulfill({body:bytes,contentType:type[extname(path)]||'application/octet-stream'}):route.abort();
   }
   if(url.hostname==='tile.openstreetmap.org')return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
   if(url.origin!==api)return route.abort();
   if(!['/','/market-intel/public','/market-intel/own-public','/friendly-shops/apply-config'].includes(url.pathname)||!['GET','OPTIONS'].includes(req.method()))return route.abort();
   if(url.pathname==='/'&&url.searchParams.get('action')!=='getFriendlyMap')return route.abort();
   // In-process Worker: its fetch is pinned by the enclosing test to loopback
   // PostgREST. CORS/status/body are from the actual candidate, not fixtures.
   const response=await worker.fetch(new Request(url,{method:req.method(),headers:req.headers()}),env,{waitUntil:()=>{}});
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  const noPrivate=async()=>assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE STORE NOTE|PRIVATE OWNER|PRIVATE TERMS|PRIVATE SOURCE EVIDENCE|PRIVATE OWN NOTE|private-store@example/);
  return {
   async store({slug,name,applicationUrl}){
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    await page.locator('.leaflet-marker-icon').first().waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await noPrivate();
   },
   async combined({from,to,marketName,marketUrl,ownId}){
    await page.goto(origin+'/alliance/?view=all');
    await page.getByRole('heading',{name:'Test Store',exact:true}).waitFor();
    await page.locator('#eventRange').selectOption('custom');
    await page.locator('#eventFrom').fill(from);
    await page.locator('#eventTo').fill(to);
    await page.locator('#eventGo').click();
    const event=page.locator('#eventCards article').filter({has:page.getByRole('heading',{name:marketName,exact:true})});
    await event.waitFor();
    assert.equal(await event.getByRole('link',{name:'原主辦報名網址'}).getAttribute('href'),marketUrl);
    const own=page.locator('#event-own-'+ownId);
    await own.waitFor();
    assert.equal(await own.getByRole('link',{name:'兔彼樂活動詳情'}).getAttribute('href'),origin+'/?page=session&ses='+ownId);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await noPrivate();
    assert.deepEqual(errors,[]);
   },
   async close(){try{await browser.close();}finally{await rm(dir,{recursive:true,force:true});}}
  };
 }catch(error){try{await browser?.close();}finally{await rm(dir,{recursive:true,force:true});}throw error;}
}
