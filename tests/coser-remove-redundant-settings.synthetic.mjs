import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),mod=fs.readFileSync('coser-staff-ui.mjs','utf8'),exp=fs.readFileSync('coser-export.mjs','utf8');
const sid='SES_46f5567c897d42a181d6',session={id:sid,name:'合成幻日祭',type:'活動報名',venue:'合成地點',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13'},{date:'2027-03-14'}],fee:0,deposit:0};
const cfg={ok:true,accepting:false,competitionFees:{solo:200,duo:400},options:Object.fromEntries(['solo','duo','talent','debut','photographer'].map(k=>[k,{accepting:true,rule:'合成規範',availableDates:['2027-03-13','2027-03-14']}]))};
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const p=await browser.newPage({viewport:{width,height:850}}),calls=[];
 await p.route('**/*',async r=>{
 const u=new URL(r.request().url());if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:html});
 if(u.pathname==='/coser-staff-ui.mjs')return r.fulfill({contentType:'text/javascript',body:mod});
 if(u.pathname==='/coser-export.mjs')return r.fulfill({contentType:'text/javascript',body:exp});
 if(u.pathname!=='/s/api')return r.abort();
 const x=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams),action=x.action||u.searchParams.get('action');calls.push(action);
 if(action==='coserOrganizerSettings')return r.fulfill({json:cfg});
 if(action==='getSession')return r.fulfill({json:session});
 return r.fulfill({json:[]});
 });
 await p.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await p.evaluate(async({sid,session})=>{const role='organizer_owner';AdminState.tenantId='tuibile';AdminState.email='owner@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.role=role;AdminState.authorization={role,allowedSessionIds:[sid],capabilities:{canManageTenantSettings:true,canManageRegistrations:true}};AdminState.sessions=[session];document.getElementById('loginPage').classList.add('hidden');document.getElementById('adminPage').classList.remove('hidden');document.getElementById('sessionList').innerHTML=renderSessionCard(session);await refreshCoserOverview();},{sid,session});
 const card=p.locator('#session-'+sid);
 assert.equal(await card.getByRole('button',{name:'報名表設定',exact:true}).count(),0);
 assert.equal(await card.getByRole('button',{name:'場次設定',exact:true}).count(),1);
 await card.getByText(/收件已暫停｜四項活動中 4 項設定啟用（五個報名選項中 5 個啟用）/).waitFor();
 cfg.options.duo.accepting=false;await p.evaluate(()=>refreshCoserOverview());
 await card.getByText(/四項活動中 4 項設定啟用（五個報名選項中 4 個啟用）/).waitFor();
 cfg.options.solo.accepting=false;await p.evaluate(()=>refreshCoserOverview());
 await card.getByText(/四項活動中 3 項設定啟用（五個報名選項中 3 個啟用）/).waitFor();
 await card.getByRole('button',{name:'場次設定',exact:true}).click();
 const settings=p.locator('#coserSessionSettingsPanel');
 await settings.getByRole('heading',{name:'報名項目設定'}).waitFor();
 await settings.getByText('全國賽報名費',{exact:true}).waitFor();
 assert.equal(await settings.getByLabel('單人組報名費（元／人）').inputValue(),'200');
 assert.equal(await settings.getByLabel('雙人組報名費（元／組）').inputValue(),'400');
 assert.equal(await settings.getByLabel('開放此項').count(),5);
 await settings.getByLabel('可出勤日期（每行一天）').waitFor();
 assert.ok(calls.includes('getSession')&&calls.includes('coserOrganizerSettings'));
 assert.ok(!calls.some(x=>/save|update|set/i.test(x)&&x!=='coserOrganizerSettings'));
 await p.close();console.log(width+'px redundant shortcut removed, exact 4 activity/5 option labels and authoritative native settings remain accessible PASS');
}}finally{await browser.close();}
