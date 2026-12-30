import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {chromium} from 'playwright';
const html=await fs.readFile('admin.html','utf8'),sid='SES_46f5567c897d42a181d6',receipt='11111111222233334444555555555555',browser=await chromium.launch({channel:'chrome'});
const kinds=['solo','duo','talent','debut','photographer'];const native=kinds.map((k,i)=>['REG-COSER-'+receipt+'-'+k,k,'fixture@example.invalid',i===0?150:i===1?300:0,'已錄取']);
try{for(const width of [390,1280]){
 const p=await browser.newPage({viewport:{width,height:850},acceptDownloads:true}),calls=[];
 await p.route('**/*',async r=>{
 const u=new URL(r.request().url());if(u.pathname==='/admin.html')return r.fulfill({body:html,contentType:'text/html'});
 if(u.pathname!=='/s/api')return r.abort();
 const x=Object.fromEntries(u.searchParams);calls.push(x);
 if(x.action==='downloadSession')return r.fulfill({json:{session:{name:'合成幻日祭'},registrations:{headers:['報名 ID','角色','聯絡人','費用','狀態'],rows:native},payments:{headers:['報名 ID','金額'],rows:[[native[0][0],150]]},counts:{registrations:5,payments:1}}});
 return r.fulfill({json:{}});
 });
 await p.goto('https://2b-love.com/admin.html');
 const dl=p.waitForEvent('download');await p.evaluate(sid=>{AdminState.email='owner@example.invalid';AdminState.token='fake.fake.fake';AdminState.tenantId='tuibile';void downloadSessionExcel(sid);},sid);
 const download=await dl;
 assert.match(download.suggestedFilename(),/原系統報名與帳務紀錄\.csv$/);const csv=await fs.readFile(await download.path(),'utf8');
 assert.equal(calls.filter(x=>x.action==='downloadSession'&&x.sessionId===sid).length,1);assert.equal(calls.filter(x=>x.action==='coserExport').length,0);
 for(const r of native)assert.ok(csv.includes(r.join(',')));
 assert.ok(csv.includes('正式付款紀錄'));await p.getByText(/不含受保護參賽細節/).waitFor();await p.close();
 console.log(width+'px canonical native five-role registration and finance CSV route PASS');
}}finally{await browser.close();}
