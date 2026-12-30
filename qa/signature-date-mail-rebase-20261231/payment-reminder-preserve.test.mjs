import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const req=createRequire(import.meta.url),{chromium}=req(process.env.PLAYWRIGHT_MODULE||'playwright'),binary=req(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const html=fs.readFileSync(process.env.ADMIN_INDEX||'admin.mail-candidate.html','utf8');
const sid='SES_FAKE',r={id:'REG_PAY_FIXTURE',sessionId:sid,brand:'合成測試攤位',reviewStatus:'已錄取',paymentStatus:'未繳費',availableActions:['remindPayment']};
for(const width of [390,1280]){
 const B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args}),p=await B.newPage({viewport:{width,height:850}}),calls=[];
 try{
 await p.route('**/*',async route=>{
 const u=new URL(route.request().url());
 if(u.pathname==='/admin.html')return route.fulfill({body:html,contentType:'text/html'});
 if(u.pathname!=='/s/api')return route.abort();
 const input=route.request().method()==='POST'?route.request().postDataJSON():Object.fromEntries(u.searchParams);
 if(input.action==='getSessionRegistrations')return route.fulfill({json:[r]});
 if(input.action==='previewSinglePaymentReminder'){calls.push(input);return route.fulfill({json:{previewKey:'SYNTHETIC-KEY',to:'fixture-vendor@example.invalid',amountText:'150',subject:'合成繳費提醒',html:'<p>僅測試</p>'}});}
 if(input.action==='sendPaymentReminder'){calls.push(input);return route.fulfill({json:{success:true,alreadySent:true}});}
 return route.fulfill({json:{}});
 });
 await p.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await p.evaluate(async ({sid})=>{AdminState.authorization={role:'organizer_admin',capabilities:{canManageRegistrations:true},allowedSessionIds:[sid]};AdminState.email='fixture-admin@example.invalid';AdminState.token='FIXTURE';await openSessionList(sid,'all','合成名單');},{sid});
 const pay=p.getByRole('button',{name:'寄繳費提醒',exact:true}),generic=p.getByRole('button',{name:'寄信／補件',exact:true});await pay.waitFor();assert.equal(await generic.count(),1);
 await pay.click();let dlg=p.getByRole('dialog',{name:'寄繳費提醒',exact:true});await dlg.getByText('收件人：fixture-vendor@example.invalid').waitFor();assert.equal(calls.length,1);assert.equal(calls[0].regId,r.id);assert.equal(calls[0].sessionId,sid);
 assert.equal(await dlg.locator('iframe').getAttribute('sandbox'),'');await dlg.getByRole('button',{name:'返回'}).click();await dlg.waitFor({state:'detached'});assert.equal(calls.filter(x=>x.action==='sendPaymentReminder').length,0);
 await pay.click();await dlg.getByText('應繳金額：NT$ 150').waitFor();await dlg.getByRole('button',{name:'確認寄出'}).click();await p.getByText(/今天已寄過相同提醒/).waitFor();
 const sends=calls.filter(x=>x.action==='sendPaymentReminder');assert.equal(sends.length,1);assert.equal(sends[0].previewKey,'SYNTHETIC-KEY');assert.equal(sends[0].regId,r.id);assert.equal(sends[0].sessionId,sid);
 console.log('PASS',width,'original payment reminder + generic mail coexist, preview recipient/amount/sandbox, cancel does not send, exact preview key and duplicate send toast');
 }finally{await B.close().catch(()=>{})}
}
