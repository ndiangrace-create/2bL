import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
export async function runExactPhotoAttendanceBrowser({actors,call,session,staff,adminToken,indexPath='index.html',adminPath='admin.html',staffPath='coser-staff-ui.mjs',exportPath='coser-export.mjs',chromiumPath,playwrightPackage='playwright',expectedBefore={unique:0,day13:0,day14:0}}){
 const {chromium}=require(playwrightPackage),html=fs.readFileSync(indexPath,'utf8'),adminHtml=fs.readFileSync(adminPath,'utf8'),staffUi=fs.readFileSync(staffPath,'utf8'),exp=fs.readFileSync(exportPath,'utf8');
 const sid='SES_46f5567c897d42a181d6',days=['2027-03-13','2027-03-14'],recorded=[],observed=[],uploads=[];
 assert.equal(session.id,sid);assert.ok(actors.length===2||actors.length===3);assert.notEqual(actors[0].token,actors[1].token);
 let browser;const route=async r=>{
  const req=r.request(),u=new URL(req.url());if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return r.fulfill({body:u.pathname.endsWith('/admin.html')?adminHtml:html,contentType:'text/html'});
  if(u.pathname.endsWith('/coser-staff-ui.mjs'))return r.fulfill({body:staffUi,contentType:'application/javascript'});
  if(u.pathname.endsWith('/coser-export.mjs'))return r.fulfill({body:exp,contentType:'application/javascript'});
  if(!['xhr','fetch'].includes(req.resourceType()))return r.abort();
  const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return r.fulfill({status:204,headers:cors,body:''});
  let data={};try{data=req.postDataJSON()||{};}catch{}const action=data.action||u.searchParams.get('action')||u.pathname;assert.ok(!['coserSubmit','coserTeamSubmit','coserPaymentReport','sendVendorRegistrationEmail'].includes(action),'Forbidden route '+action);
  const request=new Request(new URL(u.pathname+u.search,'https://fixture.invalid'),{method:req.method(),headers:req.headers(),...(req.method()==='POST'?{body:req.postDataBuffer()||undefined}:{})});
  const x=await call(request);assert.ok(x instanceof Response,'actual fixture Response required');
  const buffer=Buffer.from(await x.arrayBuffer());
  if(action==='coserPhoto'){const parsed=JSON.parse(buffer.toString('utf8'));assert.match(data.dataUrl,/^data:image\/jpeg;base64,/);uploads.push({requestId:data.requestId,photoRef:parsed.photoRef,ok:parsed.ok});}if(action==='registerCoserEvent'){const parsed=JSON.parse(buffer.toString('utf8'));observed.push({payload:data.entries,agreements:data.agreements,requestId:data.requestId,response:parsed});}
  return r.fulfill({status:x.status,headers:{...Object.fromEntries(x.headers),...cors},body:buffer});
 };
 for(const [i,actor] of actors.entries()){
  const mixed=i===2,width=i===1?1280:390;browser=await chromium.launch({headless:true,...(chromiumPath?{executablePath:chromiumPath,args:['--no-sandbox']}:{})});
  try{
   const context=await browser.newContext({viewport:{width,height:900},isMobile:i===0,hasTouch:i===0,serviceWorkers:'block'});await context.addInitScript(({token,email})=>{if(location.hostname==='fixture.invalid'){localStorage.setItem('2bl_member_token',token);localStorage.setItem('tb_member_email',email);}}, {token:actor.token,email:actor.member.email});await context.route('**/*',route);
   const p=await context.newPage();p.setDefaultTimeout(10000);await p.goto('https://fixture.invalid/?page=session&ses='+sid+'&tenant=tuibile');const form=p.locator('[data-coser-native] form');await form.waitFor();const photo=form.locator('[data-item=photographer]');await photo.locator('[name=pick_photographer]').check();
   assert.equal(await photo.locator('[data-coser-fee=photographer]').innerText(),'免費');assert.equal(await form.locator('[data-contest-total]').innerText(),'本次所選項目費用合計：免費');assert.deepEqual(await photo.locator('[data-entry=photographer] input').evaluateAll(x=>x.map(y=>y.name)),[...days.map(d=>'photographer_date_'+d),'photographer_badge_photo']);assert.doesNotMatch(await photo.innerText(),/官方攝影|應徵|作品集|報價|出勤/);if(mixed){await form.locator('[name=pick_debut]').check();await form.locator('[name=debut_date_2027-03-13]').check();await form.locator('[name=debut_character]').fill('合成角色');await form.locator('[name=debut_photoUrl]').fill('https://fixture.invalid/photo');await form.locator('[name=debut_social]').fill('@fixture_coser');await form.locator('[name=agree_debut]').check();}
   const n=observed.length;await form.locator('details[data-final-review] > summary').click();await form.locator('button[type=submit]').click();assert.equal(observed.length,n);
   await form.locator('[name=photographer_date_2027-03-13]').check();if(i===1)await form.locator('[name=photographer_date_2027-03-14]').check();await form.locator('button[type=submit]').click();assert.equal(observed.length,n);await form.locator('[name=agree_photographer]').check();await form.locator('button[type=submit]').click();assert.equal(uploads.length,n);const file=form.locator('[name=photographer_badge_photo]');await file.evaluate(async input=>{const c=document.createElement('canvas');c.width=c.height=100;const h=c.getContext('2d');h.fillStyle='orange';h.fillRect(0,0,100,100);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([blob],'synthetic-fixture.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));});await form.locator('button[type=submit]').click();await form.getByText(mixed?/已收件，待主辦審核/:/攝影參加登記已收件/).waitFor();
   assert.equal(observed.length,n+1);const created=observed[n];assert.deepEqual(created.payload.photographer,{photographerRegistrationMode:'attendance-registration',availability:i===1?days:[days[0]],photoRef:uploads[n]?.photoRef});assert.deepEqual(Object.keys(created.payload).sort(),mixed?['debut','photographer']:['photographer']);assert.equal(uploads.length,n+1);assert.equal(uploads[n].ok,true);assert.equal(uploads[n].requestId,created.requestId);assert.match(uploads[n].photoRef,/^[0-9a-f-]{36}$/i);assert.equal(created.response.registrationAgreementConsentAccepted,true);assert.equal(created.response.registrations.length,mixed?2:1);assert.ok(created.response.registrations.some(x=>x.kind==='photographer'));if(mixed){assert.ok(created.response.registrations.some(x=>x.kind==='debut'));assert.equal(created.response.contestTotal,0);}
   const ref=created.response.registrations.find(x=>x.kind==='photographer').registrationId,receipt=created.response.receipt;
   assert.equal(typeof ref,'string');assert.equal(typeof receipt,'string');recorded.push({receipt,registrationId:ref,availability:created.payload.photographer.availability});
   await form.locator('[data-native-mine]').click();const card=p.locator('[data-coser-member-card][data-coser-kind=photographer]');await card.waitFor();assert.match(await card.innerText(),/攝影參加登記/);assert.match(await card.innerText(),/投稿方式/);assert.match(await card.innerText(),/2027-03-13/);if(i===1)assert.match(await card.innerText(),/2027-03-14/);console.log('PASS actual fixture applicant photo registration and readback',width,mixed?'mixed-debut':'photo-only');
  }finally{await browser.close();}
 }
 assert.notEqual(recorded[0].receipt,recorded[1].receipt);
 if(!staff||!adminToken)return recorded;
 browser=await chromium.launch({headless:true,...(chromiumPath?{executablePath:chromiumPath,args:['--no-sandbox']}:{})});try{
 const ctx=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});await ctx.route('**/*',route);
 await ctx.addInitScript(data=>{if(location.hostname==='fixture.invalid')localStorage.setItem('tb_v3',JSON.stringify(data));},{email:staff.email,token:adminToken,role:staff.role,tenantId:'tuibile'});
 const p=await ctx.newPage();p.setDefaultTimeout(10000);await p.goto('https://fixture.invalid/admin.html?tenant=tuibile');
 // Existing operator session fixture only; all protected roster rows read by actual Worker.
 await p.locator('#tab-sessions').click();const open=p.locator('button').filter({has:p.locator('#coserReceiptCount')});await open.click();const stats=p.locator('[data-coser-photo-stats]');await stats.waitFor();await p.getByText(new RegExp('整場不重複 '+(expectedBefore.unique+2)+' 人')).waitFor();const t=await stats.innerText();assert.ok(t.includes('3/13 '+(expectedBefore.day13+2)+' 人｜3/14 '+(expectedBefore.day14+1)+' 人｜整場不重複 '+(expectedBefore.unique+2)+' 人'),t);
 const cards=p.locator('article[data-coser-kind=photographer]');
 for(const x of recorded){const card=cards.filter({hasText:x.receipt});await card.waitFor();assert.match(await card.innerText(),/攝影參加登記/);assert.doesNotMatch(await card.innerText(),/官方攝影|應徵|作品集|報價|出勤|歷史附件/);await card.getByRole('button',{name:'查看製證用本人照片'}).click();await card.locator('img').waitFor();assert.match(await card.locator('img').getAttribute('src'),/^blob:/);await card.getByRole('button',{name:'關閉攝影證照片'}).click();}
 console.log('PASS actual authorized admin same photo receipt IDs and exact two-day counts');
 }finally{await browser.close();}
 return recorded;
}
