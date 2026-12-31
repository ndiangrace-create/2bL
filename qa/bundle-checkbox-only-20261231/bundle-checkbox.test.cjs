const fs=require('node:fs'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const html=fs.readFileSync(process.env.INDEX||__dirname+'/index.candidate.html','utf8');
const member={email:'synthetic@example.invalid',phone:'0900000000',name:'合成人員',brand:'合成品牌',source:'members',profileComplete:true,fb:'https://example.invalid/synthetic',sellCat:'文創',invoiceEmail:'synthetic@example.invalid'};
const make=(id,name)=>({id,type:'市集場次',name,venue:'合成場地',description:'合成說明',status:'報名中',registrationOpen:true,agreementRequired:id!=='QA-LEG-3',modules:{},dates:[{date:'2099-03-13',label:'六',start:'14:00',end:'20:00',fee:100}],fee:100,deposit:0});
const sessions=[make('QA-LEG-1','合成主場'),make('QA-LEG-2','合成加報甲'),make('QA-LEG-3','合成加報乙')],s=sessions[0];
const agreements={'QA-LEG-1':{agreementRequired:true,title:'主場完整合約',version:'PRIMARY-1',content:'主場完整條文 甲'},'QA-LEG-2':{agreementRequired:true,title:'加報甲完整合約',version:'SECOND-2',content:'加報甲完整條文 乙'},'QA-LEG-3':{sessionId:'QA-LEG-3',agreementRequired:false,title:'Optional fallback',version:'NOT-REQUIRED',content:'不應被當成第三場必簽合約'}};
const bundle={id:'QA-BUNDLE',name:'合成組合',bundlePrice:250,sessions};
(async()=>{
 for(const width of [390,1280])for(const mixed of [false,true]){
 const B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args}),ctx=await B.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390}),page=await ctx.newPage(),writes=[],errors=[];
 try{
 
 page.on('pageerror',e=>errors.push(String(e)));
 let changed=false,submitted=false,wrong=true,stale=false;
 await page.route('**/*',r=>{
 const req=r.request(),url=new URL(req.url());if(req.resourceType()==='document'&&url.host==='fixture.invalid')return r.fulfill({body:html,contentType:'text/html'});if(req.resourceType()==='image')return r.fulfill({body:'',status:404});
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({headers});let p={};try{p=req.postDataJSON()||{}}catch{}const action=p.action||url.searchParams.get('action'),id=p.id||url.searchParams.get('id');
 let out={agreementSigningCapabilities:{ok:true,agreementSigningMineEnabled:true,agreementSigningNativeEnabled:true,agreementSigningNativeBundleEnabled:true,agreementSigningBundleCheckboxEnabled:true,agreementSigningSubmissionHoldBundleEnabled:false},getMember:member,checkMemberEmailPhone:{exists:true,match:true},memberEmailPhoneLogin:{member,token:'fixture-token'},memberSession:{member},frontBootstrap:{tenant:{name:'測試公司'},events:[],sessions,announcements:[]},getSession:sessions.find(x=>x.id===id),getSessionAgreement:agreements[id],getBundlesPublic:[bundle],getMyRegs:mixed?[{id:'REG-QA-LEG-2',sessionId:'QA-LEG-2',status:'已錄取',payStatus:'已繳費'}]:[]}[action]||[];
 if(action==='getSessionAgreement'&&wrong&&id==='QA-LEG-2')out={sessionId:'QA-LEG-2',agreementRequired:false,title:'Optional',version:'BAD',content:'非有效必要合約'};
 if(action==='getSessionAgreement'&&changed&&id==='QA-LEG-2')out={...agreements[id],version:'SECOND-3',content:'加報甲更新完整條文 丙'};if(stale&&action==='getSessionAgreement'&&id==='QA-LEG-1')out={...agreements[id],version:'PRIMARY-2',content:'主場更新完整條文 丁'}; if(stale&&action==='getSessionAgreement'&&id==='QA-LEG-2')out={...agreements[id],version:'SECOND-4',content:'加報甲再次更新條文 戊'};
 if(action==='registerBundle'){writes.push(p);if(!stale){stale=true;out={error:'套組合約已更新或身分無法確認，請重新讀取後再報名'};}else{submitted=true;out={success:true,bundleGroupId:'QA-GROUP',registrations:sessions.map(x=>({id:'REG-'+x.id,sessionId:x.id,sessionName:x.name,status:'待審核'})),bundleAgreementConsentAccepted:true,bundleCheckboxConsentConfirmed:true,checkboxConsentCount:2,mergedCount:mixed?1:0,merged:mixed?[{id:'REG-QA-LEG-2'}]:[]};}}
 if(action==='register')throw Error('bundle must not submit ordinary single registration');
 return r.fulfill({body:JSON.stringify(out),headers,contentType:'application/json'});
 });
 await page.goto('https://fixture.invalid/?page=session&ses='+s.id+'&tenant=tuibile');await page.locator('#formActivityInfo').getByText(s.name,{exact:true}).waitFor();
 const addon=page.locator('.bundleAddonChk');await addon.waitFor();await addon.check();assert.equal(await page.locator('#submitBtn').innerText(),'送出套組報名');assert.equal(await page.locator('#registrationSigningNext').isVisible(),false);const box=page.locator('#rbBundleAgreementTerms');await box.getByText(/目前無法核對加報場次的完整合約/).waitFor();assert.equal(await box.locator('[data-rb-bundle-agreement]').count(),0);wrong=false;await box.getByRole('button',{name:'重新讀取加報合約'}).click();await box.getByText('加報甲完整條文 乙',{exact:true}).waitFor();await box.getByText('本場未設定報名合約。',{exact:true}).waitFor();
 const agree=box.locator('[data-rb-bundle-agreement="QA-LEG-2"]');assert.equal(await agree.count(),1);assert.doesNotMatch(await box.innerText(),/不應被當成第三場必簽合約/);
 await page.locator('#submitBtn').click();await page.locator('#standardGuestError').getByText('請逐場閱讀並勾選同意加報合約。',{exact:true}).waitFor();assert.equal(writes.length,0);
 await page.locator('#contractCard button').click();await page.locator('#agreementContractText').getByText('主場完整條文 甲',{exact:true}).waitFor();await page.getByRole('button',{name:'已閱讀，返回確認'}).click();await page.locator('#registrationAgreementConfirm').check();
 await agree.check();changed=true;await page.locator('#submitBtn').click();await page.locator('#step1Email').waitFor();await page.locator('#step1Email').fill(member.email);await page.locator('#step1Phone').fill(member.phone);await page.locator('#memberLookupContinueBtn').click();
 await box.getByText('加報甲更新完整條文 丙',{exact:true}).waitFor();assert.equal(await agree.isChecked(),false);
 await page.locator('#submitBtn').click();await page.locator('#formError').getByText(/請先確認各加報合約|請逐場閱讀並勾選/).waitFor();assert.equal(writes.length,0);
 await agree.check();
 // Primary accepted snapshot restored only if identical; if not, require explicit review.
 if(!await page.evaluate(()=>ST._agreementAccepted)){await page.locator('#contractCard button').click();await page.getByRole('button',{name:'已閱讀，返回確認'}).click();await page.locator('#registrationAgreementConfirm').check();}
 await page.locator('#submitBtn').click();await page.locator('#formError').getByText(/您已填寫的資料、日期及附件保留/).waitFor();assert.equal(writes.length,1);await box.getByText('加報甲再次更新條文 戊',{exact:true}).waitFor();assert.equal(await agree.isChecked(),false);assert.equal(await addon.isChecked(),true);assert.equal(await page.locator('#registrationAgreementConfirm').isChecked(),false);await agree.check();await page.locator('#contractCard button').click();await page.locator('#agreementContractText').getByText('主場更新完整條文 丁',{exact:true}).waitFor();await page.getByRole('button',{name:'已閱讀，返回確認'}).click();await page.locator('#registrationAgreementConfirm').check();await page.locator('#submitBtn').click();await page.locator('#regSuccessModal').waitFor();
 assert.equal(writes.length,2);assert.deepEqual(writes[1].agreementVersions,{'QA-LEG-2':'SECOND-4','QA-LEG-3':'','QA-LEG-1':'PRIMARY-2'});assert.equal(writes[0].bundleId,'QA-BUNDLE');assert.equal(writes[0].memberToken,'fixture-token');assert.deepEqual(writes[0].agreementVersions,{'QA-LEG-2':'SECOND-3','QA-LEG-3':'','QA-LEG-1':'PRIMARY-1'});assert.equal(writes[0].agreementVersion,'PRIMARY-1');assert.deepEqual(writes[0].agreementConsent,{'QA-LEG-2':true,'QA-LEG-1':true});assert.deepEqual(writes[1].agreementConsent,{'QA-LEG-2':true,'QA-LEG-1':true});assert.equal(await page.locator('#regSuccessModal [data-2bl-signing-role="registrant"]').count(),0);assert.match(await page.locator('#regSuccessModal').innerText(),/套組報名已送出，等候主辦審核/);assert.doesNotMatch(await page.locator('#regSuccessModal').innerText(),/手寫|待簽|完成簽署/);assert.equal(await page.locator('dialog[aria-label="合約簽署及個資告知"]').count(),0);
 assert.deepEqual(errors,[]);console.log('PASS',width,mixed?'mixed existing + new':'fresh','full per-leg agreements before login, second version changed resets consent, primary exact snapshot, no contract leg empty, retained package after rejected stale contract; updated version map, distinct continuation buttons');
 }finally{await B.close().catch(()=>{})}
 }
})().catch(e=>{console.error(e);process.exit(1)})
