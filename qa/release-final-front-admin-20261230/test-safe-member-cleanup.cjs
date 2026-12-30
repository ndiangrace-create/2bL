/* Browser QA only; all requests intercepted, no real member or production access. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const html=fs.readFileSync(process.env.ADMIN_INDEX||path.join(__dirname,'admin.html'),'utf8');
const blob=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0').update(x).digest('hex');
assert.equal(blob(html),'2fa7c23c8952fa14972bda1b12984757931771c1');
const origin='https://fixture.invalid', emails={target:'blank@example.invalid',keep:'keep@example.invalid',other:'third@example.invalid',unique:'unique@example.invalid'};
const sample=[
 {email:emails.target,name:'合成空白會員',brandName:'合成空白會員',phone:'0900000000',activityCreditBalance:0},
 {email:emails.keep,name:'合成保留會員',brandName:'合成保留會員',phone:'+886 900 000 000',activityCreditBalance:0},
 {email:emails.other,name:'合成其他紀錄會員',brandName:'合成其他紀錄會員',phone:'0900-000-000'},
 {email:emails.unique,name:'合成單一會員',brandName:'合成單一會員',phone:'0900000009'}
];
async function one(width,role,tenant){
 const B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args}),ctx=await B.newContext({viewport:{width,height:900},isMobile:width<400,hasTouch:width<400});
 let members=structuredClone(sample),generation=1,forceStale=false;const calls=[],errors=[],unexpected=[];
 await ctx.addInitScript(({role,tenant})=>localStorage.setItem('tb_v3',JSON.stringify({email:'admin@example.invalid',token:'fixture-only-admin-token',role,tenantId:tenant})),{role,tenant});
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(String(e)));
 await ctx.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url());
  if(req.resourceType()==='document'&&u.origin===origin)return r.fulfill({body:html,contentType:'text/html'});
  if(req.resourceType()==='script'&&u.origin===origin)return r.fulfill({status:404});
  const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return r.fulfill({headers:cors,status:204});
  let p={};try{p=req.postDataJSON()||{}}catch{}const q=Object.fromEntries(u.searchParams),action=p.action||q.action;
  calls.push({method:req.method(),action,p,q});
  let out=[];
  if(u.pathname.endsWith('/admin/me'))out={email:'admin@example.invalid',display_name:'合成管理員',normalized_role:role,tenant_id:role==='platform_super_admin'?'platform':tenant,authorization:{role,scopeType:role==='platform_super_admin'?'platform':'tenant',allowedSessionIds:null,capabilities:{canPlatform:role==='platform_super_admin',canManageTenantSettings:true,canManageRegistrations:true}}};
  else if(action==='getMembers')out=members;
  else if(action==='getSessionDashboard')out=[{id:'QA-SESSION',type:'市集場次',name:'合成場次',venue:'合成地點',status:'報名中',dates:[{date:'2099-03-13',start:'14:00',end:'20:00',fee:100}],fee:100,deposit:0,eventId:'QA-EVENT',limit:20,modules:{}}];
  else if(action==='adminPreviewSafeMemberCleanup'){
   const t=p.targetEmail,k=p.keepEmail;
   assert.equal(p.tenant,'tuibile');assert.equal(p.token,'fixture-only-admin-token');assert.equal(role,'platform_super_admin');
   assert.ok([emails.target,emails.keep,emails.other].includes(t)&&[emails.target,emails.keep,emails.other].includes(k)&&t!==k);
   if(t!==emails.target)out={ok:true,target:t,keep:k,permitted:false,blocked:['已有合成報名紀錄'],keptRecords:[]};
   else out={ok:true,target:t,keep:k,permitted:true,blocked:[],keptRecords:['合成保留的歷史報名'],expected:'fixture-proof-'+generation+'-'+k};
  }else if(action==='adminRemoveSafeDuplicateMember'){
   assert.equal(role,'platform_super_admin');assert.equal(p.targetEmail,emails.target);assert.equal(p.confirmation,emails.target);assert.equal(p.tenant,'tuibile');assert.equal(p.token,'fixture-only-admin-token');
   if(forceStale){forceStale=false;generation++;out={success:false,error:'合成檢查已過期，請重新檢查'};}
   else{assert.equal(p.expected,'fixture-proof-'+generation+'-'+p.keepEmail);assert.ok([emails.keep,emails.other].includes(p.keepEmail));members=members.filter(x=>x.email!==emails.target);out={success:true,removed:emails.target};}
  }else if(action&&/(remove|delete|register|update|save|adjust)/i.test(action))unexpected.push(action);
  return r.fulfill({headers:cors,body:JSON.stringify(out),contentType:'application/json'});
 });
 try{
  await page.goto(origin+'/admin.html?tenant='+tenant);await page.getByText('合成場次',{exact:true}).first().waitFor({timeout:15000});await page.locator('#tab-members').click();await page.getByText(emails.target,{exact:true}).waitFor();
  const button=e=>page.locator('[data-member-cleanup-open="'+e+'"]');const remove=page.locator('[data-member-cleanup-remove]'),preview=page.locator('[data-member-cleanup-preview]'),select=page.locator('#safe-member-keep');
  if(role!=='platform_super_admin'||tenant!=='tuibile'){
   assert.equal(await page.locator('[data-member-cleanup-open]').count(),0);
   assert.equal(calls.filter(x=>String(x.action).includes('SafeMember')).length,0);
   assert.deepEqual(members,sample);console.log('PASS',width,role,tenant,'no cleanup access');return;
  }
  assert.equal(await page.locator('[data-member-cleanup-open]').count(),3);assert.equal(await button(emails.unique).count(),0);
  await button(emails.keep).click();await select.selectOption(emails.target);await preview.click();await page.getByText('不能刪除：已有合成報名紀錄',{exact:true}).waitFor();
  assert.equal(await remove.count(),0);
  await page.evaluate(()=>closeAllPanels());
  // Search hides peers visually, but duplicate count still covers the full loaded list.
  await page.locator('#memberSearch').fill(emails.target);assert.equal(await button(emails.target).count(),1);await button(emails.target).click();
  await select.selectOption(emails.keep);await preview.click();await remove.waitFor();assert.equal(await page.getByText('未查到關聯紀錄',{exact:true}).count(),1);
  // Changing the retained account invalidates the original preview, before a delete can occur.
  await select.selectOption(emails.other);assert.equal(await remove.count(),0);await preview.click();await remove.waitFor();
  let count=0;
  const cancel=page.waitForEvent('dialog');const cancelClick=remove.click();const cd=await cancel;assert.match(cd.message(),/刪除：blank@example.invalid/);assert.match(cd.message(),/保留：third@example.invalid/);await cd.dismiss();await cancelClick;assert.equal(calls.filter(x=>x.action==='adminRemoveSafeDuplicateMember').length,0);
  // Backend synthetic stale preview blocks the actual requested deletion.
  forceStale=true;const stale=page.waitForEvent('dialog');const staleClick=remove.click();await (await stale).accept();await staleClick;await page.getByText('合成檢查已過期，請重新檢查',{exact:true}).waitFor();
  assert.deepEqual(members,sample);assert.equal(calls.filter(x=>x.action==='adminRemoveSafeDuplicateMember').length,1);assert.equal(await remove.count(),0);
  await select.selectOption(emails.keep);await preview.click();await remove.waitFor();const yes=page.waitForEvent('dialog');const yesClick=remove.click();await (await yes).accept();await yesClick;
  await page.getByText('已刪除指定空白會員；保留帳號未變更。',{exact:true}).waitFor();
  assert.equal(await page.getByText(emails.target,{exact:true}).count(),0);await page.locator('#memberSearch').fill('');await page.getByText(emails.keep,{exact:true}).waitFor();
  assert.deepEqual(members,sample.filter(x=>x.email!==emails.target));assert.equal(calls.filter(x=>x.action==='adminRemoveSafeDuplicateMember').length,2);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  console.log('PASS',width,'original member navigation + same/normalized phone, filtered list, protected history blocked, changed keep clears preview, cancel sends no delete, stale response preserves all data, final synthetic delete removes only chosen blank and keeps original records');
 }finally{await B.close().catch(()=>{});}
}
(async()=>{for(const w of [390,1280]){await one(w,'platform_super_admin','tuibile');await one(w,'organizer_owner','tuibile');await one(w,'platform_super_admin','otherfixture');}})().catch(e=>{console.error(e);process.exitCode=1;});
