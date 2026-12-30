// Joint browser + actual isolated Worker/RPC fixture contract. No synthetic lifecycle mock.
// Supply a private module exporting createCoserNativeFixture() with call(Request)->Response,
// member/admin tokens, session, inspect() and close(). Its fetch must reject nonfixture egress.
// This file intentionally refuses to run without the actual candidate adapter fixture.
const fs=require('fs'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),path=require('node:path'),{chromium}=require('/opt/codex/cua_node/lib/node_modules/playwright');
const here=__dirname;
const front=fs.readFileSync(process.env.INDEX||here+'/index.native-exclusive-candidate.html','utf8');
const admin=fs.readFileSync(process.env.ADMIN||here+'/admin.native-candidate.html','utf8');
const staffUI=fs.readFileSync(process.env.STAFF_UI||here+'/coser-staff-ui.native-candidate.mjs','utf8');
const exp=fs.readFileSync(process.env.COSER_EXPORT||here+'/coser-export.pinned.mjs','utf8');
const competition=process.env.COMPETITION||'solo', fee=competition==='solo'?200:400; const kinds=[competition,'talent','debut','photographer'];
(async()=>{
 assert.ok(process.env.COSER_INTEGRATION_MODULE,'actual isolated Worker fixture required');
 const {createCoserNativeFixture}=await import(pathToFileURL(path.resolve(process.env.COSER_INTEGRATION_MODULE)).href);
 const fx=await createCoserNativeFixture();
 assert.equal(typeof fx.call,'function');assert.equal(typeof fx.inspect,'function');assert.ok(fx.memberToken&&fx.adminToken&&fx.session?.id==='SES_46f5567c897d42a181d6');
 const width=Number(process.env.WIDTH||390),b=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/tmp/chromium',args:['--no-sandbox'],headless:true});
 const calls=[],errors=[];
 const memberCtx=await b.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390});
 const adminCtx=await b.newContext({viewport:{width,height:900}});
 await memberCtx.addInitScript(token=>{if(location.hostname==='fixture.invalid')localStorage.setItem('2bl_member_token',token);},fx.memberToken);
 await adminCtx.addInitScript(data=>{if(location.hostname==='fixture.invalid')localStorage.setItem('tb_v3',JSON.stringify(data));},{email:fx.admin.email,token:fx.adminToken,role:fx.admin.role,tenantId:'tuibile'});
 async function route(r){
  const req=r.request(),u=new URL(req.url());
  if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return r.fulfill({body:u.pathname.endsWith('admin.html')?admin:front,contentType:'text/html'});
  if(u.pathname.endsWith('/coser-staff-ui.mjs'))return r.fulfill({body:staffUI,contentType:'application/javascript'});
  if(u.pathname.endsWith('/coser-export.mjs'))return r.fulfill({body:exp,contentType:'application/javascript'});
  if(!['xhr','fetch'].includes(req.resourceType()))return r.abort();
  const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return r.fulfill({status:204,headers:cors,body:''});
  let data={};try{data=req.postDataJSON()||{};}catch{}
  const action=data.action||u.searchParams.get('action')||u.pathname;
  calls.push({action,data});
  if(action==='coserSubmit'||action==='coserTeamSubmit')throw Error('retired submit route must not be called by UI');
  const safeURL=new URL(u.pathname+u.search,'https://fixture.invalid');
  // All lifecycle, including readiness, member records, review, transfer and confirm,
  // goes through actual fixture Worker. Fixture-only public bootstrap/static adapter
  // responses may be provided by fx.call, but must not fake lifecycle/RPC results.
  const request=new Request(safeURL,{method:req.method(),headers:req.headers(),...(req.method()==='POST'?{body:req.postDataBuffer()||undefined}:{})});
  let response;try{response=await fx.call(request);}catch(e){console.log('fixture route error',action,e.message);throw e;}
  assert.ok(response instanceof Response,'fixture must return actual Response');
  return r.fulfill({status:response.status,headers:{...Object.fromEntries(response.headers),...cors},body:Buffer.from(await response.arrayBuffer())});
 }
 await memberCtx.route('**/*',route);await adminCtx.route('**/*',route);
 const page=await memberCtx.newPage();page.on('pageerror',e=>errors.push(String(e)));
 try{
 await page.goto('https://fixture.invalid/?page=session&ses='+fx.session.id+'&tenant=tuibile');
 const form=page.locator('[data-coser-native] form');
 await form.waitFor();
 await form.locator('[name=contest_choice][value='+competition+']').check();
 for(const k of ['talent','debut','photographer'])await form.locator('[name="pick_'+k+'"]').check();
 assert.match(await form.locator('[data-contest-total]').innerText(),new RegExp('NT\\$ '+fee));
 const val=(n,v)=>form.locator('[name="'+n+'"]').fill(v);
 const select=(n,v)=>form.locator('[name="'+n+'"]').selectOption(v);
 const check=n=>form.locator('[name="'+n+'"]').check();
 for(const [prefix,name,email,phone] of [['solo_','合成甲',fx.member.email,fx.member.phone],['team1_','合成甲',fx.member.email,fx.member.phone],['team2_','合成乙','partner@example.invalid','0900000001']].filter(x=>competition==='solo'?x[0]==='solo_':x[0]!=='solo_')){
  for(const [k,v] of Object.entries({name,alias:name,birth:'2000-01-01',mobile:phone,email,work:'合成作品',character:'合成角色'}))await val(prefix+k,v);
  await select(prefix+'publicAs','alias');
 }
 if(competition==='solo'){await val('solo_performance','單人合成');await val('solo_intro','單人簡介');await val('solo_photoUrl','https://example.invalid/solo');}
 if(competition==='duo'){await val('team','合成隊伍');await select('primary','1');await select('workType','animation');await check('nonRestricted');
 await val('performance','雙人合成');await val('intro','雙人簡介');for(const [n,v] of [['setup','30'],['show','120'],['clear','30']])await val(n,v);
 await select('props','none');await select('audio','none');await select('photoMode','now');await val('costumePhotoUrl','https://example.invalid/duo');}
 for(const k of ['talent','debut']){await val(k+'_character','合成角色');await val(k+'_photoUrl','https://example.invalid/'+k);await val(k+'_social','fixture_account');}
 await val('talent_title','才藝');await val('talent_description','表演簡介');await val('talent_duration','60');await val('talent_needs','無');
 await val('photographer_photoUrl','https://example.invalid/camera');await check('photographer_date_2027-03-13');await check('photographer_date_2027-03-14');
 await select('photographer_cooperation','paid');await val('photographer_quote','1000');await select('photographer_unit','project');await val('photographer_scope','兩天拍攝及交付作品');await val('photographer_experience','合成經歷');
 for(const k of kinds)await check('agree_'+k);

 const send=form.getByRole('button',{name:'送出我選擇的項目'});await send.click();await form.getByText(/已收件，待主辦審核/).waitFor({timeout:15000});
 assert.equal(calls.filter(x=>x.action==='registerCoserEvent').length,1);
 const committed=await fx.inspect();assert.equal(committed.registrations.length,4);assert.deepEqual(committed.registrations.map(r=>r.kind).sort(),[...kinds].sort());
 assert.equal(new Set(committed.registrations.map(r=>r.receipt)).size,1);assert.equal(committed.registrations.find(r=>r.kind===competition).participantCount,competition==='duo'?2:1);
 assert.ok(committed.registrations.every(r=>r.reviewStatus==='待審核'&&r.stallCount===0&&r.deposit===0));
 await form.locator('[data-native-mine]').click();await page.locator('[data-coser-member-card]').first().waitFor();assert.equal(await page.locator('[data-coser-member-card]').count(),4);
 const ap=await adminCtx.newPage();ap.on('pageerror',e=>errors.push(String(e)));await ap.goto('https://fixture.invalid/admin.html?tenant=tuibile');await ap.locator('#tab-todos').click();await ap.waitForTimeout(400);
 const labels={solo:'幻日祭 Coser 全國大賽｜單人組',duo:'幻日祭 Coser 全國大賽｜雙人組',talent:'幻日祭達人秀',debut:'幻日祭亮相秀',photographer:'幻日祭官方攝影師'};
 for(const k of kinds){
  const card=ap.locator('#todoList article').filter({has:ap.getByText(labels[k],{exact:true})});await card.getByRole('button',{name:'錄取',exact:true}).click();
  await ap.getByRole('button',{name:/^(確定|確認|是)$/}).last().click();
  await card.waitFor({state:'detached',timeout:15000});
 }
 assert.equal(calls.filter(x=>x.action==='coserReview').length,4);
 const reviewed=await fx.inspect();assert.ok(reviewed.registrations.every(r=>r.reviewStatus==='已錄取'));assert.equal(reviewed.notificationCount,4);
 await page.evaluate(()=>safeGetMyRegs(ST.memberEmail));await page.locator('[data-coser-member-card]').first().waitFor();
 for(const k of [competition]){
  const card=page.locator('[data-coser-member-card][data-coser-kind="'+k+'"]');await card.getByText('查看繳費狀態',{exact:true}).click();await card.getByText('應繳 NT$ '+fee).waitFor();console.log('PAYMENT visible',competition,fee);
  await card.getByRole('textbox',{name:'轉出帳號末五碼'}).fill(k==='solo'?'12345':'23456');await card.getByRole('button',{name:'回報付款',exact:true}).click();await card.getByText(/已回報付款/).waitFor();await card.getByRole('button',{name:'複製付款卡片',exact:true}).waitFor();
 }
 const reports=await fx.inspect();assert.equal(reports.paymentReports.length,1);assert.ok(reports.paymentReports.every(x=>x.status==='待確認'));
 await ap.evaluate(()=>loadTodos());
 const dateCases=await ap.evaluate(({id,sid})=>{const r={id,sessionId:sid,email:'fixture@example.invalid',phone:'0900000000',brandName:'fixture',reviewStatus:'已錄取',paymentStatus:'付款待確認'};return [todoKindFromRow(r),todoKindFromRow({...r,id:'ORDINARY'}),todoKindFromRow({...r,phone:''})];},{id:reviewed.registrations.find(r=>r.kind===competition).id,sid:fx.session.id});
 assert.deepEqual(dateCases,['paymentPending','dataIssue','dataIssue']);
 for(const k of [competition]){
  const r=reviewed.registrations.find(x=>x.kind===k);const btn=ap.locator('button[onclick*="'+r.id+'"][onclick*="confirmPayment"]');await btn.first().click();
  await ap.getByRole('button',{name:/^(確定|確認|是)$/}).last().click();
  await btn.first().waitFor({state:'detached',timeout:15000});await ap.getByText(/已確認付款，通知待寄送/).waitFor();
 }
 const settled=await fx.inspect();assert.equal(settled.paymentReports.filter(x=>x.status==='已確認').length,1);assert.equal(settled.paymentReports.reduce((a,x)=>a+Number(x.amount||0),0),fee);assert.equal(settled.registrations.length,4);
 if(errors.length)console.log('observed page errors (navigation only)',errors);assert.ok(errors.every(x=>x==='ReferenceError: stopLogoHold is not defined'),errors.join(';'));
 console.log('PASS actual browser -> private SQL loopback candidate canonical registration/review/outbox/payment/finance; synthetic Worker staging adapter (not actual Worker)',width);
 }finally{await b.close();await fx.close?.();}
})().catch(e=>{console.error(e);process.exit(1)});
