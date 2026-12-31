import assert from 'node:assert/strict';import fs from 'node:fs';import {execFileSync} from 'node:child_process';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),base=execFileSync('git',['show','2731b940:admin.html'],{encoding:'utf8'}),before='<span>三個模板可存</span>',after='<span>可新增與管理多份合約</span>';
assert.equal(base.split(before).length,2);assert.equal(html,base.replace(before,after));assert.equal(html.replace(after,before),base);assert.ok(!html.includes(before));
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const p=await browser.newPage({viewport:{width,height:850}});
 await p.route('**/*',async r=>new URL(r.request().url()).pathname==='/admin.html'?r.fulfill({contentType:'text/html',body:html}):r.abort());
 await p.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await p.evaluate(()=>{AdminState.tenantId='tuibile';AdminState.email='admin@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.role='platform_super_admin';AdminState.authorization={role:'platform_super_admin',allowedSessionIds:null,capabilities:{canManageTenantSettings:true,canManageRegistrations:true}};document.getElementById('loginPage').classList.add('hidden');document.getElementById('adminPage').classList.remove('hidden');}); await p.locator('#tab-settings').click();
 const tile=p.locator('#page-settings button[onclick="openAgreementSettings()"]');
 await tile.waitFor({state:'visible'});
 assert.equal(await tile.count(),1);assert.equal(await tile.locator('span').innerText(),'可新增與管理多份合約');assert.equal(await p.locator('#page-settings').getByText('三個模板可存',{exact:true}).count(),0);
 assert.equal(await tile.evaluate(e=>e.getAttribute('onclick')), 'openAgreementSettings()');
 console.log(width+'px real static admin new correct contract tile visible and entire source inverse exact PASS');await p.close();
}}finally{await browser.close();}
