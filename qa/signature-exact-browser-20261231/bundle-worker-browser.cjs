const fs=require('node:fs'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const html=fs.readFileSync(process.env.INDEX||__dirname+'/../sig_rebase_canonical_qa/index.candidate.html','utf8');
assert.equal(createHash('sha1').update('blob '+Buffer.byteLength(html)+'\0').update(html).digest('hex'),'9929b2789761b29016586d2f076e45d8d1f76252');
const {createBundleDb}=require('./native-bundle-db.cjs');
const member={email:'synthetic@example.invalid',phone:'0900000000',name:'合成人員',brand:'合成品牌',source:'members',profileComplete:true,fb:'https://example.invalid/synthetic',sellCat:'文創',invoiceEmail:'synthetic@example.invalid'};
const make=(id,name)=>({id,type:'市集場次',name,venue:'合成場地',description:'合成說明',status:'報名中',registrationOpen:true,agreementRequired:id!=='QA-LEG-3',modules:{},dates:[{date:'2099-03-13',label:'六',start:'14:00',end:'20:00',fee:100}],fee:100,deposit:0});
const sessions=[make('QA-LEG-1','合成主場'),make('QA-LEG-2','合成加報甲'),make('QA-LEG-3','合成加報乙')],s=sessions[0];
const agreements={'QA-LEG-1':{agreementRequired:true,title:'主場完整合約',version:'PRIMARY-1',content:'主場完整條文 甲'},'QA-LEG-2':{agreementRequired:true,title:'加報甲完整合約',version:'SECOND-2',content:'加報甲完整條文 乙'},'QA-LEG-3':{agreementRequired:false,title:'',version:'',content:''}};
const bundle={id:'QA-BUNDLE',name:'合成組合',bundlePrice:250,sessions};
(async()=>{
 for(const width of [390,1280]){
 agreements['QA-LEG-2']={agreementRequired:true,title:'加報甲完整合約',version:'SECOND-2',content:'加報甲完整條文 乙'};const F=await createBundleDb({sessions,member,agreements,bundle});
 const B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args}),ctx=await B.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390}),page=await ctx.newPage(),writes=[],errors=[];
 try{
 await ctx.addInitScript(()=>{window.RB_AGREEMENT_SIGNING_NATIVE_BUNDLE_ENABLED=true;});
 page.on('pageerror',e=>errors.push(String(e)));
 let changed=false,submitted=false;
 await page.route('**/*',async r=>{
 const req=r.request(),url=new URL(req.url());if(req.resourceType()==='document'&&url.host==='fixture.invalid')return r.fulfill({body:html,contentType:'text/html'});if(req.resourceType()==='image')return r.fulfill({body:'',status:404});
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({headers});let p={};try{p=req.postDataJSON()||{}}catch{}const action=p.action||url.searchParams.get('action'),id=p.id||url.searchParams.get('id');
 let out={getMember:member,checkMemberEmailPhone:{exists:true,match:true},memberEmailPhoneLogin:{member,token:'fixture-token'},memberSession:{member},frontBootstrap:{tenant:{name:'測試公司'},events:[],sessions,announcements:[]},getSession:sessions.find(x=>x.id===id),getSessionAgreement:agreements[id],getBundlesPublic:[bundle],getMyRegs:[]}[action]||[];
 if(action==='getSessionAgreement'&&changed&&id==='QA-LEG-2'){agreements[id]={...agreements[id],version:'SECOND-3',content:'加報甲更新完整條文 丙'};out=agreements[id];}
 if(action==='registerBundle'){writes.push(p);submitted=true;out=await F.register(p);}
 if(action?.startsWith('agreementSigning')){const res=await F.signCall(action,p);return r.fulfill({status:res.status,body:await res.text(),contentType:'application/json',headers});}
 if(action==='register')throw Error('bundle must not submit ordinary single registration');
 return r.fulfill({body:JSON.stringify(out),headers,contentType:'application/json'});
 });
 await page.goto('https://fixture.invalid/?page=session&ses='+s.id+'&tenant=tuibile');await page.locator('#formActivityInfo').getByText(s.name,{exact:true}).waitFor();
 const addon=page.locator('.bundleAddonChk');await addon.waitFor();await addon.check();const box=page.locator('#rbBundleAgreementTerms');await box.getByText('加報甲完整條文 乙',{exact:true}).waitFor();await box.getByText('本場未設定報名合約。',{exact:true}).waitFor();
 const agree=box.locator('[data-rb-bundle-agreement="QA-LEG-2"]');assert.equal(await agree.count(),1);
 await page.locator('#submitBtn').click();await page.locator('#standardGuestError').getByText('請逐場閱讀並勾選同意加報合約。',{exact:true}).waitFor();assert.equal(writes.length,0);
 await page.locator('#contractCard button').click();await page.locator('#agreementContractText').getByText('主場完整條文 甲',{exact:true}).waitFor();await page.getByRole('button',{name:/我同意合約/}).click();
 await agree.check();changed=true;await page.locator('#submitBtn').click();await page.locator('#step1Email').waitFor();await page.locator('#step1Email').fill(member.email);await page.locator('#step1Phone').fill(member.phone);await page.locator('#memberLookupContinueBtn').click();
 await box.getByText('加報甲更新完整條文 丙',{exact:true}).waitFor();assert.equal(await agree.isChecked(),false);
 await page.locator('#submitBtn').click();await page.locator('#formError').getByText(/請先確認各加報合約|請逐場閱讀並勾選/).waitFor();assert.equal(writes.length,0);
 await agree.check();
 // Primary accepted snapshot restored only if identical; if not, require explicit review.
 if(!await page.evaluate(()=>ST._agreementAccepted)){await page.locator('#contractCard button').click();await page.getByRole('button',{name:/我同意合約/}).click();}
 await page.locator('#submitBtn').click();await page.locator('#regSuccessModal').waitFor();
 assert.equal(writes.length,1);assert.equal(writes[0].bundleId,'QA-BUNDLE');assert.equal(writes[0].memberToken,'fixture-token');assert.deepEqual(writes[0].agreementVersions,{'QA-LEG-2':'SECOND-3','QA-LEG-3':'','QA-LEG-1':'PRIMARY-1'});assert.equal(writes[0].agreementVersion,'PRIMARY-1');assert.equal(await page.locator('#regSuccessModal [data-2bl-signing-role="registrant"]').count(),2);
 const dlg=page.locator('dialog[aria-label="合約簽署及個資告知"]');
 async function actualSign(id,content,version){
 const b=page.locator('#regSuccessModal [data-2bl-signing-reg="'+id+'"]');await b.click();await dlg.getByRole('button',{name:'寄送本人簽署驗證碼'}).waitFor();assert.equal(await dlg.locator('[aria-label="合約全文"]').innerText(),content);await dlg.getByText('合約版本：'+version,{exact:true}).waitFor();
 await dlg.getByRole('button',{name:'寄送本人簽署驗證碼'}).click();await dlg.getByText(/驗證碼已送至/).waitFor();await dlg.getByRole('textbox',{name:'驗證碼'}).fill(F.codes.at(-1));await dlg.getByRole('button',{name:'確認驗證碼'}).click();await dlg.getByText(/本人驗證完成/).waitFor();await dlg.getByRole('checkbox').check();
 const pad=dlg.locator('canvas');await pad.scrollIntoViewIfNeeded();const box=await pad.boundingBox(),pts=[[.1,.2],[.3,.7],[.45,.3],[.65,.75],[.9,.4]].map(([x,y])=>({x:box.x+x*box.width,y:box.y+y*box.height}));
 if(width===390){const c=await ctx.newCDPSession(page);await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pts[0]]});for(const point of pts.slice(1))await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await c.detach();}else{await page.mouse.move(pts[0].x,pts[0].y);await page.mouse.down();for(const point of pts.slice(1))await page.mouse.move(point.x,point.y,{steps:6});await page.mouse.up();}
 await dlg.getByRole('button',{name:'儲存本人電子簽名'}).click();await dlg.getByText(/已保存電子簽名/).waitFor();await dlg.getByRole('button',{name:'關閉',exact:true}).click();
 }
 await actualSign(F.ids[0],agreements['QA-LEG-1'].content,agreements['QA-LEG-1'].version);
 assert.equal((await F.q('select count(*)::int n from bl_agreement_private.signed_proofs')).rows[0].n,1);
 await actualSign(F.ids[1],agreements['QA-LEG-2'].content,agreements['QA-LEG-2'].version);
 assert.equal((await F.q('select count(*)::int n from bl_agreement_private.signed_proofs')).rows[0].n,2);
 const proofRows=(await F.q('select s.registration_id,s.document,p.mode from bl_agreement_private.signed_proofs p join bl_agreement_private.signing_scopes s on s.id=p.scope_id order by s.registration_id')).rows;
 assert.deepEqual(proofRows.map(x=>x.registration_id),F.ids.slice(0,2));assert.ok(proofRows.every(x=>x.mode==='electronic'));assert.deepEqual(proofRows.map(x=>x.document.version),['PRIMARY-1','SECOND-3']);
 const noContract=await (await F.signCall('agreementSigningRead',{tenant:'tuibile',registrationId:F.ids[2],role:'registrant',memberToken:'fixture-token'})).json();assert.equal(noContract.ok,false);
 await page.locator('#regSuccessModal [data-2bl-signing-reg="'+F.ids[0]+'"]').click();await dlg.getByText(/已保存電子簽名/).waitFor();await dlg.getByRole('button',{name:'關閉',exact:true}).click();
 assert.deepEqual(errors,[]);console.log('PASS',width,'actual browser → candidate planner → exact metadata-confirmed bundle SQL/PGlite → actual signing Worker OTP + hand signatures, per-leg versions and fee retained, no-contract no scope, separate stored proofs and reopen; native request preparation synthetic');
 }finally{await B.close().catch(()=>{});await F.db.close();}
 }
})().catch(e=>{console.error(e);process.exit(1)})
