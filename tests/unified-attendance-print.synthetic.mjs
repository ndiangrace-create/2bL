import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
const admin=fs.readFileSync('admin.html','utf8'),onsite=fs.readFileSync('onsite.html','utf8'),mod=fs.readFileSync('attendance-roster.mjs','utf8');
const sid='SES_46f5567c897d42a181d6',tid='tuibile',day='2027-03-13',d2='2027-03-14',duo='REG-COSER-11111111222233334444555555555555-duo';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850}}),calls=[];let complete=true,rows=[];
 const make=(registrationId,role,label,checkedIn,agreementState,activityDate=day)=>({tenant:tid,sessionId:sid,activityDate,registrationId,registrationNumber:registrationId,role,signer:{label},checkedIn,agreementState});
 rows=[make(duo,'duo-1','合成選手一',true,'signed'),{...make(duo,'duo-2','合成選手二',false,'paper'),paperRequiredReason:'guardian'},make('REG-COSER-22221111222233334444555555555555-photographer','photographer','合成攝影師',false,'unsigned')];
 await page.addInitScript(()=>{window.open=()=>{const f=document.createElement('iframe');f.id='print-frame';document.getElementById(f.id)?.remove();document.body.append(f);const w=f.contentWindow;w.print=()=>{window.__printCount=(window.__printCount||0)+1};w.focus=()=>{};w.close=()=>f.remove();return w;}});
 await page.route('**/*',async r=>{
 const u=new URL(r.request().url());
 if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:admin});
 if(u.pathname==='/onsite.html')return r.fulfill({contentType:'text/html',body:onsite});
 if(u.pathname==='/attendance-roster.mjs')return r.fulfill({contentType:'text/javascript',body:mod});
 if(u.pathname!=='/s/api'&&!u.hostname.endsWith('.workers.dev'))return r.abort();
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
 if(r.request().method()==='OPTIONS')return r.fulfill({headers,body:''});
 const x=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams),action=x.action||u.searchParams.get('action');
 if(action==='agreementSigningAdminAvailability'){calls.push(x);return r.fulfill({headers,json:{ok:true,agreementSigningRosterAvailable:true,activityDates:[day,d2]}});}
 if(action==='agreementSigningOnsiteRoster'){calls.push(x);return r.fulfill({headers,json:{ok:true,complete,dateUnconfirmedCount:complete?0:1,rows:x.activityDate===day?rows:rows.filter(e=>e.role==='photographer').map(e=>({...e,activityDate:d2,checkedIn:true})),nextCursor:null}});}
 return r.fulfill({headers,json:{ok:true,entries:[]}});
 });
 const session={id:sid,name:'合成活動',dates:[{date:day},{date:d2}]};
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(({session,sid})=>{AdminState.tenantId='tuibile';AdminState.email='admin@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.role='organizer_owner';AdminState.authorization={role:'organizer_owner',allowedSessionIds:[sid],capabilities:{canManageRegistrations:true}};AdminState.sessions=[session];const n=document.createElement('div');n.id='attendance-fixture';n.innerHTML=adminAttendanceButtonHtml(sid);document.body.append(n);},{session,sid});
 await page.locator('#attendance-fixture').getByRole('button',{name:'列印簽到表'}).click();
 await page.getByRole('dialog',{name:'選擇簽到日期'}).getByRole('button',{name:'列印 '+day}).click();
 await page.waitForFunction(()=>window.__printCount===1);
 const f=page.frameLocator('#print-frame');
 await f.getByRole('heading',{name:'活動報到簽到表'}).waitFor();
 assert.equal(await f.locator('tbody tr').count(),3);
 assert.equal(await f.locator('td.group-id[rowspan="2"]').count(),1);
 assert.equal(await f.locator('td.sign').count(),3);assert.deepEqual(await f.locator('td.sign').allTextContents(),['','','']);
 const p1=f.locator('tr').filter({hasText:'合成選手一'}),p2=f.locator('tr').filter({hasText:'合成選手二'});
 assert.deepEqual(await p1.locator('.check').allTextContents(),['✓','✓']);assert.deepEqual(await p2.locator('.check').allTextContents(),['','']);
 await p2.getByText('需家長同意／紙本待核').waitFor();
 assert.equal(calls.filter(x=>x.action==='agreementSigningOnsiteRoster'&&x.activityDate===day).length,1);
 complete=false;
 await page.locator('#attendance-fixture').getByRole('button',{name:'列印簽到表'}).click();
 await page.getByRole('dialog',{name:'選擇簽到日期'}).getByRole('button',{name:'列印 '+day}).click();
 await page.getByText(/不能列印完整簽到表/).waitFor();assert.equal(await page.evaluate(()=>window.__printCount),1);
 complete=true;
 await page.goto('https://2b-love.com/onsite.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(({session,sid,d2})=>{const role='onsite_staff';me={normalized_role:role,authorization:{role,allowedSessionIds:[sid],capabilities:{canManageOnsite:true}}};email='onsite@example.invalid';token='fixture.fixture.fixture';currentSession=session;currentActivityDate=d2;const n=document.createElement('div');n.id='attendance-fixture';n.innerHTML=onsiteAttendanceButtonHtml(sid,d2);document.body.append(n);},{session,sid,d2});
 await page.locator('#attendance-fixture').getByRole('button',{name:'列印本日簽到表'}).click();await page.waitForFunction(()=>window.__printCount===1);
 const f2=page.frameLocator('#print-frame');await f2.getByText('合成攝影師').waitFor();assert.equal(await f2.locator('tbody tr').count(),1);assert.deepEqual(await f2.locator('.check').allTextContents(),['✓','']);
 assert.equal(calls.filter(x=>x.action==='agreementSigningOnsiteRoster'&&x.activityDate===d2).length,1);
 await page.close();console.log(width+'px actual admin/onsite entry, compact duo, checked proof, paper, two-day photo and incomplete blocked PASS');
}}finally{await browser.close();}
