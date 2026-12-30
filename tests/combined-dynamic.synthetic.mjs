import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850}});let rows=[{slot_no:1,label:'原合約',title:'原標題',version:'V1',content:'原正文',dynamicTemplates:true,persisted:true}],calls=[];
 await page.route('**/*',async r=>{
 const u=new URL(r.request().url());
 if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:html});
 if(u.pathname!=='/s/api')return r.abort();
 const p=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams),action=p.action;
 if(action==='getAgreementTemplate')return r.fulfill({json:rows});
 if(action==='createAgreementTemplate'){calls.push(p);rows.push({slot_no:4,label:p.label,title:p.title,version:p.version,content:p.content,dynamicTemplates:true,persisted:true});return r.fulfill({json:{ok:true,slot_no:4}});}
 return r.fulfill({json:{}});
 });
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 await page.evaluate(async()=>{AdminState.email='admin-fixture@example.invalid';AdminState.token='fixture.fixture.fixture';await openAgreementSettings();});
 await page.getByRole('button',{name:'＋ 新增合約'}).click();
 await page.getByLabel('合約名稱').fill('新合約');await page.getByLabel('合約標題').fill('新標題');await page.getByLabel('唯一版本').fill('V2');await page.getByLabel('完整合約正文').fill('新正文');
 await page.getByRole('button',{name:'儲存為新合約'}).click();
 await page.getByText(/新增成功。/).waitFor();
 assert.equal(calls.length,1);
 await page.getByText('原合約',{exact:true}).waitFor();
 await page.getByText('新合約',{exact:true}).waitFor();
 const rendered=await page.evaluate(rows=>agreementTemplateOptionsHtml(rows,{agreementVersion:'V1'}),rows);
 assert.match(rendered,/data-slot="4"/);assert.match(rendered,/value="current"/);
 await page.close();console.log(width+'px dynamic immutable template test passed');
}}finally{await browser.close();}
