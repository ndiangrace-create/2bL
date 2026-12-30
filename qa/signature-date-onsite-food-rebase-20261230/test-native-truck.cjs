const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const baseline=fs.readFileSync(process.env.BASELINE_INDEX||path.join(__dirname,'baseline-index.html'),'utf8'),candidate=fs.readFileSync(process.env.FRONTEND_INDEX||path.join(__dirname,'index.html'),'utf8');
const blob=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0').update(x).digest('hex');
assert.equal(blob(baseline),'865729a055b256414083e5a36bfbbcc2d5e1dd19');assert.equal(blob(candidate),'4c9158cccb27b3118632dcb8b98b80199c9c3958');
const member={email:'synthetic@example.invalid',phone:'0900000000',name:'合成人員',brand:'合成品牌',source:'members',profileComplete:true,fb:'https://example.invalid/synthetic',sellCat:'文創',invoiceEmail:'synthetic@example.invalid'};
const fixture={id:'SES_5c1f464a6844423b9bc3',type:'市集場次',name:'合成普通市集',venue:'測試地點',description:'僅合成資料',status:'報名中',registrationOpen:true,modules:{foodSafetyProof:true,registrationStallCategory:{enabled:true,options:['文創攤','餐飲桌攤','餐車'],rules:[{option:'文創攤'},{option:'餐飲桌攤',kind:'food'},{option:'餐車',kind:'truck'}]}},dates:[{date:'2099-01-16',label:'六',start:'14:00',end:'20:00',fee:750},{date:'2099-01-17',label:'日',start:'14:00',end:'20:00',fee:750}],fee:750,deposit:500};
async function run(html,width,duplicate=false){
 const B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args}),page=await B.newPage({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390}),writes=[],errors=[];page.on('pageerror',e=>errors.push(String(e)));
 let accepted=false;
 const reg={id:'REG_FIXTURE_QA',sessionId:fixture.id,sessionName:fixture.name,status:'待審核',total:1250};
 await page.route('**/*',r=>{
  const req=r.request(),url=new URL(req.url());if(req.resourceType()==='document'&&url.host==='fixture.invalid')return r.fulfill({body:html,contentType:'text/html'});if(req.resourceType()==='image')return r.fulfill({body:'',status:404});
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return r.fulfill({headers});let p={};try{p=req.postDataJSON()||{}}catch{}const action=p.action||url.searchParams.get('action');
  let out={getMember:member,checkMemberEmailPhone:{exists:true,match:true},memberEmailPhoneLogin:{member,token:'fixture-token'},memberSession:{member},frontBootstrap:{tenant:{name:'測試公司'},events:[],sessions:[fixture],announcements:[]},getSession:(p.id||url.searchParams.get('id'))===fixture.id?fixture:null,getSessionAgreement:{agreementRequired:false},getBundlesPublic:[],getMyRegs:accepted||duplicate?[reg]:[]}[action]||[];
  if(action==='register'){writes.push(p);accepted=true;out={success:true,id:reg.id,status:'待審核',total:1250};}
  return r.fulfill({body:JSON.stringify(out),contentType:'application/json',headers});
 });
 try{
  await page.goto('https://fixture.invalid/?page=session&ses='+fixture.id+'&tenant=tuibile');await page.locator('#formActivityInfo').getByText(fixture.name,{exact:true}).waitFor();
  await page.locator('#foodSafetyChoice').waitFor({state:'attached'});
  await page.locator('#dp_0').check();await page.locator('#stallCategory_0').selectOption('餐車');await page.locator('#stall_rule_truck_length_0').fill('500');await page.locator('#stall_rule_truck_width_0').fill('200');await page.locator('#stall_rule_truck_space_0').fill('展開600×300');const pdf=Buffer.from('%PDF-1.7\nsynthetic only\n%%EOF');await page.locator('#foodSafetyFile').setInputFiles({name:'QA.pdf',mimeType:'application/pdf',buffer:pdf});const img=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5RUAAAAASUVORK5CYII=','base64');await page.locator('#stallPhotoUpload').setInputFiles({name:'QA-truck.png',mimeType:'image/png',buffer:img});await page.locator('#submitBtn').click();await page.locator('#step1Email').waitFor();await page.locator('#step1Email').fill(member.email);await page.locator('#step1Phone').fill(member.phone);await page.locator('#memberLookupContinueBtn').click();
  if(duplicate){await page.getByText(/已經報名過|已報名過此場次|你已報名|您已報名/).first().waitFor({timeout:15000});assert.equal(writes.length,0);return {writes,errors};}
  await page.locator('#f_email').waitFor({state:'attached'});await page.locator('#submitBtn').click();
  try{await page.locator('#regSuccessModal').waitFor({timeout:12000});}catch(e){console.log('synthetic form validation:',await page.locator('#formError').innerText().catch(()=>''));throw e;}
  assert.equal(writes.length,1);assert.equal(writes[0].sessionId,fixture.id);assert.equal(writes[0].email,member.email);assert.equal(writes[0].tenant,'tuibile');
  assert.equal(writes[0].foodSafetyProof.declared,'yes');assert.match(writes[0].foodSafetyProof.data,/^data:application\/pdf;base64,/);assert.equal(writes[0].foodSafetyProof.data.split(',')[1],pdf.toString('base64'));assert.match(JSON.stringify(writes[0]),/fengleTruckLengthCm/);if(html===candidate)assert.deepEqual(errors,[]);else assert.ok(errors.every(e=>e==='ReferenceError: stopLogoHold is not defined'));
  return {writes,errors};
 }finally{await B.close().catch(()=>{});}
}
(async()=>{for(const w of [390,1280]){const a=await run(baseline,w),b=await run(candidate,w);assert.deepEqual(a.writes,b.writes);assert.equal(JSON.stringify(a.writes),JSON.stringify(b.writes));assert.deepEqual(b.errors,[]);console.log('PASS',w,'scoped food truck actual synthetic native guest login + successful fixture submit payload byte-equivalent to live, one registration, exact PDF and truck size');}})().catch(e=>{console.error(e);process.exit(1)});
