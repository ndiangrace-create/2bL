import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {chromium} from 'playwright';
const html=await fs.readFile('admin.html','utf8'),mod=await fs.readFile('agreement-proof-view.mjs','utf8');
const sid='SES_46f5567c897d42a181d6',regId='REG-COSER-11111111222233334444555555555555-duo',declaredAt='2026-12-31T01:02:03.000Z';
const declaration={version:'capacity-v1-20261231',text:'本人已滿18歲，或具有合法代表／簽署權限，並由本人完成本次簽署。',declaredAt,basis:'self-declaration'};
const fixture=(role)=>({tenant:'tuibile',id:'proof-fixture',registrationId:regId,sessionId:sid,role,signer:{label:role==='duo-1'?'合成選手一':'合成選手二'},agreement:{title:'合成原版合約',content:'第一條：保持原版。\n\n第二條：不得以新版代替。',version:'261231-A',revision:'fixture-revision',privacyDisclosure:{title:'個資告知',content:'合成原始告知。',version:'privacy-1'}},createdAt:declaredAt,mode:'electronic',consentElectronic:true,consentText:'本人同意電子簽署',capacityDeclaration:declaration,signature:{width:600,height:200,strokes:[[[30,20],[50,45],[70,30]]]},proofDigest:'a'.repeat(64)});
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850},acceptDownloads:true}),calls=[];let returned='valid';
 await page.addInitScript(()=>{window.open=()=>{const f=document.createElement('iframe');f.id='proof-frame';document.getElementById(f.id)?.remove();document.body.append(f);const w=f.contentWindow;w.print=()=>{window.__printCount=(window.__printCount||0)+1};w.focus=()=>{};w.close=()=>f.remove();return w;}});
 await page.route('**/*',async r=>{
 const u=new URL(r.request().url());if(u.pathname==='/admin.html')return r.fulfill({contentType:'text/html',body:html});
 if(u.pathname==='/agreement-proof-view.mjs')return r.fulfill({contentType:'text/javascript',body:mod});
 if(u.pathname!=='/s/api')return r.abort();
 const x=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams),action=x.action||u.searchParams.get('action');calls.push({action,x,query:u.searchParams.toString()});
 if(action==='agreementSigningAdminAvailability')return r.fulfill({json:{ok:true,agreementSigningAdminIndividualExportAvailable:true}});
 if(action==='agreementSigningAdminIndividualExport'){
  if(returned==='absent')return r.fulfill({status:404,json:{ok:false,error:'unavailable'}});
  let record=fixture(x.role);if(returned==='wrong')record.role=x.role==='duo-1'?'duo-2':'duo-1';if(returned==='legacy')delete record.capacityDeclaration;
  return r.fulfill({json:{ok:true,record}});
 }
 return r.fulfill({json:{}});
 });
 await page.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 const detail=role=>page.evaluate(({role,sid,regId})=>{AdminState.role=role;AdminState.tenantId='tuibile';AdminState.email='fixture@example.invalid';AdminState.token='fake.fake.fake';AdminState.authorization={role,allowedSessionIds:[sid],capabilities:{canManageRegistrations:true}};AdminState.currentList=[{id:regId,sessionId:sid,brandName:'合成雙人',name:'合成聯絡人'}];openRegDetail(regId);},{role,sid,regId});
 await detail('organizer_admin');assert.equal(await page.getByRole('button',{name:/查看已簽合約/}).count(),0);
 await detail('organizer_owner');
 const b1=page.getByRole('button',{name:'查看已簽合約／下載（選手 1）'}),b2=page.getByRole('button',{name:'查看已簽合約／下載（選手 2）'});
 assert.equal(await b1.count(),1);assert.equal(await b2.count(),1);
 await b1.click();const f=page.frameLocator('#proof-frame');
 await f.getByRole('heading',{name:'合成原版合約'}).waitFor();await f.getByText(declaration.text,{exact:true}).waitFor();await f.getByText(/capacity-v1-20261231/).waitFor();await f.getByText(/2026-12-31T01:02:03.000Z/).first().waitFor();await f.getByText(/非主辦獨立驗證年齡/).waitFor();
 assert.equal(await f.getByText(/合成選手二/).count(),0);assert.equal(await f.locator('svg').count(),1);assert.equal(await page.evaluate(()=>window.__printCount||0),0);
 const req=calls.filter(c=>c.action==='agreementSigningAdminIndividualExport');assert.equal(req.length,1);assert.deepEqual(req[0].x,{tenant:'tuibile',sessionId:sid,email:'fixture@example.invalid',token:'fake.fake.fake',registrationId:regId,role:'duo-1'});assert.ok(!req[0].query.includes('email=')&&!req[0].query.includes('token='));
 const dl=page.waitForEvent('download');await f.getByRole('button',{name:'下載電子合約 HTML'}).click();const d=await dl;const content=await fs.readFile(await d.path(),'utf8');assert.match(content,/capacity-v1-20261231/);assert.ok(!content.includes('class="proof-tools"'));assert.ok(!content.includes('合成選手二'));
 await f.getByRole('button',{name:'列印／另存 PDF'}).click();assert.equal(await page.evaluate(()=>window.__printCount),1);
 returned='legacy';await b2.click();await f.getByText(/舊版紀錄未記錄/).waitFor();assert.equal(await f.getByText(declaration.text,{exact:true}).count(),0);
 returned='wrong';await b2.click();await page.getByText(/與指定報名／簽署人不符/).waitFor();assert.equal(await page.locator('#proof-frame').count(),0);
 returned='absent';await b1.click();await page.getByText(/尚未完成電子簽署/).waitFor();assert.equal(await page.locator('#proof-frame').count(),0);
 assert.equal(calls.filter(c=>c.action==='agreementSigningAdminExport').length,0);await page.close();console.log(width+'px exact individual proof owner/scoped roles, capacity/legacy, optional download and mismatch fail closed PASS');
}}finally{await browser.close();}
