const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const admin=fs.readFileSync('admin.html','utf8'),staff=fs.readFileSync('coser-staff-ui.mjs','utf8'),exp=fs.readFileSync('coser-export.mjs','utf8');
const sid='SES_46f5567c897d42a181d6',roles=['solo','duo','talent','debut','photographer'],title='幻日祭活動規範合約｜261231-1';
const session={id:sid,type:'活動報名',name:'合成幻日祭',venue:'合成場地',status:'報名中',registrationOpen:true,limit:100,dates:[{date:'2027-03-13',start:'14:00',end:'20:00'},{date:'2027-03-14',start:'14:00',end:'20:00'}],modules:{coserTeamOnce:true}};
const auth={role:'organizer_owner',allowedSessionIds:[sid],capabilities:{canManageRegistrations:true,canManageTenantSettings:true,canManageOnsite:true}};
const copy=x=>JSON.parse(JSON.stringify(x));
(async()=>{for(const width of [390,1280])for(const mode of ['valid','mismatch']){
 const browser=await chromium.launch({headless:true}),ctx=await browser.newContext({viewport:{width,height:950},serviceWorkers:'block'}),p=await ctx.newPage();p.setDefaultTimeout(10000);
 const body='共同原文第一條。\r\n共同原文第二條。  ',suffix='\r\n\r\n【'+title+'】\r\n'+body;
 const baseIntro=Object.fromEntries(roles.map(k=>[k,'合成 '+k+' 專屬規則\r\n原始第二行  ']));const feeLine={solo:'【費用】NT$200／人，錄取後再依報名紀錄繳費。單人組與雙人組擇一報名。',duo:'【費用】NT$400／組，錄取後再依同一筆報名紀錄繳費。單人組與雙人組擇一報名。',debut:'【亮相秀｜免費，非競賽】',talent:'【達人秀｜免費，採報名審核】'};const intros=Object.fromEntries(roles.map(k=>[k,(feeLine[k]?feeLine[k]+'\r\n':'')+baseIntro[k]]));
 let config={ok:true,revision:'r0',accepting:true,startAt:null,endAt:null,competitionFees:{solo:200,duo:400},options:{}};
 for(const k of roles)config.options[k]={accepting:true,capacity:10,rule:intros[k]+suffix+(mode==='mismatch'&&k==='debut'?'破壞一致性標記':''),displayName:'合成'+k,...(k==='photographer'?{availableDates:['2027-03-13','2027-03-14']}:{})};
 const mk=(n,availability,status='pending',modern=true)=>{const receipt='00000000-0000-4000-8000-'+String(n).padStart(12,'0');return {kind:'photographer',receipt,registrationId:'REG-COSER-'+receipt.replaceAll('-','')+'-photographer',availability,status,summary:'合成攝影'+n,...(modern?{photographerRegistrationMode:'attendance-registration',badgePhotoProvided:true}:{experience:'歷史內容'})};};const rows=mode==='valid'?[mk(1,['2027-03-13','2027-03-14'],'accepted'),mk(2,['2027-03-13']),mk(3,['2027-03-14'],'cancelled'),mk(4,['2027-03-14'],'accepted',false)]:[mk(4,['2027-03-14'],'accepted',false)];const orig=copy(config),saves=[],errors=[],photoReads=[];p.on('pageerror',e=>errors.push(String(e)));
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.hostname==='fixture.invalid'&&u.pathname.endsWith('/admin.html'))return route.fulfill({body:admin,contentType:'text/html'});
  if(u.pathname.endsWith('/coser-staff-ui.mjs'))return route.fulfill({body:staff,contentType:'application/javascript'});
  if(u.pathname.endsWith('/coser-export.mjs'))return route.fulfill({body:exp,contentType:'application/javascript'});
  if(!['fetch','xhr'].includes(req.resourceType()))return route.abort();
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};if(req.method()==='OPTIONS')return route.fulfill({headers});
  let data={};try{data=req.postDataJSON()||{}}catch{}const action=data.action||u.searchParams.get('action');
  if(action==='coserReviewPhoto'){photoReads.push(data);assert.equal(data.token,'fixture.owner.token');assert.equal(data.sessionId,sid);assert.equal(data.kind,'photographer');if(photoReads.length===2)return route.fulfill({headers,contentType:'application/json',body:JSON.stringify({ok:true,externalPhotoUrl:'https://example.test/forbidden'})});return route.fulfill({headers,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1cAAAAASUVORK5CYII=','base64')});}
  let out={getSession:session,getSessionDashboard:[session],getEventsAdmin:[],getAgreementTemplate:[],getPaymentProfiles:[],coserOrganizerSettings:config,coserAdminRoster:{ok:true,entries:rows},getSessionRegistrations:rows.map(x=>({id:x.registrationId,sessionId:sid,reviewStatus:x.status==='pending'?'待審核':'已錄取'})),agreementSigningAdminAvailability:{ok:true,coserNativeAttendanceAvailable:false},opsDashboard:{}}[action]??[];
  if(action==='coserOrganizerSaveSettings'){
   assert.equal(data.token,'fixture.owner.token');assert.equal(data.sessionId,sid);assert.equal(data.revision,config.revision);saves.push(copy(data));
   config={ok:true,revision:'r'+saves.length,accepting:data.accepting,startAt:data.startAt,endAt:data.endAt,competitionFees:data.competitionFees,options:Object.fromEntries(roles.map(k=>[k,{...config.options[k],...data.options[k]}]))};out=config;
  }else if(/save|update|delete|send|register/i.test(action||''))throw Error('Forbidden unrelated mutation '+action);
  return route.fulfill({headers,contentType:'application/json',body:JSON.stringify(out)});
 });
 try{
  await p.goto('https://fixture.invalid/admin.html?tenant=tuibile',{waitUntil:'domcontentloaded'});
  await p.evaluate(({session,auth})=>{AdminState.role=auth.role;AdminState.tenantId='tuibile';AdminState.email='fixture-owner@example.test';AdminState.token='fixture.owner.token';AdminState.authorization=auth;AdminState.sessions=[session];document.getElementById('loginPage').classList.add('hidden');document.getElementById('adminPage').classList.remove('hidden');},{session,auth});
  await p.locator('#tab-sessions').click();
  await p.locator('#session-'+sid).getByRole('button',{name:'場次設定',exact:true}).click();
  const host=p.locator('#coserSessionSettingsPanel');await host.getByRole('button',{name:'儲存報名項目設定'}).waitFor().catch(async e=>{console.log('DEBUG',await host.count(),(await p.locator('#panelBody').innerText()).slice(-2400),errors);throw e});
  assert.deepEqual(await host.locator('fieldset[data-coser-option]').evaluateAll(x=>x.map(y=>y.dataset.coserOption)),['debut','talent','solo','duo','photographer']);assert.equal(await host.getByText('全國賽報名費',{exact:true}).count(),0);assert.equal(await host.locator('[data-coser-fee-kind]').count(),2);for(const [k,amount] of [['solo','200'],['duo','400']]){const group=host.locator('[data-coser-option='+k+']');assert.equal(await group.locator('[data-coser-fee-kind='+k+']').inputValue(),amount);assert.equal(await group.locator('[data-coser-fee-kind='+k+']').isEnabled(),true);}for(const k of ['debut','talent','photographer']){const group=host.locator('[data-coser-option='+k+']');assert.equal(await group.locator('[data-coser-fee-kind]').count(),0);assert.match(await group.locator('[data-coser-free-kind='+k+']').textContent(),/免費/);}const save=()=>host.getByRole('button',{name:'儲存報名項目設定'}).click();
  const result=()=>host.getByText('報名設定已儲存。',{exact:true}).waitFor();
  if(mode==='valid'){
   const common=host.locator('[data-coser-shared-agreement]');assert.equal(await common.count(),1);await common.locator('summary').click();assert.equal(await common.locator('pre').textContent(),body);
   for(const k of roles){const t=host.locator('[data-coser-rule-intro='+k+']');assert.equal(await t.inputValue(),(k==='debut'?'【亮相秀｜非競賽】\n':k==='talent'?'【達人秀｜採報名審核】\n':'')+baseIntro[k].replaceAll('\r\n','\n'));assert.doesNotMatch(await t.inputValue(),/NT\$200|NT\$400|免費，/);assert.equal(await t.evaluate(x=>x.readOnly),true);}
   assert.equal(await host.locator('[data-coser-rule-original]').count(),0);
   await save();await result();assert.equal(saves.length,1);
   for(const k of roles)assert.equal(saves[0].options[k].rule,orig.options[k].rule,'exact no-op '+k);
   assert.match(await host.innerText(),/規則與合約須同步更新版本，請由系統管理員協助/);
   const solo=host.locator('[data-coser-fee-kind=solo]'),duo=host.locator('[data-coser-fee-kind=duo]');await solo.fill('0');await duo.fill('550');await save();await result();assert.equal(saves.length,2);assert.deepEqual(saves[1].competitionFees,{solo:0,duo:550});assert.equal(await solo.inputValue(),'0');assert.equal(await duo.inputValue(),'550');assert.doesNotMatch(await host.locator('[data-coser-rule-intro=solo]').inputValue(),/NT\$200/);assert.doesNotMatch(await host.locator('[data-coser-rule-intro=duo]').inputValue(),/NT\$400/);
   for(const k of roles){assert.equal(saves[1].options[k].rule,orig.options[k].rule,'exact unchanged '+k);assert.equal(saves[1].options[k].displayName,orig.options[k].displayName);}
   await host.locator('[data-coser-rule-intro=solo]').evaluate(x=>x.value='試圖覆蓋');
   await save();await host.getByText(/規則與合約須同步更新版本，請由系統管理員協助/).last().waitFor();assert.equal(saves.length,2);

  }else{
   assert.equal(await host.locator('[data-coser-shared-agreement]').count(),0);assert.match(await host.innerText(),/共同合約未能確認為完全一致/);
   for(const k of roles){const t=host.locator('[data-coser-rule-original='+k+']');assert.equal(await t.inputValue(),orig.options[k].rule.replaceAll('\r\n','\n'));assert.equal(await t.evaluate(x=>x.readOnly),true);}
   await save();await result();assert.equal(saves.length,1);for(const k of roles)assert.equal(saves[0].options[k].rule,orig.options[k].rule);
  }
  assert.deepEqual(saves[0].competitionFees,orig.competitionFees);for(const k of roles){assert.equal(saves[0].options[k].accepting,orig.options[k].accepting);assert.equal(saves[0].options[k].capacity,orig.options[k].capacity);assert.equal(saves[0].options[k].displayName,orig.options[k].displayName);}
  assert.deepEqual(saves[0].options.photographer.availableDates,orig.options.photographer.availableDates);
  await p.evaluate(()=>closeAllPanels());await p.locator('#tab-sessions').click();await p.locator('button').filter({has:p.locator('#coserReceiptCount')}).click();const stats=p.locator('[data-coser-photo-stats]');await stats.waitFor();await p.getByText(mode==='valid'?'攝影預計到場｜3/13 2 人｜3/14 1 人｜整場不重複 2 人':'攝影預計到場｜3/13 0 人｜3/14 0 人｜整場不重複 0 人',{exact:true}).waitFor();assert.equal(await p.locator('[data-coser-photo-history-stats]').innerText(),'攝影歷史紀錄 1 筆（不列入預計到場人數）');const total=stats.locator('xpath=preceding-sibling::p[1]');assert.doesNotMatch(await total.innerText(),/攝影參加登記|攝影歷史紀錄/);assert.match(await total.innerText(),/幻日祭亮相秀 0 筆/);if(mode==='valid'){const cards=p.locator('article[data-coser-kind=photographer]');assert.equal(await cards.count(),4);assert.equal(await cards.filter({hasText:'攝影參加日期登記'}).count(),3);for(const card of await cards.filter({hasText:'攝影參加日期登記'}).all())assert.doesNotMatch(await card.innerText(),/官方攝影|應徵|作品集|報價|出勤|歷史附件/);const current=cards.filter({hasText:'攝影參加日期登記'}).first();await current.getByRole('button',{name:'查看製證用本人照片'}).click();await current.locator('img').waitFor();assert.match(await current.locator('img').getAttribute('src'),/^blob:/);assert.equal(photoReads.length,1);await current.getByRole('button',{name:'關閉攝影證照片'}).click();assert.equal(await current.locator('img').count(),0);await current.getByRole('button',{name:'查看製證用本人照片'}).click();await p.getByText('攝影證照片必須由私密附件讀取',{exact:true}).waitFor();assert.equal(photoReads.length,2);assert.equal(await current.locator('a[href="https://example.test/forbidden"]').count(),0);}assert.ok(errors.every(x=>/stopLogoHold/.test(x)),errors.join(';'));console.log('PASS actual staff stats label and settings',width,mode,'exact no-op raw CRLF+spaces, role-specific editable fees changed to 0/550 preserved raw rules, override denied, readonly mismatch; synthetic only');
 }finally{await browser.close();}
}})().catch(e=>{console.error(e);process.exit(1)});
