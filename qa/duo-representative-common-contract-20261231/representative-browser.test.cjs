const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('/opt/codex/cua_node/lib/node_modules/playwright');
const html=fs.readFileSync(process.env.INDEX||__dirname+'/../sig_hold_after_ui_qa/index.candidate.html','utf8');
const fixture={id:'SES_46f5567c897d42a181d6',type:'活動報名',name:'合成幻日祭',venue:'合成場地',description:'合成說明',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:0}],fee:0,deposit:0};
const receipt='00000000-0000-4000-8000-000000000001',id=k=>'REG-COSER-'+receipt.replaceAll('-','')+'-'+k;
const member={id:'synthetic-representative',email:'synthetic@example.test',phone:'0900000000',name:'合成代表',brand_name:'合成品牌'};
const version='duo-representative-v3-20261231',text='我已閱讀並同意活動規範及個資告知，並已向隊友說明、取得其同意由我代表本組報名及提供姓名、角色、年齡、電話與電子郵件；如有未滿18歲成員，已取得其法定代理人同意。';
const title='幻日祭活動規範合約｜261231-1';
const capacityDeclaration={version:'capacity-v1-20261231',text:'本人已滿18歲，或具有合法代表／簽署權限，並由本人完成本次簽署。'};
(async()=>{for(const width of [390,1280])for(const mixed of [false,true]){
 const bin=require('../sig_rebase_food_qa/node_modules/@sparticuz/chromium'),B=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true}),ctx=await B.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block'}),page=await ctx.newPage(),writes=[],signing=[],errors=[];
 const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:true,dateAvailability:true,duoRepresentativeRegistrationEnabled:true},competitionPricing:{active:true,revision:'price-test',duo:400,solo:200}};
 for(const k of ['solo','duo','talent','debut','photographer'])cfg[k]={open:true,rule:'說明 '+k+'\n\n【'+title+'】\n合成共用合約：代表填寫自己及共同演出資料、現場兩人親簽。',version:k+'-fresh-revision',availableDates:['2027-03-13','2027-03-14']};
 cfg.duo.rule=cfg.duo.rule.replace('說明 duo','說明 duo\n【費用】NT$400／組，錄取後再依同一筆報名紀錄繳費。單人組與雙人組擇一報名。');
 let state='unsigned',confirmed=false;page.on('pageerror',e=>errors.push(e.name));
 let authenticated=false;
 const desc={registrationId:id('debut'),sessionId:fixture.id,agreementSigningAvailable:true,agreementSigningRole:'debut',agreementSigningState:'unsigned',electronicAllowed:true,submissionState:'awaiting-signatures'};
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return route.fulfill({body:html,contentType:'text/html'});const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};if(req.method()==='OPTIONS')return route.fulfill({headers});let d={};try{d=req.postDataJSON()||{}}catch{}const action=d.action||u.searchParams.get('action');let out={frontBootstrap:{tenant:{name:'合成公司'},events:[],sessions:[fixture],announcements:[]},getSession:fixture,getSessionAgreement:{agreementRequired:true,title,version:'261231-1',content:'合成共用合約：代表填寫自己及共同演出資料、現場兩人親簽。'},getBundlesPublic:[],getMyRegs:[],coserSettings:cfg,coserMine:{entries:[]},memberSession:authenticated?{member}:null,checkMemberEmailPhone:{exists:true,match:true},getMember:member,agreementSigningCapabilities:{ok:true,agreementSigningMineEnabled:true,agreementSigningNativeEnabled:true,agreementSigningNativeBundleEnabled:true,agreementSigningSubmissionHoldCoserEnabled:true}}[action]||[];
  if(action==='memberEmailPhoneLogin'){authenticated=true;out={member,token:'fixture-token'};}
  if(action==='registerCoserEvent'){
    writes.push(d);assert.equal(d.memberToken,'fixture-token');assert.equal(d.entries.duo.players.length,1);assert.deepEqual(d.entries.duo.teammate,{name:'合成隊友',character:'合成角色乙',age:16,phone:'0900000001',email:'teammate@example.test'});assert.equal(d.entries.duo.players[0].email,member.email);assert.equal(d.entries.duo.primary,'1');assert.equal(d.entries.duo.representativeConsent,true);assert.equal(d.entries.duo.representativeConsentVersion,version);assert.equal(d.entries.duo.acceptDoor,true);assert.equal(d.priceRevision,'price-test');assert.deepEqual(d.entries.duo.availability,['2027-03-13']);assert.equal(d.agreements.duo,'duo-fresh-revision');
    out={ok:true,receipt,contestTotal:400,duoRepresentativeAccepted:true,duoRepresentativeConsent:{accepted:true,version,acceptedAt:'2026-12-31T01:00:00Z',guardianPaperRequired:true},registrations:[{kind:'duo',registrationId:id('duo')},...(mixed?[{kind:'debut',registrationId:id('debut'),agreementSigning:desc}]:[])],...(mixed?{submissionState:'awaiting-signatures',agreementSigning:[desc]}:{})};
  }
  if(action==='agreementSigningMine')out={ok:true,complete:true,records:[]};
  if(action?.startsWith('agreementSigning')&&!['agreementSigningCapabilities','agreementSigningMine'].includes(action)){
    signing.push(action);assert.equal(d.registrationId,id('debut'));assert.equal(d.role,'debut');assert.equal(d.memberToken,'fixture-token');
    if(action==='agreementSigningRead')out={ok:true,scope:{registrationId:id('debut'),role:'debut',sessionId:fixture.id},agreement:{title,content:'合成共用合約：代表填寫自己及共同演出資料、現場兩人親簽。',version:'261231-1',revision:'rev1',privacyDisclosure:{title:'個資告知',content:'合成個資告知',version:'v3'}},state,signer:{label:'本人'},capacityDeclarationRequired:true,capacityDeclaration,verificationRequired:true,verificationAvailable:true,electronicAllowed:true};
  }
  return route.fulfill({headers,contentType:'application/json',body:JSON.stringify(out)});
 });
 try{
  const open=()=>page.goto('https://fixture.invalid/?page=session&ses='+fixture.id+'&tenant=tuibile');
  // New readiness true with old common contract => closed duo, not accidental legacy two-person form.
  const oldRules=Object.fromEntries(Object.keys(cfg).filter(k=>cfg[k]?.rule).map(k=>[k,cfg[k].rule]));for(const k of Object.keys(oldRules))cfg[k].rule=cfg[k].rule.replace('261231-1','261230-2');
  await open();let form=page.locator('[data-coser-native] form');await form.waitFor();assert.ok(await form.locator('[name=contest_choice][value=duo]').isDisabled());
  for(const [k,rule] of Object.entries(oldRules))cfg[k].rule=rule;
  await open();await form.waitFor();await form.locator('[name=contest_choice][value=duo]').check();assert.equal(await form.locator('[name=primary]').count(),0);assert.deepEqual((await form.locator('[name^=team2_]').evaluateAll(x=>x.map(y=>y.name))).sort(),['team2_age','team2_character','team2_email','team2_name','team2_phone']);
  assert.match(await form.innerText(),/姓名、角色、年齡、電話與電子郵件/);assert.match(await form.locator('[data-contest-total]').innerText(),/NT\$ 400/);
  const agree=form.locator('[name=agree_duo]');assert.equal(await agree.isChecked(),false);assert.match(await agree.evaluate(e=>e.parentElement.innerText),new RegExp(text));assert.equal(await form.locator('[data-coser-sign-next]').isVisible(),false);
  const fill=(n,v)=>form.locator('[name="'+n+'"]').fill(v),select=(n,v)=>form.locator('[name="'+n+'"]').selectOption(v),check=n=>form.locator('[name="'+n+'"]').check();
  for(const [n,v] of Object.entries({team1_name:member.name,team1_alias:'合成代表',team1_birth:'2010-01-01',team1_mobile:member.phone,team1_email:member.email,team1_work:'合成作品',team1_character:'合成角色',team2_name:'合成隊友',team2_character:'合成角色乙',team2_age:'16',team2_phone:'0900000001',team2_email:'teammate@example.test',team:'合成隊伍',performance:'共同演出',intro:'共同演出簡介',setup:'30',show:'120',clear:'30'}))await fill(n,v);
  await select('team1_publicAs','alias');await select('workType','animation');await check('nonRestricted');await select('props','none');await select('audio','none');await select('photoMode','now');await fill('costumePhotoUrl','https://example.test/photo');await check('duo_date_2027-03-13');await agree.check();
  if(mixed){await check('pick_debut');await check('debut_date_2027-03-13');await fill('debut_character','合成角色');await fill('debut_photoUrl','https://example.test/debut');await fill('debut_social','synthetic');await check('agree_debut');assert.equal(await form.locator('[data-coser-sign-next]').isVisible(),true);}
  const label=mixed?'核對資料並開始手寫簽名':'送出報名';assert.equal(await form.locator('button[type=submit]').innerText(),label);
  await form.getByRole('button',{name:label,exact:true}).click();await page.locator('#memberLookupEmail').waitFor({timeout:15000});await page.locator('#memberLookupEmail').fill(member.email);await page.locator('#memberLookupPhone').fill(member.phone);await page.locator('#memberLookupBtn').click();await form.waitFor();await form.getByRole('button',{name:label,exact:true}).waitFor();assert.deepEqual((await form.locator('[name^=team2_]').evaluateAll(x=>x.map(y=>y.name))).sort(),['team2_age','team2_character','team2_email','team2_name','team2_phone']);assert.equal(await form.locator('[name=agree_duo]').isChecked(),true);assert.equal(writes.length,0);
  await form.getByRole('button',{name:label,exact:true}).click();await form.getByText(/雙人組代表同意已記錄/).waitFor({timeout:15000});assert.equal(writes.length,1);assert.equal(await form.locator('[data-2bl-signing-role^=duo]').count(),0);
  if(mixed){await page.locator('dialog[aria-label="合約簽署及個資告知"]').waitFor();assert.ok(signing.includes('agreementSigningRead'));assert.equal(await form.locator('[data-2bl-signing-role=debut]').count(),1);assert.match(await form.innerText(),/已建立待簽收件/);assert.doesNotMatch(await form.locator('[data-rb-signing-after-submit]').innerText(),/隊友須以自己的帳號/);}
  else{assert.equal(await page.locator('dialog[aria-label="合約簽署及個資告知"]').count(),0);assert.deepEqual(signing,[]);assert.match(await form.innerText(),/已收件，待主辦審核/);}
  assert.deepEqual(errors,[]);console.log('PASS representative-only',width,mixed?'plus-debut':'duo-only','exact five teammate fields, no additional identity fields, exact unchecked declaration/guardian, fee, guest login draft, no duo signing, mixed own role only');
 }finally{await B.close().catch(()=>{});}
}})().catch(e=>{console.error(e);process.exit(1)});
