import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
// Caller owns actual Worker VM and durable synthetic DB. This file never uses a network route or creates canned domain responses.
export async function createOperatorE2E({worker,env,admin,staff,tenant='tuibile',assetsPath,applications,width=390,waits=[],authorization,ownerSessions,reportPayments,call:givenCall,browser:givenBrowser}){
 const ids=new Set(applications.map(a=>a.registrationId));
 assert.equal(ids.size,applications.length);assert.ok(applications.length>=2,'need two distinct actual synthetic registrations');
 assert.ok(admin&&staff?.email&&assetsPath);assert.ok(applications.every(a=>a.registrationId&&a.sessionId&&a.day));
 const auth=authorization||{role:'organizer_owner',tenantId:tenant,allowedSessionIds:null,capabilities:{canManageRegistrations:true,canManageOnsite:true,canManageTenantSettings:true,canManageFinance:true}};
 const call=givenCall||((url,init)=>worker.fetch(new Request(url,init),env,{waitUntil:p=>waits.push(p)}));
 const browser=givenBrowser||await chromium.launch({headless:true,channel:'chrome'});
 const ctx=await browser.newContext({viewport:{width,height:850},acceptDownloads:true,serviceWorkers:'block'});
 const results=[],traffic=[],failures=[];
 const allowedAssets=new Set(['admin.html','onsite.html','attendance-roster.mjs','coser-staff-ui.mjs','coser-export.mjs','submission-review-ui.mjs','agreement-proof-view.mjs']);
 function unwrap(j){return j.data!==undefined?j.data:j}
 async function direct(action,extra={},method='GET'){
  const body={action,tenant,email:staff.email,token:admin,...extra};
  const url=new URL('https://fixture.invalid/?action='+encodeURIComponent(action));
  if(method==='GET')for(const [k,v] of Object.entries(body))url.searchParams.set(k,String(v));
  const resp=await call(url.href,{method,headers:{origin:'https://2b-love.com','content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
  const raw=await resp.json();assert.ok(resp.ok&&!raw.error&&raw.ok!==false,action+' actual Worker: '+String(raw.error||raw.message||resp.status));return unwrap(raw);
 }
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),name=u.pathname.split('/').pop();
  if(u.hostname==='2b-love.com'&&allowedAssets.has(name)){
   const file=path.join(assetsPath,name);if(!fs.existsSync(file))return route.abort();
   return route.fulfill({contentType:name.endsWith('.html')?'text/html; charset=utf-8':'text/javascript; charset=utf-8',body:fs.readFileSync(file)});
  }
  if(!u.hostname.endsWith('.workers.dev')&&u.hostname!=='fixture.invalid'&&u.pathname!=='/s/api')return route.abort();
  const method=req.method();const cors={'access-control-allow-origin':'https://2b-love.com','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(method==='OPTIONS')return route.fulfill({headers:cors,body:''});
  const body=method==='POST'?req.postDataJSON():Object.fromEntries(u.searchParams),action=body.action||u.searchParams.get('action');
  assert.ok(['GET','POST'].includes(method));assert.ok(action,'non-action API request');
  if(['approveReg','confirmPayment','onsiteMark','checkin','coserNativeMarkArrival','coserAssignDate'].includes(action))assert.ok(ids.has(body.registrationId||body.regId)||action==='coserAssignDate','mutation outside shared synthetic registration IDs');
  const local=new URL(u.pathname+u.search,'https://fixture.invalid');
  try{
   const resp=await call(local.href,{method,headers:{origin:'https://2b-love.com','content-type':'application/json'},...(method==='POST'?{body:req.postData()}:{} )});
   const bytes=await resp.text();let j;try{j=JSON.parse(bytes)}catch{}
   traffic.push({action,status:resp.status,ok:resp.ok&&!j?.error&&j?.ok!==false,id:body.regId||body.registrationId||null});
   return route.fulfill({status:resp.status,headers:{...cors,'content-type':resp.headers.get('content-type')||'application/json'},body:bytes});
  }catch(e){failures.push(action+': '+e.message);return route.fulfill({status:500,headers:cors,json:{error:'isolated actual fixture unavailable'}});}
 });
 await ctx.addInitScript(()=>{window.print=()=>{document.documentElement.dataset.fixturePrint='1'};window.focus=()=>{};});
 const p=await ctx.newPage();p.setDefaultTimeout(18000);
 p.on('dialog',async d=>{await d.dismiss();failures.push('unexpected native modal: '+d.type());});
 await p.goto('https://2b-love.com/admin.html',{waitUntil:'domcontentloaded'});
 const sessions=ownerSessions||await direct('getSessionDashboard');
 assert.ok(Array.isArray(sessions)&&applications.every(a=>sessions.some(s=>(s.id||s.sessionId)===a.sessionId)),'exact session metadata missing');
 // Real owner token and real sessions are bootstrapped solely to avoid external OAuth in isolated browser.
 await p.evaluate(({tenant,admin,staff,auth,sessions})=>{
  AdminState.tenantId=tenant;AdminState.email=staff.email;AdminState.token=admin;AdminState.role=auth.role;AdminState.authorization=auth;AdminState.sessions=sessions;
  document.getElementById('loginPage').classList.add('hidden');document.getElementById('adminPage').classList.remove('hidden');
 },{tenant,admin,staff,auth,sessions});
 const confirm=async()=>{const b=p.locator('#uiConfirmOverlay').getByRole('button',{name:'確定',exact:true});await b.waitFor();await b.click();};
 const visible=async(l)=>{await l.waitFor({state:'visible'});assert.equal(await l.isEnabled(),true);};
 const waitAction=async(action,a,n=1)=>{for(let i=0;i<100;i++){const t=traffic.filter(x=>x.action===action&&(a?x.id===a.registrationId:true));if(t.length>=n){assert.equal(t.at(-1).ok,true,action+' returned '+t.at(-1).status);return;}await p.waitForTimeout(100);}throw Error('No actual Worker response '+action);};
 const todoCard=a=>p.locator('#todoList article').filter({has:p.locator('button[onclick*="'+a.registrationId+'"]')});
 async function gotoTodo(){await p.getByRole('button',{name:'待辦',exact:true}).click();await p.locator('#todoList').waitFor();}
 async function approveAll(){
  await gotoTodo();
  for(const a of applications){
   assert.ok(!['solo','duo','talent','debut','photographer'].includes(a.kind),'use separate Coser path, generic hook cannot fake it');
   const card=todoCard(a),btn=card.getByRole('button',{name:'錄取',exact:true});await visible(btn);
   assert.equal(await card.getByRole('button',{name:/查看簽署進度/}).count(),0);
   await btn.click();await waitAction('approveReg',a);await btn.waitFor({state:'detached'});
   results.push({phase:'admin-review',registrationId:a.registrationId,passed:true});
  }
  return results;
 }
 async function confirmAllAndCheckin(){
  // Caller must exercise actual member-side transfer reporting between approveAll and this function.
  if(reportPayments)await reportPayments();
  await p.getByRole('button',{name:'重新整理',exact:true}).filter({visible:true}).first().click().catch(()=>gotoTodo());
  for(const a of applications){
   const card=todoCard(a),btn=card.getByRole('button',{name:'確認付款',exact:true});await visible(btn);
   await card.getByText('付款待確認',{exact:true}).first().waitFor();
   await btn.click();await confirm();await waitAction('confirmPayment',a);
   results.push({phase:'admin-finance-confirm',registrationId:a.registrationId,passed:true});
  }
  // Actual registration readback must independently agree with the same IDs and financial values.
  for(const a of applications){
   const rows=await direct('getSessionRegistrations',{sessionId:a.sessionId,filter:'all'});
   const r=rows.find(x=>(x.id||x.registrationId||x.regId)===a.registrationId);
   assert.ok(r,'same registration missing after confirm');assert.match(String(r.reviewStatus||r.status),/錄取/);assert.match(String(r.paymentStatus||r.payStatus),/已繳費|已付款|免費/);
   if(Number.isFinite(a.fee))assert.equal(Number(r.amount??r.totalAmount??r.receivableAmount),a.fee,'actual amount does not equal checkout total');
  }
  // Print exact real roster via actual admin session card. Browser printing is intercepted locally only.
  await p.getByRole('button',{name:'場次',exact:true}).click();
  for(const a of applications){
   const card=p.locator('[id="session-'+a.sessionId+'"]');const print=card.getByRole('button',{name:'列印簽到表',exact:true});await visible(print);
   const pop=ctx.waitForEvent('page');await print.click();
   const dialog=p.getByRole('dialog',{name:'選擇簽到日期'});
   if(await dialog.isVisible().catch(()=>false)){
    const button=dialog.getByRole('button',{name:new RegExp(a.day.replace(/^\\d{4}-/,''))});if(await button.count())await button.first().click();else{const select=dialog.locator('select');await select.selectOption(a.day);await dialog.getByRole('button',{name:/列印|確認/}).click();}
   }
   const sheet=await pop;await sheet.locator('h1').getByText('活動報到簽到表').waitFor({timeout:18000});
   assert.ok((await sheet.locator('td.group-id').allTextContents()).some(s=>s.includes(a.registrationId)||s.includes(String(a.registrationNumber||'__none__'))),'same registration not on actual print');
   assert.ok((await sheet.locator('body').innerText()).includes(a.day));assert.ok((await sheet.locator('td.sign').allTextContents()).every(s=>!s.trim()));
   results.push({phase:'admin-compact-roster',registrationId:a.registrationId,passed:true});await sheet.close();
  }
  const onsite=await ctx.newPage();onsite.setDefaultTimeout(18000);
  await ctx.addInitScript(({admin,staff})=>{localStorage.setItem('2bl_onsite_admin_token',admin);localStorage.setItem('2bl_onsite_email',staff.email);sessionStorage.setItem('2bl_onsite_operator','合成測試人員');},{admin,staff});
  await onsite.goto('https://2b-love.com/onsite.html',{waitUntil:'domcontentloaded'});
  for(const a of applications){
   const day=onsite.locator('.session-day-btn[onclick*="'+a.sessionId+'"][onclick*="'+a.day+'"]');
   if(await day.count()===0&&await onsite.locator('#regsView').isVisible())await onsite.locator('#backBtn').click();
   await visible(day);await day.click();
   const btn=onsite.locator('button[onclick="mark(\''+a.registrationId+'\',\'checkin\')"]:visible').first();await visible(btn);
   await btn.click();await waitAction('onsiteMark',a);
   const reg=onsite.locator('div.reg').filter({has:onsite.locator('[onclick*="'+a.registrationId+'"]')});await reg.getByRole('button',{name:'已報到',exact:true}).first().waitFor();
   const rows=await direct('onsiteRegs',{sessionId:a.sessionId,activityDate:a.day});const r=rows.find(x=>(x.id||x.registrationId)===a.registrationId);assert.ok(r&&String(r.checkin||r.checkinStatus).includes('已報到'),'same actual onsite status not confirmed');
   results.push({phase:'onsite-real-click',registrationId:a.registrationId,passed:true});
   if(await onsite.locator('#backBtn').isVisible())await onsite.locator('#backBtn').click();
  }
  return {results,traffic:traffic.map(({action,status,ok})=>({action,status,ok})),failures};
 }
 return {approveAll,confirmAllAndCheckin,close:async()=>{await ctx.close();if(!givenBrowser)await browser.close();},results,traffic};
}
