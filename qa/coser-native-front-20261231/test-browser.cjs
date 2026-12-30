const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('/opt/codex/cua_node/lib/node_modules/playwright');
const html=fs.readFileSync(process.env.INDEX||__dirname+'/index.pinned.html','utf8');
const fixture={id:'SES_46f5567c897d42a181d6',type:'活動報名',name:'測試活動',venue:'合成場地',description:'合成說明',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:300}],fee:300,deposit:0};
const rid='00000000-0000-4000-8000-000000000001',rid2='00000000-0000-4000-8000-000000000002',rid3='00000000-0000-4000-8000-000000000003',rid4='00000000-0000-4000-8000-000000000004';
const entries=[{receipt:rid,kind:'solo',status:'accepted',summary:'合成單人'},{receipt:rid,kind:'debut',status:'accepted',summary:'合成亮相'},{receipt:rid2,kind:'talent',status:'pending',summary:'合成達人'},{receipt:rid3,kind:'photographer',status:'accepted',summary:'合成攝影'},{receipt:rid4,kind:'duo',status:'supplement',summary:'合成雙人'}];
const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true},competitionPricing:{active:true,revision:'price-test',duo:300,solo:150}};
for(const k of ['duo','solo','talent','debut','photographer'])cfg[k]={open:false,rule:'說明 '+k+'\n\n【幻日祭活動規範合約｜261230-2】\n合成共用合約',version:k+'-backend-v2'};
cfg.photographer.availableDates=['2027-03-13'];
const member={id:'synthetic',email:'synthetic@example.invalid',phone:'0900000000',name:'合成帳戶',brand:'合成品牌'};
const paidId='REG-COSER-'+rid.replaceAll('-','')+'-solo';
const native={id:paidId,sessionId:fixture.id,sessionName:'合成活動',status:'已錄取',payStatus:'未繳費',total:150,paid:0,due:150,activityCreditBalance:0};
(async()=>{
 const width=Number(process.env.WIDTH||390),browser=await chromium.launch({executablePath:'/tmp/chromium',args:['--no-sandbox'],headless:true}),ctx=await browser.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390});
 await ctx.addInitScript(()=>{if(location.hostname==='fixture.invalid')localStorage.setItem('2bl_member_token','synthetic-fixture-token')});
 const page=await ctx.newPage(),requests=[],errors=[];let payment='due',nativeRows=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*', async route=>{
  const req=route.request(),u=new URL(req.url());if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return route.fulfill({body:html,contentType:'text/html'});
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return route.fulfill({headers,body:''});
  let data={};try{data=req.postDataJSON()||{};}catch{}
  const action=data.action||u.searchParams.get('action');requests.push(action);
  let out={frontBootstrap:{tenant:{name:'測試'},events:[],sessions:[fixture],announcements:[]},getSession:fixture,getSessionAgreement:{agreementRequired:false},getBundlesPublic:[],memberSession:{member},getMyRegs:nativeRows,memberNotifications:[],coserSettings:cfg,coserMine:{entries},coserPaymentRead:{ok:true,state:payment,canReport:true,dueTwd:150,paymentLineCardText:payment==='reported'?'合成付款卡片｜收件編號 '+rid+'｜金額150':'',bank:{bankName:'合成銀行',accountName:'合成收款人',accountNumber:'00000000000'}}}[action]||[];
  if(action==='coserPaymentReport'){assert.equal(data.reference,'12345');assert.equal(data.receiptId,rid);assert.equal(data.kind,'solo');payment='reported';out={ok:true,state:'reported'};}
  return route.fulfill({body:JSON.stringify(out),headers,contentType:'application/json'});
 });
 await page.goto('https://fixture.invalid/?page=member&tenant=tuibile');
 await page.locator('#myRegsList').waitFor({state:'visible'});
 await page.waitForTimeout(800);
 const expectFixed=process.env.FIXED==='1';
 if(!expectFixed){assert.match(await page.locator('#myRegsList').innerText(),/目前沒有報名紀錄/);assert.equal(requests.includes('coserMine'),false);console.log('PROVED baseline missing member record projection despite fixture 5 entries, actual 我的紀錄 browser');}
 else {await page.locator('[data-coser-member-card]').first().waitFor();assert.equal(await page.locator('[data-coser-member-card]').count(),5);assert.equal(requests.includes('coserMine'),true);console.log('PASS member-only 5 receipt/kind cards');}
 // Add native paid-contest row; older public generic card redirects to closed form.
 nativeRows.push(native);
 await page.evaluate(()=>safeGetMyRegs(ST.memberEmail));
 if(!expectFixed){
  await page.getByRole('button',{name:'查看原報名與付款狀態'}).click();
  await page.getByText('目前尚未開放報名。以下僅供查看。',{exact:true}).waitFor();
  assert.equal(await page.getByText('我的全國賽報名與繳費',{exact:true}).count(),0);
  assert.equal(requests.includes('coserPaymentRead'),false);
  console.log('PROVED baseline all options closed blocks prior accepted participant payment from native 我的紀錄');
 }else{
  const solo=page.locator('[data-coser-member-card][data-coser-kind="solo"]');
  await solo.getByText('查看繳費狀態',{exact:true}).click();
  await solo.getByText(/應繳 NT\$ 150/).waitFor();
  await solo.getByRole('textbox',{name:'轉出帳號末五碼'}).fill('12345');
  await solo.getByRole('button',{name:'回報付款',exact:true}).click();
  await solo.getByText(/已回報付款/).waitFor();
  assert.equal(await solo.getByText(/已回報付款/).count(),1);assert.equal(await solo.getByRole('button',{name:'複製付款卡片',exact:true}).count(),1);
  assert.ok(!await page.getByText('查看原報名與付款狀態',{exact:true}).isVisible());
  assert.equal(await page.locator('[data-coser-member-card]').count(),5);
  await page.evaluate(()=>memberLogout());
  assert.equal(await page.locator('[data-coser-member-card]').count(),0);
  console.log('PASS accepted payment even all registration closed, report mock, dedupe, logout clear');
 }
 assert.ok(!requests.some(a=>a==='coserSubmit'));await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
