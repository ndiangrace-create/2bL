import {readFile} from 'node:fs/promises';
import {fixture as xlsxFixture} from './test-fixtures/roster-xlsx.mjs';
import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {readFriendlyMap} from './public-map-api.mjs';
import {addFriendlyStoreRows} from './store-admin-intake-api.mjs';
import {reviewFriendlyStore} from './store-review-api.mjs';
import {readFriendlyStoreAdmin} from './store-admin-read-api.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.MAP_PLAYWRIGHT_MODULE||'playwright');
const binary=process.env.MAP_BROWSER_MODULE?(await import(process.env.MAP_BROWSER_MODULE)).default:null;
const types={html:'text/html',mjs:'text/javascript',js:'text/javascript',css:'text/css'};
const owner={tenantId:'tuibile',role:'organizer_owner',scopeType:'all',allowedSessionIds:null,staffId:randomUUID()};
test('390px real browser: CSV and XLSX preview, manual intake, review and map visibility',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role;');
 for(const f of ['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read'])
   await db.exec(await readFile(new URL(f+'.candidate.sql',import.meta.url),'utf8'));
 const browser=await chromium.launch(binary?{executablePath:await binary.executablePath(),args:binary.args,headless:true}:{headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 page.setDefaultTimeout(5000);
 const calls=[], errors=[], escaped=[];
 page.on('pageerror',e=>errors.push(String(e)));
 const names={friendly_add_store_rows:4,friendly_store_admin_read:6,friendly_review_store:6,friendly_map_page:7};
 const rpc=async(_,fn,data)=>{
   a.ok(Object.hasOwn(names,fn));
   const args=Array.from({length:names[fn]},(_,i)=>'$'+(i+1)).join(',');
   return (await db.query('select public.'+fn+'('+args+') data',Object.values(data))).rows[0].data;
 };
 await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname==='tile.openstreetmap.org')return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
   if(u.hostname==='2bl-v7.ndiangrace.workers.dev'){
     const headers={'access-control-allow-origin':'*'};
     if(u.pathname==='/friendly-shops/apply-config')return route.fulfill({json:{ready:false},headers});
     const p=Object.fromEntries(u.searchParams);
     a.equal(p.action,'getFriendlyMap');
     const data=await readFriendlyMap({env:{},p:{...p,_tenantId:p.tenant},dbRpc:rpc});
     return route.fulfill({json:data,status:data.status||200,headers});
   }
   if(u.hostname!=='fixture.invalid'){escaped.push(u.hostname);return route.abort();}
   if(u.pathname==='/owner-api'){
     const {action,payload}=route.request().postDataJSON();calls.push(action);
     const handler={addFriendlyStoreRows,reviewFriendlyStore,readFriendlyStoreAdmin}[action];
     const result=await handler({env:{},body:{...payload,_tenantId:'tuibile',email:'fixture@example.invalid',token:'synthetic-token'},
      loadFreshAdminAuthorization:async()=>owner,dbRpc:rpc});
     return route.fulfill({json:result,status:result.status,headers:{'cache-control':'no-store'}});
   }
   if(!/^\/(admin|site)\/(vendor\/)?[a-z0-9.-]+$/i.test(u.pathname))return route.abort();
   let content=await readFile(new URL('.'+u.pathname,import.meta.url),'utf8').catch(()=>null);
   if(content==null)return route.abort();
   if(u.pathname==='/admin/index.html'){
     content=content.replace('</body>',`<script type="module">
      import {mountStoreAdmin} from './store-admin.mjs';
      mountStoreAdmin(document.querySelector('main'),{call:(action,payload)=>fetch('/owner-api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload})}).then(r=>r.json())});
     </script></body>`);
   }
   return route.fulfill({body:content,contentType:types[u.pathname.split('.').at(-1)]});
 });
 await page.goto('https://fixture.invalid/admin/index.html');
 await page.getByText('目前沒有店家',{exact:true}).waitFor();
 await page.locator('#store-file').setInputFiles({name:'名單.csv',mimeType:'text/csv',buffer:Buffer.from('店名,縣市,地址,電話\n合成友善店家,台中市,測試路,0912345678\n缺地址,澎湖縣,,\n')});
 await page.getByText('可匯入 1 筆，需修正 1 筆。尚未儲存。').waitFor();
 a.ok(!calls.includes('addFriendlyStoreRows'));
 await page.getByRole('button',{name:'確認匯入'}).click();
 await page.getByRole('button',{name:'合成友善店家｜臺中市'}).click();
 await page.getByText('0912345678',{exact:true}).waitFor();
 await page.getByLabel('同意來源或審核備註').fill('合成同意證明');
 await page.getByRole('button',{name:'記錄公開同意'}).click();
 await page.getByText('待審核｜已記錄公開同意').waitFor();
 await page.getByLabel('定位緯度').fill('24.15');
 await page.getByLabel('定位經度').fill('120.68');
 await page.getByRole('button',{name:'核准上地圖'}).click();
 await page.getByText('合作中｜已記錄公開同意').waitFor();
 a.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await page.goto('https://fixture.invalid/site/index.html');
 await page.getByRole('heading',{name:'合成友善店家'}).waitFor();
 a.equal(await page.getByText('0912345678').count(),0);
 await page.goto('https://fixture.invalid/admin/index.html');
 await page.getByLabel('顯示狀態').selectOption('active');
 await page.getByRole('button',{name:'合成友善店家｜臺中市'}).click();
 await page.getByRole('button',{name:'暫停下架'}).click();
 await page.getByText('暫停｜已記錄公開同意').waitFor();
 await page.goto('https://fixture.invalid/site/index.html');
 await page.getByText('目前尚無公開店家。').waitFor();
 await page.goto('https://fixture.invalid/admin/index.html');
 await page.getByLabel('店名',{exact:true}).fill('手動樣本商店');
 await page.getByLabel('縣市',{exact:true}).selectOption('澎湖縣');
 await page.getByLabel('地址',{exact:true}).fill('合成路100號');
 await page.getByLabel('店家自有寄賣申請網址（選填）').fill('https://example.invalid/form');
 await page.getByRole('button',{name:'新增為待審店家'}).click();
 await page.getByRole('button',{name:'手動樣本商店｜澎湖縣'}).click();
 await page.getByText('寄賣表單尚未核對').waitFor();
 a.equal(await page.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),'https://example.invalid/form');
 await page.getByRole('button',{name:'記錄表單已核對'}).click();
 await page.getByText('請先開啟店家自有表單，核對內容與可使用狀態。').waitFor();
 await page.getByLabel('我已核對這個網址，可供品牌使用').check();
 await page.getByRole('button',{name:'記錄表單已核對'}).click();
 await page.getByText('寄賣表單已核對',{exact:true}).waitFor();
 await page.getByLabel('同意來源或審核備註').fill('合成同意證明');
 await page.getByRole('button',{name:'記錄公開同意'}).click();
 await page.getByText('待審核｜已記錄公開同意').waitFor();
 await page.getByLabel('定位緯度').fill('23.56');
 await page.getByLabel('定位經度').fill('119.59');
 await page.getByRole('button',{name:'核准上地圖'}).click();
 await page.getByText('合作中｜已記錄公開同意').waitFor();
 await page.goto('https://fixture.invalid/site/index.html');
 a.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),'https://example.invalid/form');
 await page.goto('https://fixture.invalid/admin/index.html');
 const beforeExcel=calls.filter(x=>x==='addFriendlyStoreRows').length;
 await page.locator('#store-file').setInputFiles({name:'名單.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:xlsxFixture});
 await page.getByText('可匯入 1 筆，需修正 1 筆。尚未儲存。').waitFor();
 await page.getByText(/Excel 問題店.*電話請設為文字/).waitFor();
 a.equal(calls.filter(x=>x==='addFriendlyStoreRows').length,beforeExcel);
 await page.getByRole('button',{name:'確認匯入'}).click();
 await page.getByRole('button',{name:'Excel 紙品店｜臺中市'}).click();
 await page.getByText('0910123456',{exact:true}).waitFor();
 await page.locator('#store-file').setInputFiles({name:'錯誤.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('not a workbook')});
 await page.getByText('無法讀取這份 Excel，請另存為 .xlsx 後再試。').waitFor();
 a.equal(await page.getByRole('button',{name:'確認匯入'}).isDisabled(),true);
 a.deepEqual(escaped,[]);
 a.deepEqual(errors,[]);
});
