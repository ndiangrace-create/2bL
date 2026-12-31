const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('/opt/codex/cua_node/lib/node_modules/playwright');
const html=fs.readFileSync(process.env.INDEX||__dirname+'/index.native-dates-candidate.html','utf8');
const fixture={id:'SES_46f5567c897d42a181d6',type:'活動報名',name:'合成幻日祭',venue:'合成場地',description:'合成說明',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:300}],fee:300,deposit:0};
const competition=process.env.COMPETITION||'solo', kinds=[competition,'talent','debut','photographer'];
const rid='00000000-0000-4000-8000-000000000001',id=k=>'REG-COSER-'+rid.replaceAll('-','')+'-'+k;
const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:false,dateAvailability:true},competitionPricing:{active:true,revision:'price-test',duo:400,solo:200}};
for(const k of ['solo','duo','talent','debut','photographer'])cfg[k]={open:true,rule:'說明 '+k+'\n\n【幻日祭活動規範合約｜261230-2】\n合成共用合約',version:k+'-backend-v2',availableDates:['2027-03-13','2027-03-14']};
cfg.solo.rule=cfg.solo.rule.replace('說明 solo','說明 solo\n【費用】NT$200／人，錄取後再依報名紀錄繳費。單人組與雙人組擇一報名。');cfg.duo.rule=cfg.duo.rule.replace('說明 duo','說明 duo\n【費用】NT$400／組，錄取後再依同一筆報名紀錄繳費。單人組與雙人組擇一報名。');
const capacityDeclaration={version:'capacity-v1-20261231',text:'本人已滿18歲，或具有合法代表／簽署權限，並由本人完成本次簽署。'};const proofDeclaration={...capacityDeclaration,declaredAt:'2027-01-01T00:00:00Z',basis:'self-declaration'};
const member={id:'synthetic',email:'synthetic@example.invalid',phone:'0900000000',name:'合成帳戶',brand:'合成品牌'};
(async()=>{
 const width=Number(process.env.WIDTH||390),browser=await chromium.launch({executablePath:await require('../sig_rebase_food_qa/node_modules/@sparticuz/chromium').executablePath(),args:require('../sig_rebase_food_qa/node_modules/@sparticuz/chromium').args,headless:true}),ctx=await browser.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390});
 if(process.env.GUEST!=='1')await ctx.addInitScript(()=>{if(location.hostname==='fixture.invalid')localStorage.setItem('2bl_member_token','synthetic-fixture-token')});
 const page=await ctx.newPage(),requests=[],submissions=[],errors=[];let receipts=[],native=[],malformed=true,creationEnabled=true;const proofStates=new Map(),confirmed=new Set(),signingCalls=[];const role=k=>k==='duo'?'duo-1':k;const desc=k=>({registrationId:id(k),agreementSigningAvailable:true,agreementSigningRole:role(k),agreementSigningState:'unsigned',electronicAllowed:k!=='talent'&&k!=='photographer',requiresGuardian:k==='talent',paperRequiredReason:k==='talent'?'guardian':k==='photographer'?'identity-unverified':null});
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return route.fulfill({body:html,contentType:'text/html'});
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return route.fulfill({headers,body:''});
  let data={};try{data=req.postDataJSON()||{};}catch{}
  const action=data.action||u.searchParams.get('action');requests.push(action);
  let out={agreementSigningCapabilities:{ok:true,agreementSigningMineEnabled:true,agreementSigningNativeEnabled:true,agreementSigningNativeBundleEnabled:true,agreementSigningSubmissionHoldCoserEnabled:creationEnabled,agreementSigningSubmissionHoldNativeEnabled:false,agreementSigningSubmissionHoldBundleEnabled:false},frontBootstrap:{tenant:{name:'測試'},events:[],sessions:[fixture],announcements:[]},getSession:fixture,getSessionAgreement:{agreementRequired:false},getBundlesPublic:[],memberSession:{member},getMyRegs:native,memberNotifications:[],coserSettings:cfg,coserMine:{entries:receipts}}[action]||[];
  if(action==='coserSubmit'||action==='coserTeamSubmit')throw Error('retired submit must never be used');
  if(action==='registerCoserEvent'){
   submissions.push(data);
   if(malformed){out={ok:true,receipt:rid,registrations:[{kind:'solo',registrationId:id('solo')}]};malformed=false;}
   else {
    receipts=kinds.map(k=>({receipt:rid,kind:k,status:'pending',submissionState:'awaiting-paper-review',summary:'合成 '+k,registrationId:id(k),agreementSigning:desc(k),availability:data.entries[k].availability,assignedDate:k===competition?'2027-03-14':null}));
    receipts.push({receipt:'00000000-0000-4000-8000-000000000099',kind:'debut',status:'rejected',summary:'舊資料'});
    native=kinds.map(k=>({id:id(k),sessionId:fixture.id,sessionName:'合成活動',status:'待審核',submissionState:'awaiting-paper-review',payStatus:k==='solo'||k==='duo'?'未繳費':'免費',total:k==='solo'?200:k==='duo'?400:0,paid:0,activityCreditBalance:0}));
    out={ok:true,receipt:rid,submissionState:'awaiting-signatures',agreementSigningPending:true,agreementSigningComplete:false,registrations:kinds.map(k=>({kind:k,registrationId:id(k),agreementSigning:desc(k)})),agreementSigning:[{...desc(competition),registrationId:'REG-COSER-00000000000040008000000000000099-'+competition}]};
   }
  }
  if(action==='agreementSigningMine'){out={ok:true,complete:true,records:kinds.filter(k=>receipts.some(r=>r.kind===k)).map(k=>({...desc(k),agreementSigningState:proofStates.get(k)||'unsigned',sessionId:fixture.id,submissionState:'awaiting-paper-review'}))};}
  else if(action?.startsWith('agreementSigning')&&action!=='agreementSigningCapabilities'){
   signingCalls.push(data);const k=kinds.find(k=>id(k)===data.registrationId&&role(k)===data.role);assert.ok(k,'exact receipt/kind and own role');assert.equal(data.memberToken,'synthetic-fixture-token');
   const revision='fixture-'+k, state=proofStates.get(k)||'unsigned';const status=()=>({ok:true,state:[...confirmed].some(x=>proofStates.get(x)==='paper')?'awaiting-paper-review':'awaiting-signatures',ownState:confirmed.has(k)?'confirmed':state==='unsigned'?'unsigned':'ready-to-finalize',requiredCount:kinds.length+(competition==='duo'?1:0),confirmedCount:confirmed.size,remainingCount:kinds.length+(competition==='duo'?1:0)-confirmed.size,paperPendingCount:[...confirmed].filter(x=>proofStates.get(x)==='paper').length});
   if(action==='agreementSigningSubmissionStatus'){assert.equal(data.sessionId,fixture.id);out=status();}
   if(action==='agreementSigningFinalizeRegistration'){assert.equal(data.sessionId,fixture.id);assert.equal(data.revision,revision);assert.ok(state==='signed'||state==='paper');confirmed.add(k);out=status();}
   if(action==='agreementSigningRead')out={ok:true,scope:{registrationId:id(k),role:role(k),sessionId:fixture.id},agreement:{title:'正式合約',content:'合成完整合約 '+k,version:'261230-2',revision,privacyDisclosure:{title:'個資告知',content:'合成個資告知',version:'p1'}},state,signer:{label:'本人'},consentText:'本人同意電子形式及合約',capacityDeclarationRequired:k!=='debut'&&desc(k).electronicAllowed,capacityDeclaration,verificationRequired:true,verificationAvailable:desc(k).electronicAllowed,electronicAllowed:desc(k).electronicAllowed,requiresGuardian:desc(k).requiresGuardian,paperRequiredReason:desc(k).paperRequiredReason,...(state!=='unsigned'?{proof:{revision,createdAt:'2027-01-01T00:00:00Z',...(state==='signed'?{capacityDeclaration:proofDeclaration}:{})}}:{})};
   if(action.startsWith('agreementSigningChallenge')){assert.equal(data.capacityDeclaration,true);assert.equal(data.capacityDeclarationVersion,capacityDeclaration.version);}
   if(action==='agreementSigningChallengeStart'){assert.ok(desc(k).electronicAllowed);out={ok:true,challengeId:'fixture-challenge'};}
   if(action==='agreementSigningChallengeVerify'){assert.equal(data.challengeId,'fixture-challenge');assert.equal(data.code,'123456');out={ok:true,verificationId:'fixture-verified'};}
   if(action==='agreementSigningSubmit'){assert.equal(data.revision,revision);if(data.mode==='electronic'){assert.ok(desc(k).electronicAllowed);assert.equal(data.consentElectronic,true);assert.equal(data.capacityDeclaration,true);assert.equal(data.capacityDeclarationVersion,capacityDeclaration.version);assert.equal(data.verificationId,'fixture-verified');assert.ok(data.signature.strokes[0].length>2);proofStates.set(k,'signed');}else{assert.equal(data.mode,'paper');assert.equal(data.consentElectronic,false);assert.ok(!data.signature);assert.equal(data.capacityDeclaration,undefined);assert.equal(data.capacityDeclarationVersion,undefined);proofStates.set(k,'paper');}out={ok:true,state:proofStates.get(k),proof:{revision}};}
  }
  return route.fulfill({body:JSON.stringify(out),headers,contentType:'application/json'});
 });
 const open=()=>page.goto('https://fixture.invalid/?page=session&ses='+fixture.id+'&tenant=tuibile');
 await open();
 await page.getByText('目前尚未開放報名。以下僅供查看。',{exact:true}).waitFor();
 assert.equal(await page.locator('[name="pick_solo"]').count(),0);
 assert.equal(submissions.length,0);
 cfg.readiness.nativeRegistration=true;cfg.readiness.dateAvailability=false;await open();await page.getByText('目前尚未開放報名。以下僅供查看。',{exact:true}).waitFor();assert.equal(submissions.length,0);cfg.readiness.dateAvailability=true;
 await open();
 const form=page.locator('[data-coser-native] form');
 await form.waitFor();
 await form.locator('[name=contest_choice][value=solo]').check();
 assert.equal(await form.locator('[name=contest_choice][value=duo]').isChecked(),false);
 assert.match(await form.locator('[data-contest-total]').innerText(),/NT\$ 200/);
 await form.locator('[name=contest_choice][value=duo]').check();
 assert.equal(await form.locator('[name=contest_choice][value=solo]').isChecked(),false);
 assert.match(await form.locator('[data-contest-total]').innerText(),/NT\$ 400/);
 await form.locator('[name=contest_choice][value='+competition+']').check();
 for(const k of ['talent','debut','photographer'])await form.locator('[name="pick_'+k+'"]').check();
 assert.match(await form.locator('[data-contest-total]').innerText(),new RegExp('NT\\$ '+(competition==='solo'?200:400)));
 const val=(n,v)=>form.locator('[name="'+n+'"]').fill(v);
 const select=(n,v)=>form.locator('[name="'+n+'"]').selectOption(v);
 const check=n=>form.locator('[name="'+n+'"]').check();
 for(const [prefix,name,email,phone] of [['solo_','合成甲',member.email,member.phone],['team1_','合成甲',member.email,member.phone],['team2_','合成乙','partner@example.invalid','0900000001']].filter(x=>competition==='solo'?x[0]==='solo_':x[0]!=='solo_')){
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
 const send=form.getByRole('button',{name:'核對資料並開始手寫簽名'});
 await send.click();
 await form.getByText(/請至少選擇一天可參加日期/).waitFor();
 assert.equal(submissions.length,0);
 for(const k of [competition,'talent','debut']){
  assert.equal(await form.locator('[data-coser-availability="'+k+'"] input[type=checkbox]').count(),2);
  await check(k+'_date_2027-03-13');
 }
 await check(competition+'_date_2027-03-14');
 if(competition==='duo')assert.equal(await form.locator('[name^=team1_date_],[name^=team2_date_]').count(),0);
 if(process.env.GUEST==='1'){
  await send.click();await page.locator('#coserGuestLoginGuide').waitFor();assert.equal(submissions.length,0);
  await page.getByRole('button',{name:'先不登入，返回報名表'}).click();await form.waitFor();
  assert.equal(await form.locator('[name=contest_choice][value='+competition+']').isChecked(),true);
  for(const k of [competition,'talent','debut','photographer'])assert.equal(await form.locator('[name="'+k+'_date_2027-03-13"]').isChecked(),true);
  assert.equal(await form.locator('[name="'+competition+'_date_2027-03-14"]').isChecked(),true);
  assert.equal(await form.locator('[name=talent_title]').inputValue(),'才藝');assert.equal(submissions.length,0);
  console.log('PASS guest reads whole form and date options before sign-in, draft preserved returning from member login',width,competition);
  await browser.close();return;
 }
 // Config changes between opening and submitting; no new native receipt call, retain other choices/form data.
 cfg[competition].availableDates=['2027-03-14'];
 await send.click();
 await form.getByText(/可參加日期已更新，請重新確認日期後再送出/).waitFor();
 assert.equal(submissions.length,0);
 assert.equal(await form.locator('[name="'+competition+'_date_2027-03-13"]').count(),0);
 assert.equal(await form.locator('[name="'+competition+'_date_2027-03-14"]').isChecked(),true);
 assert.equal(await form.locator('[name="talent_title"]').inputValue(),'才藝');
 assert.equal(await form.locator('[name="talent_date_2027-03-13"]').isChecked(),true);

 await send.click();
 await form.getByText(/收件狀態暫時無法確認/).waitFor();
 assert.equal(submissions.length,1);
 assert.equal(await form.locator('[data-native-mine]').isVisible(),false);
 await send.click();
 await page.waitForTimeout(1000);console.log('retry diagnostic',submissions.length,submissions.map(x=>Object.keys(x.entries)),await form.locator('[role=status]').last().innerText(),await form.evaluate(f=>Array.from(f.querySelectorAll(':invalid')).map(x=>x.name)));
 await form.getByText(/已建立待簽收件/).waitFor();
 assert.equal(submissions.length,2);assert.equal(submissions[0].requestId,submissions[1].requestId);
 const body=submissions[1];assert.deepEqual(Object.keys(body.entries).sort(),[...kinds].sort());
 if(competition==='duo'){assert.equal(body.entries.duo.players.length,2);assert.equal(body.entries.duo.players[1].email,'partner@example.invalid');assert.equal(body.entries.solo,undefined);}else{assert.equal(body.entries.solo.players.length,1);assert.equal(body.entries.duo,undefined);}
 assert.deepEqual(body.entries[competition].availability,['2027-03-14']);assert.deepEqual(body.entries.talent.availability,['2027-03-13']);assert.deepEqual(body.entries.debut.availability,['2027-03-13']);assert.deepEqual(body.entries.photographer.availability,['2027-03-13','2027-03-14']);assert.match(body.entries.photographer.experience,/有償報價/);assert.equal(body.priceRevision,'price-test');assert.equal(Object.keys(body.agreements).length,4);
 const direct=form.locator('[data-rb-signing-after-submit] [data-2bl-signing-role]');await direct.first().waitFor();assert.equal(await direct.count(),4);
 assert.deepEqual((await direct.evaluateAll(xs=>xs.map(x=>x.getAttribute('data-2bl-signing-reg')))).sort(),kinds.map(id).sort());
 if(competition==='duo')assert.equal(await form.locator('[data-2bl-signing-role="duo-2"]').count(),0);
 const dlg=page.locator('dialog[aria-label="合約簽署及個資告知"]');
 await dlg.waitFor();assert.equal(await dlg.isVisible(),true);assert.equal(await form.locator('[data-agreements]').isVisible(),true);assert.equal(await page.locator('#registrationPrivacyNotice').isVisible(),false);
 const cap=dlg.getByRole('checkbox',{name:'本人簽署資格聲明'});const start=dlg.getByRole('button',{name:'寄送本人簽署驗證碼'});await start.waitFor();assert.equal(await cap.isChecked(),false);assert.equal(await start.isDisabled(),true);assert.match(await dlg.locator('[aria-label="本人簽署資格聲明"]').last().evaluate(x=>x.parentElement.textContent),/本人已滿18歲/);await cap.check();await start.click();assert.equal(await dlg.locator('[aria-label="合約全文"]').innerText(),'合成完整合約 '+competition);assert.equal(await dlg.locator('[aria-label="個資告知全文"]').textContent(),'合成個資告知');await dlg.getByText(/驗證碼已送至/).waitFor();
 await dlg.getByRole('textbox',{name:'驗證碼'}).fill('123456');await dlg.getByRole('button',{name:'確認驗證碼'}).click();await dlg.getByText(/本人驗證完成/).waitFor();await cap.uncheck();assert.equal(await start.isVisible(),true);assert.equal(await start.isDisabled(),true);await cap.check();await start.click();await dlg.getByText(/驗證碼已送至/).waitFor();await dlg.getByRole('textbox',{name:'驗證碼'}).fill('123456');await dlg.getByRole('button',{name:'確認驗證碼'}).click();await dlg.getByText(/本人驗證完成/).waitFor();await dlg.getByRole('checkbox').nth(1).check();
 const canvas=dlg.locator('canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox(),points=[[.14,.28],[.25,.62],[.43,.24],[.55,.68],[.75,.40]].map(([x,y])=>({x:box.x+box.width*x,y:box.y+box.height*y}));
 if(width===390){const c=await ctx.newCDPSession(page);await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[points[0]]});for(const point of points.slice(1))await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await c.detach();}else{await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();for(const point of points.slice(1))await page.mouse.move(point.x,point.y,{steps:6});await page.mouse.up();}
 await dlg.getByRole('button',{name:'儲存本人電子簽名'}).click();await dlg.getByText(/已保存電子簽名/).waitFor();const finish=dlg.getByRole('button',{name:'完成正式送出（本人簽署）'});await finish.waitFor();assert.equal(confirmed.size,0);assert.equal(signingCalls.filter(x=>x.action==='agreementSigningFinalizeRegistration').length,0);await finish.click();await dlg.getByText(/本人已確認/).waitFor();assert.equal(confirmed.has(competition),true);assert.equal(await dlg.getByText(capacityDeclaration.text,{exact:true}).count(),1);assert.match(await dlg.getByText(/聲明版本：/).innerText(),/capacity-v1-20261231.*記錄時間/);await dlg.getByRole('button',{name:'關閉',exact:true}).click();
 for(const k of ['talent','photographer','debut']){
  await form.locator('[data-rb-signing-after-submit] [data-2bl-signing-role="'+k+'"]').click();await dlg.locator('[aria-label="合約全文"]').waitFor();assert.equal(await dlg.locator('canvas').count(),0);assert.equal(await dlg.getByRole('button',{name:'寄送本人簽署驗證碼'}).count(),0);assert.equal(await dlg.getByRole('button',{name:'儲存本人電子簽名'}).count(),0);
  if(k==='talent')await dlg.getByText(/法定代理人同意/).waitFor();else await dlg.getByText(/無法確認本人電子簽署身分/).waitFor();
  await dlg.getByRole('button',{name:'改用現場紙本簽名'}).click();await dlg.getByText(/尚未簽署/).waitFor();assert.equal(await dlg.getByText(/已保存電子簽名/).count(),0);const paperFinish=dlg.getByRole('button',{name:'確認紙本簽署安排'});await paperFinish.waitFor();await paperFinish.click();await dlg.getByText(/本人已確認/).waitFor();assert.equal(confirmed.has(k),true);await dlg.getByRole('button',{name:'關閉',exact:true}).click();
 }
 assert.equal(proofStates.get(competition),'signed');assert.equal(proofStates.get('talent'),'paper');assert.equal(proofStates.get('photographer'),'paper');
 await form.locator('[data-native-mine]').click();
 await page.locator('[data-coser-member-card]').first().waitFor();
 assert.equal(await page.locator('[data-coser-member-card]').count(),5);
 const compCard=page.locator('[data-coser-member-card][data-coser-kind="'+competition+'"]');
 assert.match(await compCard.innerText(),/待紙本核對/);assert.match(await compCard.innerText(),/尚未正式送出/);assert.doesNotMatch(await compCard.innerText(),/查看繳費狀態|審核中，錄取後再繳費/);assert.match(await compCard.innerText(),/可參加日期：2027-03-14/);assert.match(await compCard.innerText(),/已安排演出日期：2027-03-14/);
 await compCard.locator('[data-2bl-signing-role="'+role(competition)+'"]').click();await dlg.getByText(/已保存電子簽名/).waitFor();await dlg.getByRole('button',{name:'關閉',exact:true}).click();
 creationEnabled=false;await open();await page.locator('[data-coser-native] form').waitFor();await page.locator('#botMember').click();
 const resume=page.locator('#rbMemberSigningMine [data-2bl-signing-role="'+role(competition)+'"]').first();await resume.waitFor();await resume.click();
 await dlg.getByText(/已保存電子簽名/).waitFor();await dlg.getByText(/本人已確認/).waitFor();assert.ok(await dlg.getByRole('button',{name:'完成正式送出（本人簽署）'}).isHidden());await dlg.getByRole('button',{name:'關閉',exact:true}).click();
 assert.equal(await page.locator('[data-coser-member-card][data-coser-receipt="00000000-0000-4000-8000-000000000099"] [data-2bl-signing-role]').count(),0);
 assert.ok(signingCalls.every(x=>x.role!=='duo-2'));assert.equal(signingCalls.filter(x=>x.action==='agreementSigningSubmit').length,4);assert.equal(signingCalls.filter(x=>x.action==='agreementSigningFinalizeRegistration').length,4);
 const talentCard=page.locator('[data-coser-member-card][data-coser-kind="talent"]');assert.match(await talentCard.innerText(),/演出日期：待主辦安排/);
 const photoCard=page.locator('[data-coser-member-card][data-coser-kind="photographer"]');assert.match(await photoCard.innerText(),/可出勤日期：2027-03-13、2027-03-14/);assert.doesNotMatch(await photoCard.innerText(),/演出日期/);
 assert.match(await page.locator('[data-coser-member-card][data-coser-receipt="00000000-0000-4000-8000-000000000099"]').innerText(),/可參加日期：舊報名未記錄/);
 assert.equal(await page.locator('[data-coser-member-card][data-coser-kind="'+competition+'"]').count(),1);
 await open();
 await page.locator('[data-coser-native] form').waitFor();
 assert.equal(await page.locator('[name=contest_choice][value=solo]').isDisabled(),true);
 assert.equal(await page.locator('[name=contest_choice][value=duo]').isDisabled(),true);
 assert.match(await page.locator('[data-coser-native] form').innerText(),/已報名另一競賽組別/);assert.match(await form.locator('[data-item="'+competition+'"]').innerText(),/已安排演出日期：2027-03-14/);
 receipts=receipts.map(r=>({...r,status:'rejected',submissionState:'finalized'}));
 await open();await page.locator('[data-coser-native] form').waitFor();
 assert.equal(await page.locator('[name=contest_choice][value=solo]').isDisabled(),false);
 assert.equal(await page.locator('[name=contest_choice][value=duo]').isDisabled(),false);
 assert.equal(requests.includes('coserSubmit')||requests.includes('coserTeamSubmit'),false);
 cfg.talent.availableDates=[];await open();await page.locator('[data-coser-native] form').waitFor();assert.equal(await form.locator('[name=pick_talent]').isDisabled(),true);
 cfg.competitionPricing={active:true,revision:'new-price',solo:225,duo:450};await open();await form.waitFor();await form.locator('[data-option-rules="solo"] summary').click();assert.match(await form.locator('[data-option-rules="solo"]').innerText(),/NT\$225／人/);
 console.log('PASS all-role date choices, no dates fail closed, latest date change preserves other draft fields, duo shared; native readiness off, solo/duo radio exclusivity, 200/400 individual amount, free multi-select, one competition+three free mapped, malformed retry stable, no retired submit; canonical signing exact receipt/role, hand signature and guardian/identity paper, record reopen, no partner/legacy scope',width,competition);
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
