import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright';

const html=fs.readFileSync('admin.html','utf8');
const browser=await chromium.launch({channel:'chrome',headless:true});
const sid='SES_FAKE', rows=[{id:'R_FAKE_PENDING',sessionId:sid,brand:'測試小老闆',reviewStatus:'待審核',availableActions:[]},{id:'R_FAKE_ACCEPTED',sessionId:sid,brand:'測試食品攤',reviewStatus:'已錄取',availableActions:[]}];
try{
 for(const width of [390,1280]){
 let calls=[], result='accepted', role='organizer_admin', coordinatorCanReview=true;
 const page=await browser.newPage({viewport:{width,height:850}});
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:html});
   if(u.pathname!=='/s/api')return r.abort();
   const input=r.request().method()==='POST' ? r.request().postDataJSON() : Object.fromEntries(u.searchParams);
   const action=input.action;
   if(action==='getSessionRegistrations')return r.fulfill({json:rows});
   if(action==='sessionCoordinatorSessions')return r.fulfill({json:{canReview:coordinatorCanReview,sessions:[{id:sid,name:'測試場次'}]}});
   if(action==='sessionCoordinatorRoster')return r.fulfill({json:{session:{id:sid,name:'測試場次'},rows}});
   if(action==='sessionCoordinatorRegistrationDetail')return r.fulfill({json:{supported:coordinatorCanReview}});
   if(action==='previewVendorRegistrationEmail'){
     calls.push(input);
     return r.fulfill({json:{to:'fake-vendor@example.invalid',subject:input.subject,body:input.body,previewKey:'fixture-'+calls.length,expiresAt:'2099-01-01T00:00:00Z'}});
   }
   if(action==='sendVendorRegistrationEmail'){
     calls.push(input);
     return r.fulfill({status:({accepted:200,rejected:502,unknown:503,pending:409})[result],json:{success:result==='accepted',status:result}});
   }
   return r.fulfill({json:{}});
 });
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 const view=async (role, filter='all', sessionId=sid)=>page.evaluate(async ({role,filter,sessionId,sid})=>{
   AdminState.authorization={role,capabilities:{canManageRegistrations:role!=='finance'&&role!=='onsite'},allowedSessionIds:role==='organizer_admin'?[sid]:[]};
   AdminState.email='admin-fixture@example.invalid';AdminState.token='FAKE';
   await openSessionList(sessionId,filter,'測試名單');
 },{role,filter,sessionId,sid});
 await view(role,'pending');
 const btn=page.getByRole('button',{name:'寄信／補件'});
 await btn.first().waitFor();
 assert.equal(await btn.count(),1);
 await view(role);
 assert.equal(await btn.count(),2);
 await page.getByRole('button',{name:'完整資料',exact:true}).first().click();
 const detail=page.locator('#panel [data-vendor-mail]');
 assert.equal(await detail.count(),1);
 await detail.click();
 const dialog=page.getByRole('dialog',{name:'寄信／補件'});
 await dialog.getByLabel('套用範本').selectOption('2');
 assert.match(await dialog.getByLabel('信件內容').inputValue(),/改為餐飲攤/);
 await dialog.getByLabel('信件主旨').fill('請調整類別');
 await dialog.getByLabel('信件內容').fill('測試 <b>內容</b>');
 assert.deepEqual(calls,[]);
 await dialog.getByRole('button',{name:'預覽信件'}).click();
 await dialog.getByText('fake-vendor@example.invalid').waitFor();
 assert.equal(await dialog.getByText('測試 <b>內容</b>',{exact:true}).count(),1);
 assert.equal(await dialog.locator('input:visible').count(),0);
 assert.equal(calls.length,1);
 await dialog.getByRole('button',{name:'返回編輯'}).click();
 await dialog.getByLabel('信件內容').fill('新的內容');
 await dialog.getByRole('button',{name:'預覽信件'}).click();
 await dialog.getByText('新的內容',{exact:true}).waitFor();
 await dialog.getByRole('button',{name:'確認寄出'}).click();
 await dialog.getByText(/信件已送交寄信服務/).waitFor();
 assert.equal(calls.length,3);
 assert.equal(calls[2].previewKey,'fixture-2');
 assert.equal(calls[2].regId,'R_FAKE_PENDING');
 assert.equal(calls[2].sessionId,sid);
 for(const k of ['body','subject','to'])assert.equal(k in calls[2],false);
 await dialog.getByRole('button',{name:'關閉',exact:true}).click();
 await view(role);
 await btn.first().click();
 await dialog.getByRole('button',{name:'預覽信件'}).click();
 await dialog.getByText('fake-vendor@example.invalid').waitFor();
 await dialog.getByRole('button',{name:'取消',exact:true}).click();
 assert.equal(calls.filter(x=>x.action==='sendVendorRegistrationEmail').length,1);
 await btn.first().click();
 result='unknown';
 await dialog.getByRole('button',{name:'預覽信件'}).click();
 await dialog.getByText('fake-vendor@example.invalid').waitFor();
 await dialog.getByRole('button',{name:'確認寄出'}).click();
 await dialog.getByText(/目前無法確認寄送結果/).waitFor();
 assert.equal(await dialog.getByRole('button',{name:'確認寄出'}).count(),0);
 await dialog.getByRole('button',{name:'關閉',exact:true}).click();
 for(const denied of ['finance','onsite','organizer_viewer']){await view(denied);assert.equal(await btn.count(),0);}
 await page.evaluate(()=>{document.getElementById('panel').classList.remove('show');document.getElementById('loginPage').classList.add('hidden');document.getElementById('adminPage').classList.remove('hidden');return renderSessionCoordinator('SES_FAKE');});
 const coordinatorControl=page.locator('#scRoster [data-vendor-mail]');
 await coordinatorControl.first().waitFor();
 assert.equal(await coordinatorControl.count(),2);
 await coordinatorControl.first().click();
 result='rejected';
 await dialog.getByRole('button',{name:'預覽信件'}).click();
 await dialog.getByText('fake-vendor@example.invalid').waitFor();
 await dialog.getByRole('button',{name:'確認寄出'}).click();
 await dialog.getByText('寄信服務未接受這封信。',{exact:true}).waitFor();
 await dialog.getByRole('button',{name:'關閉',exact:true}).click();
 coordinatorCanReview=false;
 await page.evaluate(()=>renderSessionCoordinator('SES_FAKE'));
 assert.equal(await coordinatorControl.count(),0);
 await page.close(); console.log(width+'px synthetic admin flow passed');
 }
}finally{await browser.close();}
