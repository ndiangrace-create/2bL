// Separate P0 candidate only. No network, real registration or payment.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {buildNewRegistrationCandidate} from './p0-new-registration-candidate.mjs';
import {buildBundleSubmitGuardCandidate} from './p0-bundle-submit-guard-candidate.mjs';
const root=process.env.P0_LATEST_MAIN;
const read=p=>readFile(join(root,p),'utf8');
test('latest main mobile fee DOM, independent of Coser pricing and without payment',async t=>{
 const [front,worker]=await Promise.all([read('index.html'),read('worker.js')]);
 const candidate=buildNewRegistrationCandidate({front,worker});
 // Verify that protected competition client and fee presentation functions
 // remain byte-identical; the new market price gate is isolated.
 const tail='function parseCoserPhotoUrl(raw){';
 const start=front.indexOf(tail);
 assert.ok(start>0);
 assert.equal(candidate.front.slice(candidate.front.indexOf(tail)),front.slice(start));
 const marker='function renderFengleExactQuote(';
 const end='function renderStandardRegistrationQuote(';
 const section=s=>{const i=s.indexOf(marker),j=s.indexOf(end,i+1);assert.ok(i>=0&&j>i);return s.slice(i,j)};
 assert.equal(section(candidate.front),section(front));
 const guarded=buildBundleSubmitGuardCandidate(candidate.front);
 assert.equal(guarded.slice(guarded.indexOf(tail)),front.slice(start));
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const writes=[],readOnlyPosts=[],bundlePosts=[];
 let bundleFixture=false;
 const origin='https://fixture.invalid';
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()!=='GET'){
   // The reviewed homepage boot loads public photo-frame metadata through
   // a legacy POST read action. Only mock its exact harmless payload; never
   // forward it, and keep rejecting every mutation or unknown POST.
   let body;try{body=req.postDataJSON()}catch{}
   if(req.method()==='POST'&&url.origin==='https://2bl-v7.ndiangrace.workers.dev'&&url.pathname==='/'&&
      url.searchParams.size===1&&/^\d+$/.test(url.searchParams.get('_t')||'')&&
      body&&Object.keys(body).sort().join(',')==='action,tenant'&&body.action==='listActivePhotoFrames'&&body.tenant==='tuibile'){
    readOnlyPosts.push(body.action);
    return route.fulfill({json:{frames:[]},headers:{'access-control-allow-origin':'*'}});
   }
   // Allow only the exact synthetic bundle submit payloads during the final
   // browser regression. The request is never forwarded to the Worker.
   if(bundleFixture&&req.method()==='POST'&&url.origin==='https://2bl-v7.ndiangrace.workers.dev'&&url.pathname==='/'&&
      url.searchParams.size===1&&/^\d+$/.test(url.searchParams.get('_t')||'')&&
      body?.tenant==='tuibile'&&body.action==='registerBundle'&&
      ['P0-LOSS','P0-PARTIAL','P0-PREFLIGHT'].includes(body.bundleId)&&body.sessionId==='SYNTHETIC-RENDER'&&
      body.email==='p0-bundle@example.invalid'&&body.phone==='0912345678'){
    bundlePosts.push({bundleId:body.bundleId,sessionId:body.sessionId,dates:body.selectedDates});
    if(body.bundleId==='P0-LOSS')return route.abort('failed');
    if(body.bundleId==='P0-PREFLIGHT'&&bundlePosts.filter(p=>p.bundleId===body.bundleId).length===1)
      return route.fulfill({json:{error:'找不到套組'},headers:{'access-control-allow-origin':'*'}});
    return route.fulfill({json:{success:true,bundleGroupId:'SYNTHETIC-GROUP',count:1,mergedCount:0,registrations:[{id:'SYNTHETIC-R1',sessionId:body.sessionId}],merged:[]},headers:{'access-control-allow-origin':'*'}});
   }
   writes.push({method:req.method(),action:typeof body?.action==='string'?body.action:'unknown'});return route.abort();
  }
  if(url.origin===origin&&url.pathname==='/')return route.fulfill({body:guarded,contentType:'text/html; charset=utf-8'});
  if(url.hostname!=='2bl-v7.ndiangrace.workers.dev')return route.abort();
  const action=url.searchParams.get('action');
  return route.fulfill({json:action==='frontBootstrap'?{events:[],sessions:[],tenant:{name:'隔離驗收'}}:['getBundlesPublic','getMyRegs'].includes(action)?[]:{},headers:{'access-control-allow-origin':'*'}});
 });
 await page.goto(origin+'/?tenant=tuibile');
 await page.waitForFunction(()=>typeof updateFee==='function'&&typeof ST==='object');
 const quote=async(modules,open)=>page.evaluate(({modules,open})=>{
   // The actual current-main updateFee and presentation helpers populate these
   // exact DOM IDs, using a synthetic session rather than any real booking.
   for(const id of ['feeBase','feeDeposit','feeEquip','feeAddon','feeTotal','feeEquipRow','feeAddonRow','fengleExactQuote'])document.getElementById(id)?.remove();
   const el=document.createElement('section');el.id='p0-quote-fixture';
   document.getElementById(el.id)?.remove();
   el.innerHTML='<div id="feeBase"></div><div id="feeDeposit"></div><div id="feeEquipRow"><span id="feeEquip"></span></div><div id="feeAddonRow"><span id="feeAddon"></span></div><div id="feeTotal"></div><div id="fengleExactQuote"></div>';
   document.body.append(el);
   ST.currentSession={id:'SYNTHETIC',type:'市集場次',fee:750,deposit:500,dates:[{date:'2027-01-16',fee:750}],modules,equip:{桌:{open,incl:1,price:50}},addons:[{open,price:20}]};
   ST.bundleAddon=null;ST.stallCount=1;ST.equipQty={桌:2};ST.addonQty={0:2};
   updateFee();
   const val=id=>document.getElementById(id).textContent;
   return {total:val('feeTotal'),base:val('feeBase'),deposit:val('feeDeposit'),equip:val('feeEquip'),addon:val('feeAddon'),detail:val('fengleExactQuote'),equipHidden:document.getElementById('feeEquipRow').style.display==='none',addonHidden:document.getElementById('feeAddonRow').style.display==='none'};
 },{modules,open});
 for(const [modules,open,eq,ad] of [
  [{equipment:true,addons:true},'true',50,40],
  [{equipment:false,addons:true},true,0,40],
  [{equipment:true,addons:false},true,50,0],
  ['{"equipment":"false","addons":"false"}',true,0,0],
  [{equipment:true,addons:true},'false',0,0]
 ]){
  const result=await quote(modules,open);
  const money=n=>'NT$'+n.toLocaleString('zh-TW');
  assert.deepEqual([result.base,result.deposit,result.equip,result.addon,result.total],[money(750),money(500),money(eq),money(ad),money(1250+eq+ad)]);
  assert.equal(result.equipHidden,!eq);assert.equal(result.addonHidden,!ad);
  assert.ok(result.detail.includes(money(1250+eq+ad)));
 }

 // Exercise the actual rendered registration form and its real click handlers,
 // not only the synthetic fee DOM above. No submission or payment is made.
 await page.evaluate(()=>document.getElementById('p0-quote-fixture')?.remove());
 const render=async(modules,open,bundleId=null)=>page.evaluate(({modules,open,bundleId})=>{
  // Seed member before rendering: delayed preFillMemberFields uses this source.
  ST.member=bundleId?{email:'p0-bundle@example.invalid',phone:'0912345678',name:'隔離測試',brand:'隔離品牌'}:null;
  ST.memberEmail=ST.member?.email||'';ST.bundles=[];ST.bundleAddon='';
  ST.currentSession={id:'SYNTHETIC-RENDER',name:'隔離報價表',type:'市集場次',
    agreementRequired:false,fee:1300,deposit:500,maxStalls:3,
    dates:[{date:'2027-01-16',fee:750},{date:'2027-01-17',fee:750}],
    modules,equip:{桌:{open,incl:1,price:50}},addons:[{name:'測試加購',open,price:20}]};
  if(bundleId)ST.bundles=[{id:bundleId,bundlePrice:1300,sessions:[{id:ST.currentSession.id,name:ST.currentSession.name},{id:'SYNTHETIC-SECOND',name:'隔離第二場'}]}];
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.getElementById('regFormModal').classList.add('active');
  document.getElementById('formError').style.display='none';
  renderDynFormFull(ST.currentSession);
 },{modules,open,bundleId});
 const actualTotal=async n=>assert.equal(await page.locator('#dynForm #feeTotal').textContent(),'NT$'+n.toLocaleString('zh-TW'));
 const count=async(sel,n)=>assert.equal(await page.locator(sel).count(),n);
 await render({equipment:true,addons:true},'true');
 await count('#dynForm #registrationPaidEquipment',1);
 await count('#dynForm #registrationPaidAddons',1);
 assert.ok((await page.locator('#dynForm [data-registration-date-price="0"]').textContent()).includes('NT$750'));
 await page.locator('#dynForm #dp_0').check();
 await actualTotal(1250);
 await page.getByRole('button',{name:'增加額外桌',exact:true}).click();
 await page.getByRole('button',{name:'增加測試加購',exact:true}).click();
 await actualTotal(1320);
 assert.equal(await page.locator('#dynForm #eq_num_桌').textContent(),'1');
 await page.locator('#dynForm #dp_1').check();
 await actualTotal(1870);
 await page.locator('#dynForm button[onclick="adjStall(1)"]').click();
 await actualTotal(3170);
 assert.equal(await page.locator('#dynForm #stallDisplay').textContent(),'2');
 assert.equal(await page.locator('#dynForm #eq_num_桌').textContent(),'1');
 assert.equal(await page.evaluate(()=>ST.equipQty.桌),3);
 await page.getByRole('button',{name:'減少額外桌',exact:true}).click();
 await actualTotal(3120);
 // Re-opening with updated backend switches must remove old controls and
 // selections while leaving the two-date price and fixed deposit intact.
 for(const [modules,open,eq,ad] of [
  [{equipment:false,addons:true},true,0,1],
  [{equipment:true,addons:false},true,1,0],
  ['{"equipment":"false","addons":"false"}',true,0,0],
  [{equipment:true,addons:true},'false',0,0]
 ]){
  await render(modules,open);
  await count('#dynForm #registrationPaidEquipment',eq);
  await count('#dynForm #registrationPaidAddons',ad);
  await page.locator('#dynForm #dp_0').check();
  await actualTotal(1250);
  const state=await page.evaluate(()=>({equip:ST.equipQty,addon:ST.addonQty}));
  if(!eq)assert.deepEqual(state.equip,{});
  if(!ad)assert.deepEqual(state.addon,{});
 }
 // The real submit button, submitReg, apiPost and bundle guard must agree.
 // No registration is created: each narrowly scoped request is intercepted.
 // Do not infer a two-leg success from a valid-looking one-leg response.
 bundleFixture=true;
 for(const bundleId of ['P0-LOSS','P0-PARTIAL','P0-PREFLIGHT']){
  await render({equipment:false,addons:false},false,bundleId);
  await page.locator('#dynForm #dp_0').check();
  await page.locator('#dynForm .bundleAddonChk').check();
  assert.equal(await page.evaluate(()=>ST.bundleAddon),bundleId);
  assert.deepEqual(await page.evaluate(()=>['f_email','f_phone','f_name','f_brand'].map(id=>document.getElementById(id)?.value)),['p0-bundle@example.invalid','0912345678','隔離測試','隔離品牌']);
  assert.equal(await page.evaluate(()=>ST._agreementRequired),false);
  const submit=page.locator('#submitBtn');
  const prior=bundlePosts.length;
  const expectFormError=async message=>{
   await page.waitForFunction(()=>ST.__submitting===false&&document.getElementById('formError')?.style.display==='block');
   const actual=await page.locator('#formError').innerText();
   assert.ok(actual.includes(message),`${bundleId}: expected ${message}; actual ${actual}; intercepted ${bundlePosts.length-prior}`);
  };
  await submit.click();
  if(bundleId==='P0-PREFLIGHT'){
   await expectFormError('找不到套組');
   assert.equal(bundlePosts.length,prior+1);
   assert.equal(await page.evaluate(id=>sessionStorage.getItem('2bl-p0-bundle-uncertain:'+JSON.stringify(['tuibile',id])),bundleId),null,'Explicit preflight rejection must release the persisted marker');
   await submit.click();
  }
  await expectFormError('勿重複報名或付款');
  const count=prior+(bundleId==='P0-PREFLIGHT'?2:1);
  assert.equal(bundlePosts.length,count);
  assert.deepEqual(bundlePosts.at(-1),{bundleId,sessionId:'SYNTHETIC-RENDER',dates:['2027-01-16']});
  assert.equal(await submit.textContent(),'送出報名');
  // The real form stays usable, but retrying the same bundle must not POST.
  await submit.click();
  await expectFormError('勿重複報名或付款');
  assert.equal(bundlePosts.length,count,'Ambiguous bundle response must block a repeat POST in this browser session');
 }
 assert.equal(bundlePosts.length,4);
 assert.deepEqual(readOnlyPosts,['listActivePhotoFrames'],'Only the exact bootstrap read-only POST fixture is allowed');
 // A real reload creates a fresh JS context but retains the same-tab sessionStorage.
 const markers=await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('2bl-p0-bundle-uncertain:')).sort().map(k=>[k,sessionStorage.getItem(k)]));
 assert.deepEqual(markers,['P0-LOSS','P0-PARTIAL','P0-PREFLIGHT'].map(id=>['2bl-p0-bundle-uncertain:'+JSON.stringify(['tuibile',id]),'pending']));
 await page.reload();
 await page.waitForFunction(()=>typeof renderDynFormFull==='function'&&typeof ST==='object');
 for(const bundleId of ['P0-LOSS','P0-PARTIAL','P0-PREFLIGHT']){
  await render({equipment:false,addons:false},false,bundleId);
  await page.locator('#dynForm #dp_0').check();
  await page.locator('#dynForm .bundleAddonChk').check();
  assert.equal(await page.evaluate(()=>ST.bundleAddon),bundleId);
  await page.locator('#submitBtn').click();
  await page.waitForFunction(()=>ST.__submitting===false&&document.getElementById('formError')?.style.display==='block');
  assert.match(await page.locator('#formError').innerText(),/勿重複報名或付款/);
  assert.equal(bundlePosts.length,4,'Reload must not send another bundle POST');
 }
 bundleFixture=false;
 assert.ok(readOnlyPosts.every(p=>p==='listActivePhotoFrames')&&readOnlyPosts.length<=2);
 assert.deepEqual(writes,[],'No write or unknown request allowed');
});
