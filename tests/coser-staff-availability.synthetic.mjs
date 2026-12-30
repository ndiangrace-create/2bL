import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),onsiteHtml=fs.readFileSync('onsite.html','utf8'),mod=fs.readFileSync('coser-staff-ui.mjs','utf8'),exp=fs.readFileSync('coser-export.mjs','utf8');
const sid='SES_46f5567c897d42a181d6',receipt='11111111-2222-3333-4444-555555555555',d1='2027-03-13',d2='2027-03-14';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850}}),calls=[];
 let rows=['solo','duo','debut','talent','photographer'].map(kind=>({receipt,kind,registrationId:'REG-COSER-'+receipt.replaceAll('-','')+'-'+kind,status:'accepted',summary:'測試 '+kind,availability:kind==='duo'?[d1,d2]:[d2],assignedDate:kind==='duo'?null:d2,contestFeeTwd:kind==='solo'?200:kind==='duo'?400:0}));
 rows.push({receipt:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',kind:'duo',status:'accepted',summary:'舊件無日期'});
 await page.route('**/*',async r=>{
 const u=new URL(r.request().url());
 if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:html});
 if(u.pathname==='/onsite.html')return r.fulfill({contentType:'text/html',body:onsiteHtml});
 if(u.pathname==='/coser-staff-ui.mjs')return r.fulfill({contentType:'text/javascript',body:mod});
 if(u.pathname==='/coser-export.mjs')return r.fulfill({contentType:'text/javascript',body:exp});
 if(u.pathname!=='/s/api'&&!u.hostname.endsWith('.workers.dev'))return r.abort();
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
 if(r.request().method()==='OPTIONS')return r.fulfill({headers,body:''});
 const x=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams),action=x.action||u.searchParams.get('action');
 if(action==='getSessionRegistrations')return r.fulfill({headers,json:rows.filter(e=>e.registrationId).map(e=>({id:e.registrationId,sessionId:sid,reviewStatus:'已錄取'}))});
 if(action==='coserAdminRoster'||action==='coserOnsite')return r.fulfill({headers,json:{ok:true,entries:rows}});
 if(action==='coserAssignDate'){calls.push(x);const row=rows.find(e=>e.receipt===x.receipt&&e.kind===x.kind);assert.equal(row.assignedDate,x.expectedAssignedDate);row.assignedDate=x.assignedDate;return r.fulfill({headers,json:{ok:true,assignedDate:x.assignedDate}});}
 return r.fulfill({headers,json:{ok:true,entries:[]}});
 });
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(async sid=>{const role='organizer_admin';AdminState.authorization={role,capabilities:{canManageRegistrations:true},allowedSessionIds:[sid]};AdminState.role=role;AdminState.email='admin@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.tenantId='tuibile';await openCoserAdmin();},sid);
 const roster=page.locator('#coser-staff-dialog'),duo=roster.locator('article').filter({hasText:'測試 duo'}),legacy=roster.locator('article').filter({hasText:'舊件無日期'});
 await duo.getByText('本人可參與日期：'+d1+'、'+d2).waitFor();await duo.getByText('主辦已安排日期：尚未安排').waitFor();
 assert.equal(await duo.getByText('報名費：NT$ 400（收件金額，不代表已付款）').count(),1);
 await legacy.getByText('本人可參與日期：舊件未提供／待確認').waitFor();assert.equal(await legacy.getByRole('button',{name:'儲存安排日期'}).count(),0);
 await roster.getByLabel('依可參與日期篩選').selectOption(d1);assert.equal(await roster.locator('article').count(),1);assert.equal(await duo.count(),1);
 await roster.getByLabel('依主辦安排日期篩選').selectOption(d2);assert.equal(await roster.locator('article').count(),0);
 await roster.getByLabel('依主辦安排日期篩選').selectOption('unassigned');assert.equal(await duo.count(),1);
 await duo.getByLabel('主辦安排日期').selectOption(d2);assert.equal(calls.length,0);
 await duo.getByRole('button',{name:'儲存安排日期'}).click();
 await roster.getByText('已儲存主辦安排日期：'+d2).waitFor();assert.equal(calls.length,1);
 assert.deepEqual({receipt:calls[0].receipt,kind:calls[0].kind,assignedDate:calls[0].assignedDate,expectedAssignedDate:calls[0].expectedAssignedDate,sessionId:calls[0].sessionId},{receipt,kind:'duo',assignedDate:d2,expectedAssignedDate:null,sessionId:sid});
 assert.equal(calls[0].fee,undefined);
 await roster.getByLabel('依主辦安排日期篩選').selectOption(d2);await duo.getByText('主辦已安排日期：'+d2).waitFor();
 await duo.getByText('本人可參與日期：'+d1+'、'+d2).waitFor();
 await roster.getByRole('button',{name:'返回 2BL'}).click();
 await page.goto('https://2b-love.com/onsite.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(async sid=>{const role='onsite_staff';me={normalized_role:role,authorization:{role,allowedSessionIds:[sid],capabilities:{canManageOnsite:true}}};email='onsite@example.invalid';token='fixture.fixture.fixture';await openCoserOps('onsite',coserOnsiteSession);},sid);
 const door=page.locator('#coser-staff-dialog');
 await door.getByText('主辦已安排日期：'+d2).first().waitFor();assert.equal(await door.getByRole('button',{name:'儲存安排日期'}).count(),0);
 const phot=door.locator('article').filter({hasText:'測試 photographer'});await phot.getByText('攝影師的報到請使用原系統現場報到名單；此處僅顯示日期。').waitFor();assert.equal(await phot.getByRole('button',{name:'確認報到'}).count(),0);
 await door.getByLabel('依主辦安排日期篩選').selectOption('unassigned');await door.getByText('舊件無日期').waitFor();assert.equal(await door.getByText('測試 duo',{exact:true}).count(),0);
 assert.equal(calls.length,1);await page.close();console.log(width+'px separate preference/assignment, exact duo action, legacy read-only, onsite date filter passed');
}}finally{await browser.close();}
