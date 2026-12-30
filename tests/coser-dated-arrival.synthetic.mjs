import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),onsiteHtml=fs.readFileSync('onsite.html','utf8'),mod=fs.readFileSync('coser-staff-ui.mjs','utf8'),exp=fs.readFileSync('coser-export.mjs','utf8');
const sid='SES_46f5567c897d42a181d6',receipt='11111111-2222-3333-4444-555555555555',day1='2027-03-13',day2='2027-03-14',duo='REG-COSER-'+receipt.replaceAll('-','')+'-duo',photo='REG-COSER-'+receipt.replaceAll('-','')+'-photographer';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850}}),calls=[];
 let entries=[{receipt,kind:'duo',registrationId:duo,status:'accepted',summary:'合成雙人',availability:[day1,day2],assignedDate:day1},{receipt,kind:'photographer',registrationId:photo,status:'accepted',summary:'合成攝影',availability:[day1,day2],assignedDate:null,workDates:[],workRevision:null}];
 const make=(registrationId,kind,role,activityDate)=>({registrationId,receipt,kind,role,activityDate,checkedIn:false,attendanceRevision:null,identityVerified:false,onsiteSignatureVerified:false,overallCheckedIn:false,feeReady:true});
 const arrivals=[make(duo,'duo','duo-1',day1),make(duo,'duo','duo-2',day1),make(photo,'photographer','photographer',day1),make(photo,'photographer','photographer',day2)];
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
 const send=json=>r.fulfill({headers,json});
 if(action==='getSessionRegistrations')return send(entries.map(e=>({id:e.registrationId,sessionId:sid,reviewStatus:'已錄取'})));
 if(action==='coserAdminRoster'||action==='coserOnsite')return send({ok:true,entries});
 if(action==='agreementSigningAdminAvailability')return send({ok:true,coserNativeAttendanceAvailable:true,agreementSigningRosterAvailable:true,activityDates:[day1,day2]});
 if(action==='coserNativePhotoWorkdays'){calls.push(x);entries[1].workDates=x.workDates;entries[1].workRevision='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';return send({ok:true,workDates:x.workDates,workRevision:entries[1].workRevision});}
 if(action==='coserNativeDateRoster'){const rows=arrivals.filter(a=>a.activityDate===x.activityDate);return send({ok:true,rows,personCount:rows.length,checkedInCount:rows.filter(x=>x.checkedIn).length,unassignedPersonCount:1});}
 if(action==='agreementSigningOnsiteRoster'){const rows=arrivals.filter(a=>a.activityDate===x.activityDate).map(a=>({...a,tenant:'tuibile',sessionId:sid,signer:{label:a.role==='duo-1'?'合成選手一':a.role==='duo-2'?'合成選手二':'合成攝影'},agreementState:a.role==='duo-1'?'signed':'unsigned'}));return send({ok:true,rows,nextCursor:null,complete:false,dateUnconfirmedCount:1});}
 if(action==='coserNativeMarkArrival'){calls.push(x);const a=arrivals.find(r=>r.registrationId===x.registrationId&&r.role===x.role&&r.activityDate===x.activityDate);assert.equal(a.attendanceRevision,x.expectedRevision);a.checkedIn=x.checked;a.attendanceRevision='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';return send({ok:true,checkedIn:a.checkedIn,attendanceRevision:a.attendanceRevision,overallCheckedIn:false});}
 return send({ok:true,entries:[]});
 });
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(async sid=>{const role='organizer_owner';AdminState.authorization={role,capabilities:{canManageRegistrations:true},allowedSessionIds:[sid]};AdminState.role=role;AdminState.email='admin@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.tenantId='tuibile';await openCoserAdmin();},sid);
 const roster=page.locator('#coser-staff-dialog'),p=roster.locator('article').filter({hasText:'合成攝影'});
 await p.getByRole('group',{name:'主辦確認攝影工作日（可複選）'}).getByLabel(day1).check();await p.getByLabel(day2).check();
 assert.equal(calls.length,0);await p.getByRole('button',{name:'儲存攝影工作日'}).click();await roster.getByText(/已儲存攝影工作日/).waitFor();
 assert.deepEqual(calls[0].workDates,[day1,day2]);assert.equal(calls[0].registrationId,photo);assert.equal(calls[0].expectedRevision,null);
 await roster.getByRole('button',{name:'返回 2BL'}).click();
 await page.goto('https://2b-love.com/onsite.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(async sid=>{const role='onsite_staff';me={normalized_role:role,authorization:{role,allowedSessionIds:[sid],capabilities:{canManageOnsite:true}}};email='onsite@example.invalid';token='fixture.fixture.fixture';await openCoserOps('onsite',coserOnsiteSession);},sid);
 await roster.getByRole('button',{name:'實際活動日報到'}).click();await roster.getByLabel('實際報到日期').selectOption(day1);await roster.getByRole('button',{name:'讀取本日實際名單'}).click();
 await roster.getByText('本日 3 人｜已報到 0 人').waitFor();
 const p1=roster.locator('article').filter({hasText:'合成選手一'}),p2=roster.locator('article').filter({hasText:'合成選手二'});
 assert.equal(await p1.getByRole('button',{name:'確認本日報到'}).isDisabled(),true);
 await p1.getByLabel('已當面核對本人身分').check();await p1.getByLabel('已當面核對本人親簽').check();await p1.getByRole('button',{name:'確認本日報到'}).click();
 await p1.getByText('本日：已報到｜電子合約：已簽署').waitFor();await p2.getByText('本日：未報到｜電子合約：尚未核實／未簽署').waitFor();
 assert.equal(calls[1].registrationId,duo);assert.equal(calls[1].role,'duo-1');assert.equal(calls[1].activityDate,day1);assert.equal(calls[1].identityVerified,true);assert.equal(calls[1].onsiteSignatureVerified,true);
 const photographer=roster.locator('article').filter({hasText:'本日：未報到'}).filter({hasText:'合成攝影'});await photographer.getByRole('button',{name:'確認本日報到'}).click();await roster.getByText('本日 3 人｜已報到 2 人').waitFor();
 await roster.getByLabel('實際報到日期').selectOption(day2);await roster.getByRole('button',{name:'讀取本日實際名單'}).click();await roster.getByText('本日 1 人｜已報到 0 人').waitFor();
 await roster.locator('article').filter({hasText:'本日：未報到'}).filter({hasText:'合成攝影'}).getByRole('button',{name:'確認本日報到'}).click();await roster.getByText('本日 1 人｜已報到 1 人').waitFor();
 assert.equal(calls[2].activityDate,day1);assert.equal(calls[3].activityDate,day2);assert.equal(calls[3].role,'photographer');assert.equal(calls.length,4);
 await page.close();console.log(width+'px two-day photographer actual work/attendance, independent duo, explicit personal verification and separate signature status PASS');
}}finally{await browser.close();}
