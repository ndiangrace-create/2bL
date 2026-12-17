import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {buildSharedStaticRelease} from './build-shared-static-release.mjs';

test('390px packaged real 2BL homepage navigates to all-map and monthly market and back',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'2bl-home-nav-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const out=join(dir,'static');
 await buildSharedStaticRelease({mainRoot:process.env.SHARED_RELEASE_MAIN||fileURLToPath(new URL('../reviewed-main/',import.meta.url)),destination:out,reviewedCommit:process.env.SHARED_RELEASE_COMMIT});
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const requests=[];
 const origin='https://fixture.invalid';
 const type={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png'};
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin){
   const path=url.pathname==='/'?'index.html':url.pathname.slice(1);
   if(!/^(?:index\.html|alliance\/[a-zA-Z0-9_./-]+)$/.test(path)||path.split('/').includes('..'))return route.abort();
   const data=await readFile(join(out,'public',path)).catch(()=>null);
   return data?route.fulfill({body:data,contentType:type[extname(path)]||'application/octet-stream'}):route.abort();
  }
  if(url.hostname==='tile.openstreetmap.org')return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
  if(url.hostname!=='2bl-v7.ndiangrace.workers.dev')return route.abort();
  const action=url.searchParams.get('action');
  requests.push({path:url.pathname,action,kind:url.searchParams.get('kind')});
  const json=['/market-intel/public','/market-intel/own-public'].includes(url.pathname)?{ok:true,rows:[],next:null}:
   url.pathname==='/friendly-shops/apply-config'?{ready:true}:
   action==='getFriendlyMap'?{ok:true,stores:[],next_cursor:null}:
   action==='frontBootstrap'?{events:[],sessions:[],tenant:{name:'隔離測試兔彼樂'}}:
   action==='getBundlesPublic'?[]:{};
  return route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
 });
 await page.goto(origin+'/?tenant=tuibile');
 const nav=page.locator('#friendlyAllianceNavigation');
 await nav.waitFor({state:'visible'});
 assert.equal(await page.locator('#friendlyStoreRecruitment a').getAttribute('href'),'/alliance/apply.html');
 assert.equal(await page.locator('#recentSection').count(),1);
 assert.equal(await nav.evaluate(e=>e.getBoundingClientRect().right<=innerWidth),true);
 await nav.getByRole('link',{name:'開啟全台地圖'}).click();
 await page.getByText('目前尚無公開店家。',{exact:true}).waitFor();
 assert.equal(await page.locator('#mapView').inputValue(),'all');
 assert.equal(await page.locator('#eventFilters').isVisible(),true);
 assert.equal(await page.locator('#shopFilters').isVisible(),true);
 assert.equal(await page.evaluate(()=>!!window.L),true);
 await page.getByRole('link',{name:/回兔彼樂活動報名首頁/}).click();
 await nav.waitFor({state:'visible'});
 const from=requests.length;
 await nav.getByRole('link',{name:'查詢本月市集'}).click();
 await page.getByText('此日期區間目前沒有公開市集。',{exact:true}).waitFor();
 assert.equal(await page.locator('#mapView').inputValue(),'events');
 assert.equal(await page.locator('#eventRange').inputValue(),'month');
 assert.equal(await page.locator('#shopResults').isVisible(),false);
 assert.ok(requests.slice(from).some(r=>r.path==='/market-intel/public'&&r.kind==='month'));
 assert.ok(!requests.slice(from).some(r=>r.action==='getFriendlyMap'));
 await page.goto(origin+'/?tenant=other');
 assert.equal(await nav.isVisible(),false);
});
