const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const html=fs.readFileSync('index.html','utf8');
const sid='SES_46f5567c897d42a181d6',title='幻日祭活動規範合約｜261231-1';
const fixture={id:sid,type:'活動報名',name:'合成幻日祭',venue:'合成場地',description:'合成活動說明',status:'報名中',registrationOpen:true,limit:100,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:0},{date:'2027-03-14',start:'14:00',end:'20:00',fee:0}],fee:0,deposit:0};
const roles=['solo','duo','talent','debut','photographer'],labels={solo:'單人組參賽規則',duo:'雙人組參賽規則',talent:'達人秀規則',debut:'亮相秀規則',photographer:'攝影參加說明'},intro={solo:'合成獨立單人規則 A-01',duo:'合成獨立雙人規則 B-02',talent:'合成獨立達人規則 C-03',debut:'合成獨立亮相規則 D-04',photographer:'【到場拍攝】\n想記錄角色亮相、舞台演出或市集風景嗎？請勾選預計到場的日期，3/13、3/14 可選一天或兩天，方便主辦統計人數。完成登記後，請留意報名紀錄與活動通知。\n\n【人氣攝影大賽】\n到場登記與作品投稿分開辦理。想參賽的朋友，請以本人在本屆幻日祭台中場拍攝的作品投稿。拍攝前請先徵得被攝者同意，投稿前請確認對方同意公開參賽。\n\n【公開票選】\n由大家投票選出前三名。第一名 5,000 元、第二名 3,000 元、第三名 2,000 元。投稿方式、收件及投票時間另行公告。'};
const body='共同合約全文測試標記 COMMON-UNIQUE\n逐字保留第一條。\n第二條。';
const count=(t,mark)=>t.split(mark).length-1;
(async()=>{for(const width of [390,1280])for(const mode of ['valid','changed','zero','mismatch','closed','gate-off','stale-photo']){
const browser=await chromium.launch({headless:true}),ctx=await browser.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block'}),p=await ctx.newPage(),calls=[],errors=[];
p.on('pageerror',e=>errors.push(String(e)));
const fees={solo:mode==='changed'?275:mode==='zero'?0:200,duo:mode==='changed'?550:400};const oldFeeLine={solo:'【費用】NT$200／人，錄取後再依報名紀錄繳費。單人組與雙人組擇一報名。',duo:'【費用】NT$400／組，錄取後再依同一筆報名紀錄繳費。單人組與雙人組擇一報名。',debut:'【亮相秀｜免費，非競賽】',talent:'【達人秀｜免費，採報名審核】'};const feeLabel=k=>['solo','duo'].includes(k)?(fees[k]===0?'免費':fees[k]+' 元／'+(k==='solo'?'人':'組')):'免費';const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:true,dateAvailability:true,duoRepresentativeRegistrationEnabled:true,photographerAttendanceRegistrationEnabled:mode!=='gate-off'},competitionPricing:{active:true,revision:'price-test',duo:fees.duo,solo:fees.solo}};
for(const k of roles)cfg[k]={open:mode!=='closed',rule:(oldFeeLine[k]?oldFeeLine[k]+'\n':'')+intro[k]+'\n\n【'+title+'】\n'+body+(mode==='mismatch'&&k==='debut'?'\n不一致保留標記 MISMATCH-EXACT':''),version:k==='photographer'&&mode!=='stale-photo'?'0f7fcb1e-ccb2-4983-8dbb-5ccf83a31744':k+'-revision',availableDates:['2027-03-13','2027-03-14']};
const responses={frontBootstrap:{tenant:{name:'合成公司'},events:[],sessions:[fixture],announcements:[]},getSession:fixture,getSessionAgreement:{agreementRequired:true,title,version:'261231-1',content:body},getBundlesPublic:[],getMyRegs:[],coserSettings:cfg,coserMine:{entries:[]},memberSession:null,agreementSigningMine:{ok:true,complete:true,records:[]},agreementSigningCapabilities:{ok:true,agreementSigningMineEnabled:true,agreementSigningNativeEnabled:true,agreementSigningNativeBundleEnabled:true,agreementSigningNativeCheckboxEnabled:true,agreementSigningCoserCheckboxEnabled:true,agreementSigningDuoRepresentativeEnabled:true,agreementSigningBundleCheckboxEnabled:true},getSiteConfig:{},memberNotifications:[]};
await ctx.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url());if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return route.fulfill({body:html,contentType:'text/html'});
 if(!['fetch','xhr'].includes(req.resourceType()))return route.abort();
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};if(req.method()==='OPTIONS')return route.fulfill({headers});
 let data={};try{data=req.postDataJSON()||{}}catch{}const action=data.action||u.searchParams.get('action');calls.push(action);
 if(/registerCoserEvent|coserSubmit|coserTeamSubmit|coserPaymentReport|send|delete|update/i.test(action||''))throw Error('Mutation forbidden '+action);
 return route.fulfill({headers,contentType:'application/json',body:JSON.stringify(responses[action]??[])});
});
try{
 await p.goto('https://fixture.invalid/?page=session&ses='+sid+'&tenant=tuibile',{waitUntil:'domcontentloaded'});const root=p.locator('[data-coser-native]').first();await root.waitFor();
 if(mode==='gate-off'||mode==='stale-photo'){const form=p.locator('[data-coser-native] form');await form.waitFor();assert.equal(await form.locator('[data-item=photographer]').count(),0);}else if(mode==='closed'){
  const preview=p.locator('[data-coser-preview]');await preview.waitFor();
  assert.equal(await preview.locator('[data-item]').count(),5);
  for(const k of roles){const item=preview.locator('[data-item='+k+']');await item.locator('summary').click();assert.equal(await item.locator('summary').innerText(),labels[k]);assert.match(await item.innerText(),new RegExp(intro[k]));assert.match(await item.locator('[data-coser-fee='+k+']').innerText(),new RegExp(feeLabel(k)));for(const other of roles.filter(x=>x!==k))assert.ok(!(await item.innerText()).includes(intro[other]));}
 }else{
  const form=p.locator('[data-coser-native] form');await form.waitFor();assert.equal(await form.locator('[data-contest-total]').isVisible(),false);assert.doesNotMatch(await p.locator('#formActivityInfo').innerText(),/全國賽報名費|NT\$200|NT\$400/);for(const k of roles){const card=form.locator('[data-item='+k+']'),fee=card.locator('[data-coser-fee='+k+']');assert.equal(await fee.count(),1);assert.ok((await fee.innerText()).startsWith(feeLabel(k)));if(mode!=='mismatch'){assert.doesNotMatch(await card.locator('details[data-option-rules]').textContent(),/NT\$200|NT\$400|【[^】]*免費，/);}}
  for(const k of roles){
   const rule=form.locator('details[data-option-rules='+k+']');if(mode==='mismatch'&&k==='duo'){assert.equal(await form.locator('[name=contest_choice][value=duo]').isDisabled(),true);continue;}
   assert.equal(await rule.locator('summary').innerText(),labels[k]);await rule.locator('summary').click();
   const txt=await rule.innerText();assert.ok(txt.includes(intro[k]));for(const other of [...roles,'photographer'].filter(x=>x!==k))assert.ok(!txt.includes(intro[other]));
   if(mode!=='mismatch')assert.ok(!txt.includes('COMMON-UNIQUE'));await rule.locator('summary').click();
  }
  await form.locator('[name=contest_choice][value=solo]').check();assert.match(await form.locator('[data-contest-total]').innerText(),new RegExp(fees.solo?'NT\\$ '+fees.solo:'免費'));assert.equal(await form.locator('[name=solo_date_2027-03-13]').isEnabled(),true);
  if(mode!=='mismatch'){await form.locator('[name=contest_choice][value=duo]').check();assert.match(await form.locator('[data-contest-total]').innerText(),new RegExp('NT\\$ '+fees.duo));assert.deepEqual((await form.locator('[name^=team2_]').evaluateAll(x=>x.map(y=>y.name))).sort(),['team2_age','team2_character','team2_email','team2_name','team2_phone']);}
  for(const k of ['talent','debut','photographer']){await form.locator('[name=pick_'+k+']').check();assert.equal(await form.locator('[name='+k+'_date_2027-03-14]').isEnabled(),true);assert.equal(await form.locator('[name=agree_'+k+']').isChecked(),false);}
  await form.locator('details[data-final-review] > summary').click();const final=form.locator('[data-coser-privacy-notice]');
  assert.equal(await final.locator('.rb-privacy-text').count(),1);
  if(mode!=='mismatch'){
   const contract=final.locator('[data-coser-common-contract]');assert.equal(await contract.count(),1);assert.equal(await contract.locator('div').textContent(),body);
   assert.equal(count(await form.textContent(),'COMMON-UNIQUE'),1);
   assert.equal(await final.locator('details[data-final-rule]').count(),0);
   for(const k of ['duo','talent','debut','photographer']){
    const rule=form.locator('details[data-option-rules='+k+']');if(await rule.evaluate(x=>x.open))await rule.locator('summary').click();
    const link=final.getByRole('button',{name:'回看'+labels[k],exact:true});await link.click();assert.equal(await rule.evaluate(x=>x.open),true);
    assert.equal(await p.evaluate(()=>document.activeElement.textContent),labels[k]);
    assert.equal(count(await form.textContent(),k==='photographer'?'【公開票選】':intro[k]),1);assert.equal(await form.locator('[name=agree_'+k+']').isChecked(),false);
   }
   assert.equal(await final.getByRole('button',{name:'回看'+labels.solo,exact:true}).count(),0);
   assert.equal(await form.locator('[name=agree_duo]').isChecked(),false);
  }else{
   assert.equal(await final.locator('[data-coser-common-contract]').count(),0);
   assert.match(await final.innerText(),/共同活動合約暫無法合併顯示/);
   await final.locator('details[data-final-rule=debut] summary').click();
   assert.equal(await final.locator('details[data-final-rule=debut] div').textContent(),cfg.debut.rule);
   assert.equal(await final.locator('[data-final-rule-link]').count(),0);
  }
  if(mode!=='mismatch'){await form.locator('[name=contest_choice][value=""]').check();assert.equal(await form.locator('[data-contest-total]').innerText(),'本次所選項目費用合計：免費');}
  assert.equal(await form.locator('[data-item=photographer]').count(),1);assert.deepEqual(await form.locator('[data-entry=photographer] input').evaluateAll(x=>x.map(y=>y.name)),['photographer_date_2027-03-13','photographer_date_2027-03-14','photographer_badge_photo']);assert.doesNotMatch(await form.locator('[data-item=photographer]').innerText(),/官方攝影|應徵|作品集|報價|出勤/);
  await form.locator('button[type=submit]').click();assert.ok(!calls.includes('registerCoserEvent'));
 }
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.ok(errors.every(x=>/stopLogoHold/.test(x)),errors.join(';'));console.log('PASS',width,mode,'exact per-item rules, once-only verified agreement + direct jump, original invalid source, no mutation');
}finally{await browser.close();}
}})().catch(e=>{console.error(e);process.exit(1)});
