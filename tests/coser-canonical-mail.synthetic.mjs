import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),mod=fs.readFileSync('coser-staff-ui.mjs','utf8'),sid='SES_46f5567c897d42a181d6';
const receipt='11111111-2222-3333-4444-555555555555', rows=['solo','duo','debut','talent','photographer'].map(kind=>({receipt,kind,status:'pending',summary:'測試 '+kind}));
const orphan='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
rows.push({receipt:orphan,kind:'duo',status:'rejected',summary:'舊件無連結'});
for(const x of rows)if(x.receipt!==orphan)x.registrationId='REG-COSER-'+x.receipt.replaceAll('-','')+'-'+x.kind;
const native=rows.filter(x=>x.registrationId).map(x=>({id:x.registrationId,sessionId:sid,brandName:x.summary,reviewStatus:'待審核',availableActions:[]}));
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850}});let calls=[];
 await page.route('**/*',async r=>{
 const u=new URL(r.request().url());
 if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:html});
 if(u.pathname==='/coser-export.mjs')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync('coser-export.mjs','utf8')});
 if(u.pathname==='/coser-staff-ui.mjs')return r.fulfill({contentType:'text/javascript',body:mod});
 if(u.pathname!=='/s/api')return r.abort();
 const p=r.request().method()==='POST'?r.request().postDataJSON():{},action=p.action||u.searchParams.get('action');
 if(action==='getSessionRegistrations')return r.fulfill({json:native});
 if(action==='coserAdminRoster')return r.fulfill({json:{ok:true,entries:rows}});
 if(action==='previewVendorRegistrationEmail'){calls.push(p);return r.fulfill({json:{to:'fake-contact@example.invalid',subject:p.subject,body:p.body,previewKey:'test-key',expiresAt:'2099-01-01T00:00:00Z'}});}
 if(action==='sendVendorRegistrationEmail'){calls.push(p);return r.fulfill({json:{success:true,status:'accepted'}});}
 return r.fulfill({json:{ok:true,entries:[]}});
 });
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(async sid=>{
 const role='organizer_admin';AdminState.authorization={role,capabilities:{canManageRegistrations:true},allowedSessionIds:[sid]};AdminState.role=role;AdminState.email='admin@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.tenantId='tuibile';
 await openCoserAdmin();
 },sid);
 const roster=page.locator('#coser-staff-dialog');
 const buttons=roster.getByRole('button',{name:'寄信／補件',exact:true});
 await buttons.first().waitFor();
 assert.equal(await buttons.count(),5);
 const orphanCard=roster.locator('article').filter({hasText:'舊件無連結'});
 assert.equal(await orphanCard.getByRole('button',{name:'寄信／補件'}).count(),0);assert.equal(await orphanCard.getByRole('button',{name:'儲存此項審核'}).count(),0);
 await orphanCard.getByText('尚未連結原系統報名，僅供查看。').waitFor();
 await roster.locator('article').filter({hasText:'測試 duo'}).getByRole('button',{name:'寄信／補件'}).click();
 const d=page.locator('#vendorMailDialog');
 await d.getByRole('heading',{name:/寄給報名聯絡人（雙人組代表）/}).waitFor();
 await d.getByRole('button',{name:'預覽信件'}).click();
 await d.getByText('fake-contact@example.invalid').waitFor();
 assert.equal(calls.length,1);
 assert.equal(calls[0].regId,'REG-COSER-'+receipt.replaceAll('-','')+'-duo');assert.equal(calls[0].sessionId,sid);assert.equal(calls[0].receipt,undefined);
 await d.getByRole('button',{name:'確認寄出'}).click();
 await d.getByText(/信件已送交寄信服務/).waitFor();
 assert.equal(calls.length,2);assert.equal(calls[1].regId,calls[0].regId);assert.equal(calls[1].sessionId,sid);assert.equal(calls[1].receipt,undefined);assert.equal(calls[1].previewKey,'test-key');assert.equal(calls[1].body,undefined);
 await d.getByRole('button',{name:'關閉'}).click();
 await roster.getByRole('button',{name:'返回 2BL'}).click();
 const queue=await page.evaluate(({native,rows})=>{const detail=rows.map(r=>({...r,id:'coser:'+r.receipt+':'+r.kind,coserKind:r.kind,todoSource:'coser'}));const merged=mergeCanonicalCoserTodos(native,detail);return {html:merged.rows.map(renderCoserTodoRow),nativeIds:merged.rows.filter(r=>r.nativeRegistrationId).map(r=>r.nativeRegistrationId),total:merged.rows.length};},{native,rows});assert.equal(queue.nativeIds.length,5);assert.equal(queue.total,6);assert.ok(queue.html[1].includes('寄信／補件'));assert.ok(!queue.html[5].includes('寄信／補件'));
 await page.evaluate(async()=>{AdminState.authorization.capabilities.canManageRegistrations=false;await openCoserAdmin();});
 assert.equal(await roster.isVisible(),false);
 await page.close();console.log(width+'px Coser exact-kind mail test passed');
}}finally{await browser.close();}
