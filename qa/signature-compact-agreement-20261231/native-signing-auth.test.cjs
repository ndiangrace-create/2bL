const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const baseline=fs.readFileSync(process.env.BASELINE_INDEX||path.join(__dirname,'baseline-index.html'),'utf8'),candidate=fs.readFileSync(process.env.FRONTEND_INDEX||path.join(__dirname,'index.html'),'utf8');
const blob=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0').update(x).digest('hex');
assert.equal(blob(baseline),'cb361bb6e5f748b2311294c0f29bf9fbc4e31313');assert.equal(blob(candidate),'1dcb0cc02084535931b5cea1af167d871dad1714');
const member={email:'synthetic@example.invalid',phone:'0900000000',name:'合成人員',brand:'合成品牌',source:'members',profileComplete:true,fb:'https://example.invalid/synthetic',sellCat:'文創',invoiceEmail:'synthetic@example.invalid'};
const fixture={id:'QA-OUTSIDE',type:'市集場次',agreementRequired:true,name:'合成普通市集',venue:'測試地點',description:'僅合成資料',status:'報名中',registrationOpen:true,modules:{foodSafetyProof:true,registrationStallCategory:{enabled:true,options:['文創攤','餐飲桌攤'],rules:[{option:'文創攤'},{option:'餐飲桌攤',kind:'food'}]}},dates:[{date:'2099-01-16',label:'六',start:'14:00',end:'20:00',fee:750},{date:'2099-01-17',label:'日',start:'14:00',end:'20:00',fee:750}],fee:750,deposit:500};
async function run(html,width,duplicate=false){
 const B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args}),page=await B.newPage({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390}),writes=[],errors=[];page.on('pageerror',e=>errors.push(String(e)));
 let accepted=false,capState='on';const mineCalls=[];
 const reg={id:'REG_FIXTURE_QA',sessionId:fixture.id,sessionName:fixture.name,status:'待審核',total:1250};
 await page.route('**/*',r=>{
  const req=r.request(),url=new URL(req.url());if(req.resourceType()==='document'&&url.host==='fixture.invalid')return r.fulfill({body:html,contentType:'text/html'});if(req.resourceType()==='image')return r.fulfill({body:'',status:404});
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return r.fulfill({headers});let p={};try{p=req.postDataJSON()||{}}catch{}const action=p.action||url.searchParams.get('action');
  let out={agreementSigningCapabilities:{ok:true,agreementSigningMineEnabled:true,agreementSigningNativeEnabled:true,agreementSigningNativeBundleEnabled:true},getMember:member,checkMemberEmailPhone:{exists:true,match:true},memberEmailPhoneLogin:{member,token:'fixture-token'},memberSession:{member},frontBootstrap:{tenant:{name:'測試公司'},events:[],sessions:[fixture],announcements:[]},getSession:(p.id||url.searchParams.get('id'))===fixture.id?fixture:null,getSessionAgreement:{agreementRequired:true,title:'完整單場合約',content:'合成原文條款',version:'NATIVE-V1'},getBundlesPublic:[],getMyRegs:accepted||duplicate?[reg]:[]}[action]||[];
  if(action==='agreementSigningCapabilities'&&capState==='unknown')return r.fulfill({status:503,body:'{"ok":false,"code":"unavailable"}',contentType:'application/json',headers});
  if(action==='agreementSigningMine'){mineCalls.push(p.sessionId);out={ok:true,complete:true,records:p.sessionId===fixture.id&&accepted?[{registrationId:reg.id,agreementSigningAvailable:true,agreementSigningRole:'registrant',agreementSigningState:'unsigned',electronicAllowed:true}]:[]};}
  if(action==='register'){writes.push(p);accepted=true;out={success:true,id:reg.id,status:'待審核',total:1250,agreementSigning:{registrationId:reg.id,agreementSigningAvailable:true,agreementSigningRole:'registrant'}};}
  return r.fulfill({body:JSON.stringify(out),contentType:'application/json',headers});
 });
 try{
  await page.goto('https://fixture.invalid/?page=session&ses='+fixture.id+'&tenant=tuibile');await page.locator('#formActivityInfo').getByText(fixture.name,{exact:true}).waitFor();
  assert.equal(await page.locator('#foodSafetyChoice').count(),0);
  await page.locator('#dp_0').check();await page.locator('#stallCategory_0').selectOption('文創攤');await page.locator('#submitBtn').click();await page.locator('#step1Email').waitFor();await page.locator('#step1Email').fill(member.email);await page.locator('#step1Phone').fill(member.phone);await page.locator('#memberLookupContinueBtn').click();
  if(duplicate){await page.getByText(/已經報名過|已報名過此場次|你已報名|您已報名/).first().waitFor({timeout:15000});assert.equal(writes.length,0);return {writes,errors};}
  await page.locator('#f_email').waitFor({state:'attached'});
  await page.locator('#contractCard button').click();await page.locator('#agreementContractText').getByText('合成原文條款',{exact:true}).waitFor();await page.getByRole('button',{name:/已閱讀並同意/}).click();
  capState='unknown';await page.locator('#submitBtn').click();await page.locator('#formError').getByText(/暫時無法確認本次合約簽署服務/).waitFor();assert.equal(writes.length,0);capState='on';
  await page.evaluate(()=>localStorage.removeItem('2bl_member_token'));await page.locator('#submitBtn').click();await page.locator('#formError').getByText(/請先以本人會員帳號完成登入/).waitFor();assert.equal(writes.length,0);
  await page.evaluate(()=>memberSaveToken('fixture-token'));await page.locator('#submitBtn').click();
  try{await page.locator('#regSuccessModal').waitFor({timeout:12000});}catch(e){console.log('synthetic form validation:',await page.locator('#formError').innerText().catch(()=>''));throw e;}
  assert.equal(writes.length,1);assert.equal(writes[0].sessionId,fixture.id);assert.equal(writes[0].email,member.email);assert.equal(writes[0].tenant,'tuibile');
  assert.equal('foodSafetyProof' in writes[0],false);assert.equal(writes[0].memberToken,'fixture-token');assert.equal(writes[0].agreementVersion,'NATIVE-V1');assert.equal(await page.locator('#regSuccessModal [data-2bl-signing-role="registrant"]').count(),1);await page.locator('#regSuccessModal').getByRole('button',{name:'查看我的紀錄'}).click();await page.locator('#rbMemberSigningMine [data-2bl-signing-role=registrant]').waitFor();assert.ok(mineCalls.includes(fixture.id));assert.ok(mineCalls.every(x=>[fixture.id,'SES_46f5567c897d42a181d6'].includes(x)));if(html===candidate)assert.deepEqual(errors,[]);else assert.ok(errors.every(e=>e==='ReferenceError: stopLogoHold is not defined'));
  return {writes,errors};
 }finally{await B.close().catch(()=>{});}
}
(async()=>{for(const w of [390,1280]){const b=await run(candidate,w);assert.deepEqual(b.errors,[]);console.log('PASS',w,'native signature flag: actual guest login and exact agreement snapshot; missing token refuses before submit; one native submit authenticated token and exact revision; eligible post-submit continuation');}})().catch(e=>{console.error(e);process.exit(1)});
