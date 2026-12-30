import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),sid='SES_46f5567c897d42a181d6',id='REG-COSER-11111111222233334444555555555555-duo',browser=await chromium.launch({channel:'chrome'});
try{for(const width of [390,1280]){
 const p=await browser.newPage({viewport:{width,height:850}}),calls=[];
 await p.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.pathname==='/admin.html')return r.fulfill({body:html,contentType:'text/html'});
  if(u.pathname!=='/s/api')return r.abort();
  const x=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams);
  if(x.action==='confirmPayment'){calls.push(x);return r.fulfill({json:{ok:true,notification:{status:'pending'}}});}
  return r.fulfill({json:[]});
 });
 await p.goto('https://2b-love.com/admin.html');
 const classifications=await p.evaluate(({id,sid})=>{const r={id,sessionId:sid,reviewStatus:'已錄取',paymentStatus:'待確認',name:'合成',phone:'0000000000',email:'fixture@example.invalid',selectedDatesText:'未設定'};return [todoKindFromRow(r),todoKindFromRow({...r,id:'ordinary',sessionId:'OTHER'}),todoKindFromRow({...r,email:''})]},{id,sid});
 assert.deepEqual(classifications,['paymentPending','dataIssue','dataIssue']);
 await p.evaluate(({id,sid})=>{AdminState.email='admin@example.invalid';AdminState.token='fixture.fixture.fixture';const b=document.createElement('button');b.textContent='測試確認繳費';document.body.append(b);void runRegAction(id,'confirmPayment',b,sid);},{id,sid});
 await p.locator('#uiConfirmOverlay').getByText(/確認已收到此筆全國大賽匯款/).waitFor();
 assert.equal(await p.locator('#uiConfirmOverlay').getByText(/並寄出繳費確認信/).count(),0);
 await p.locator('#uiConfirmOverlay').getByRole('button',{name:'取消'}).click();assert.equal(calls.length,0);
 await p.evaluate(({id,sid})=>{const b=document.createElement('button');b.textContent='測試確認繳費';document.body.append(b);void runRegAction(id,'confirmPayment',b,sid);},{id,sid});
 await p.locator('#uiConfirmOverlay').getByRole('button',{name:'確定'}).click();
 await p.getByText('已確認付款，通知待寄送',{exact:true}).waitFor();
 assert.equal(calls.length,1);assert.equal(calls[0].regId,id);assert.equal(calls[0].sessionId,sid);await p.close();
 console.log(width+'px finance classification, confirmation, exact native ID and truthful pending notice PASS');
}}finally{await browser.close();}
