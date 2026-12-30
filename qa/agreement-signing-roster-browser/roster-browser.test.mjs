import fs from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import {createServer} from 'node:http';import assert from 'node:assert/strict';
const here=fileURLToPath(new URL('.',import.meta.url)),backend=path.resolve(process.env.BACKEND_DIR||path.join(here,'backend'));
const adminFile=path.resolve(process.env.ADMIN_INDEX||path.join(here,'admin.roster-candidate.html')),frontFile=path.resolve(process.env.FRONTEND_INDEX||path.join(here,'../signing_combo_pr152_qa/index.signature-pr152-candidate.html'));
const width=Number(process.env.WIDTH||390),require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const front=fs.readFileSync(frontFile,'utf8'),admin=fs.readFileSync(adminFile,'utf8'),source=fs.readFileSync(path.join(backend,'roster.http.integration.test.mjs'),'utf8');
assert.equal(blob(front),'4025c734129fc771eff791e105c5119db326bf09');assert.equal(blob(admin),'55d0261b4f1596a07989622232d0e5becd177df0');assert.equal(blob(source),'15dfaef53af91fed428c8ab51de5b6292ed28a88');
const pins=[["adapter.sql","3dae4f3a688b867b14345bf22d56c01caab14b00"],["coser-link.mjs","c5902f4bb8111f4476f41e394146bca7aa7d8978"],["coser-receive-hook.mjs","7ac52ae9e3dea7d09714cda9138224306903e302"],["coser-receive.sql","26902ea5d29288c3f1e7feacd2e0c68f403aec70"],["invite.mjs","6b8bf8d02eed99f1681a40130112f1547d82a617"],["invite.sql","b32b7d4615f7f4f488002dc2c1f573dc889f4fc0"],["native-integration.mjs","32f627b6b3e05dddaa881d2ce37ee38cc05bbe46"],["native-link.mjs","4674184102481547150b4bc61dc308e5e7904d56"],["native-link.sql","e08c6e84b9860f5cf70156d1f607e58def506bce"],["patch-tracked-native.mjs","5ced4050d7b57bc7751a891cb2677147f60a67d8"],["phase2.integration.test.mjs","e28e7eff77e2776c2cdb2a027d89f62a2c4f551f"],["privacy-canonical.mjs","e8187b8040bbe2def31ccbce53b4abf2538561fd"],["private-proof.sql","be124df418ba99149a00b65234a3d6dd8d273ba3"],["roster.http.integration.test.mjs","15dfaef53af91fed428c8ab51de5b6292ed28a88"],["roster.mjs","cca5f67e6e724942fcc02e08bbaafb95e8f83a04"],["roster.sql","c565a0407ef161e6cded5349245b2cf9dfc84b06"],["service.mjs","13da468d819ef0af18102a9ee5a7e5f086efe6e8"],["tracked-coser-fixture.sql","f62882be2b92dc039db7381b5154e2bc515ecf43"],["worker-adapter.mjs","561c6c9cf5436bedea4c8e4c622571ffe2c18bdf"]];
for(const [name,expected] of pins)assert.equal(blob(fs.readFileSync(path.join(backend,name),'utf8')),expected,'Backend blob changed: '+name);
const scratch=fs.mkdtempSync(path.join(tmpdir(),'2bl-roster-ui-'));const listen=s=>new Promise((res,rej)=>s.once('error',rej).listen(0,'127.0.0.1',()=>res('http://127.0.0.1:'+s.address().port)));
const close=s=>new Promise(res=>{s.close(res);s.closeAllConnections();});let app,api,browser,F;
try{
 let frontHtml,adminHtml;
 app=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1'); const isDoc=req.headers['sec-fetch-dest']==='document'||String(req.headers.accept||'').includes('text/html');
  if(!isDoc){res.writeHead(404,{'Content-Type':'text/plain'});res.end('isolated fixture has no external assets');return;}
  res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(u.pathname==='/admin.html'?adminHtml:frontHtml);
 });
 const appOrigin=await listen(app);
 const stop=source.indexOf('const p1={tenant:t,registrationId:saved.receipt');assert.ok(stop>0);
 let setup=source.slice(0,stop).replace("from '@electric-sql/pglite'",'from '+JSON.stringify(pathToFileURL(path.join(backend,'node_modules/@electric-sql/pglite/dist/index.js')).href)).replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(path.resolve(backend,p)).href)).replace("allowedOrigin:o=>o==='https://fixture.invalid'","allowedOrigin:o=>o==="+JSON.stringify(appOrigin));
 // Extra synthetic eligible projection: 14 before team (forces print page boundary) plus 100 after (forces actual API page 2).
 const anchor="return [\n row(saved.receipt,'duo-2'";assert.equal(setup.split(anchor).length,2);
 setup=setup.replace(anchor,"return [\n ...Array.from({length:14},(_,i)=>row('0000000000000_'+String(i).padStart(3,'0'),'registrant','P-'+i,'前置測試'+i,false)),\n ...Array.from({length:100},(_,i)=>row('zz_tail_'+String(i).padStart(3,'0'),'registrant','T-'+i,'後置測試'+i,false)),\n row(saved.receipt,'duo-2'");
 setup+="\nexport {db,q,count,env,saved,legSaved,worker,codes,a,b,t,s,v,dates,canonical,cfg,verifyMemberSessionToken,paperPending,paperRow};\n";
 const f=path.join(scratch,'setup.mjs');fs.writeFileSync(f,setup);process.chdir(backend);F=await import(pathToFileURL(f).href);
 const receipt=F.saved.receipt,legacy=F.legSaved.receipt;assert.equal(await F.count('bl_agreement_private.signed_proofs'),0);
 const ses={id:F.s,type:'活動報名',name:'合成幻日祭',venue:'合成場地',description:'合成測試',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:F.dates.map(date=>({date,start:'14:00',end:'20:00',fee:300})),fee:300,deposit:0,eventId:'FIXTURE-EVENT',limit:500};
 let oneDay=false;
 const publicCfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true},competitionPricing:{active:true,revision:'fixture',duo:300,solo:150},duo:{open:true,rule:F.cfg.duo.rule,version:F.v}};
 let apiOrigin;const actions=[],errors=[];
 async function call(action,p){return (await F.worker.fetch(new Request(apiOrigin+'/?action='+action,{method:'POST',headers:{origin:appOrigin,'content-type':'application/json'},body:JSON.stringify({action,...p})}),F.env)).json();}
 const own=(token,role)=>({tenant:F.t,registrationId:receipt,role,memberToken:token});
 api=createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,apiOrigin),chunks=[];for await(const c of req)chunks.push(c);const bytes=Buffer.concat(chunks),d=bytes.length?JSON.parse(bytes.toString()):{},q=Object.fromEntries(u.searchParams),action=q.action||d.action;
   if(action?.startsWith('agreementSigning')){
    if(req.method==='POST') {assert.equal(q.action,d.action,'signing route must identify action in URL and body');actions.push({action,tenant:d.tenant,sessionId:d.sessionId,date:d.activityDate,role:d.role,token:d.token,cursor:d.cursor,memberToken:d.memberToken});}
    const wr=await F.worker.fetch(new Request(u,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:bytes}:{})}),F.env);
    res.writeHead(wr.status,Object.fromEntries(wr.headers));res.end(Buffer.from(await wr.arrayBuffer()));return;
   }
   const cors={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Content-Type':'application/json'};
   if(req.method==='OPTIONS'){res.writeHead(204,cors);res.end();return;}
   let out=[]; const token=d.memberToken||q.memberToken;
   if(u.pathname.endsWith('/admin/me')){out={email:'staff@example.invalid',display_name:'合成管理員',normalized_role:'platform_super_admin',tenant_id:'platform',authorization:{role:'platform_super_admin',scopeType:'platform',allowedSessionIds:null,capabilities:{canPlatform:true,canManageTenantSettings:true,canManageRegistrations:true,canManageOnsite:true}}};}
   else if(action==='getSessionDashboard')out=[{...ses,dates:oneDay?[ses.dates[0]]:ses.dates}];
   else if(action==='frontBootstrap')out={tenant:{name:'測試'},sessions:[ses],events:[],announcements:[]};
   else if(action==='getSession')out=q.id===ses.id?ses:null;
   else if(action==='getSessionAgreement')out={agreementRequired:false};
   else if(action==='coserSettings')out=publicCfg;
   else if(action==='memberSession'){const x=await F.verifyMemberSessionToken(F.env,F.t,token);out=x?{member:{...x.member,id:x.email,phone:'0900000000'}}:{error:'invalid'};}
   else if(action==='coserMine'){const role=token==='p1'?'duo-1':token==='p2'?'duo-2':null;const x=role?await call('agreementSigningRead',own(token,role)):null;out={entries:x?.ok?[{kind:'duo',status:'pending',receipt,agreementSigning:{registrationId:receipt,agreementSigningAvailable:true,agreementSigningRole:role}}]:[]};}
   res.writeHead(200,cors);res.end(JSON.stringify(out));
  }catch(e){errors.push(String(e));res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"fixture"}');}
 });
 apiOrigin=await listen(api);frontHtml=front.replace("const API_BASE = 'https://2bl-v7.ndiangrace.workers.dev';","const API_BASE = '"+apiOrigin+"';");
 const apiLine="const API = (location.protocol==='https:' && /(^|\\.)2b-love\\.com$/i.test(location.hostname)) ? (location.origin+'/s/api') : 'https://2bl-v7.ndiangrace.workers.dev';";assert.equal(admin.split(apiLine).length,2);adminHtml=admin.replace(apiLine,"const API = '"+apiOrigin+"';");
 const startBrowser=async()=>{if(browser)await browser.close().catch(()=>{});browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args.filter(x=>x!=='--disable-web-security'),headless:true});};const errorsBrowser=[];
 const route=ctx=>ctx.route('**/*',r=>[appOrigin,apiOrigin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
 async function memberSign(token,role,email){
  await startBrowser();const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390});await route(ctx);await ctx.addInitScript(t=>localStorage.setItem('2bl_member_token',t),token);
  const page=await ctx.newPage();page.on('pageerror',e=>errorsBrowser.push(String(e)));await page.goto(appOrigin+'/?page=session&ses='+F.s+'&tenant='+F.t);
  const b=page.locator('[data-2bl-signing-role="'+role+'"]');await b.waitFor({state:'visible',timeout:15000});await b.click();
  const dlg=page.locator('dialog[aria-label="合約簽署及個資告知"]');await dlg.getByRole('button',{name:'寄送本人簽署驗證碼'}).click();
  await dlg.getByText(/驗證碼已送至/).waitFor();assert.match(F.codes[email],/^\d{6}$/);await dlg.getByRole('textbox',{name:'驗證碼'}).fill(F.codes[email]);await dlg.getByRole('button',{name:'確認驗證碼'}).click();await dlg.getByText(/本人驗證完成/).waitFor();
  await dlg.getByRole('checkbox').check();const pad=dlg.locator('canvas');await pad.scrollIntoViewIfNeeded();const box=await pad.boundingBox();
  const p=[[.14,.28],[.25,.62],[.43,.24],[.55,.68],[.75,.40]].map(([x,y])=>({x:box.x+box.width*x,y:box.y+box.height*y}));
  if(width===390){const c=await ctx.newCDPSession(page);await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p[0]]});for(const point of p.slice(1))await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await c.detach();}
  else {await page.mouse.move(p[0].x,p[0].y);await page.mouse.down();for(const point of p.slice(1))await page.mouse.move(point.x,point.y,{steps:6});await page.mouse.up();}
  await dlg.getByRole('button',{name:'儲存本人電子簽名'}).click();await dlg.getByText(/已保存電子簽名/).waitFor({timeout:15000});await ctx.close();
 }
 await memberSign('p1','duo-1',F.a);assert.equal((await call('agreementSigningRead',own('p2','duo-2'))).state,'unsigned');
 const paper={tenant:F.t,registrationId:F.paperRow.id,role:'registrant',memberToken:'p1',revision:F.paperPending.revision};
 assert.equal((await call('agreementSigningSubmit',{...paper,requestId:crypto.randomUUID(),mode:'paper',consentElectronic:false})).state,'paper');
 async function adminPage(token,enabled=true){
  await startBrowser();const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390});await route(ctx);
  await ctx.addInitScript(({token,enabled})=>{
   window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED=enabled;localStorage.setItem('tb_v3',JSON.stringify({email:'staff@example.invalid',token,role:'platform_super_admin',tenantId:'tuibile'}));const native=window.open;window.open=function(...args){const win=native.apply(this,args);if(win){win.print=()=>{win.__qaPrintCalls=(win.__qaPrintCalls||0)+1;};}return win;};
  },{token,enabled});
  const page=await ctx.newPage();page.on('pageerror',e=>errorsBrowser.push(String(e)));await page.goto(appOrigin+'/admin.html?tenant='+F.t);await page.getByText(ses.name,{exact:true}).first().waitFor({timeout:15000});return {page,ctx};
 }
 async function printFor(page,day,onlyDay=false){
  const before=actions.length,button=page.locator('[data-rb-roster="'+ses.id+'"]');await button.waitFor({state:'visible'});
  const pending=page.waitForEvent('popup');
  if(onlyDay)await button.click();else {await button.click();await page.locator('#rbRosterDate').selectOption(day);await page.locator('#rbRosterPrint').click();}
  const pop=await pending;pop.on('pageerror',e=>errorsBrowser.push(String(e)));await pop.locator('tbody tr').first().waitFor({timeout:15000});
  await pop.waitForFunction(()=>window.__qaPrintCalls===1,{timeout:10000});
  const got=actions.slice(before).filter(x=>x.action==='agreementSigningOnsiteRoster');assert.equal(got.length,2,'actual API pagination');assert.equal(got[0].cursor,null);assert.match(got[1].cursor,/^[a-f0-9]{64}$/);assert.ok(got.every(x=>x.date===day&&x.tenant===F.t&&x.sessionId===F.s));
  assert.equal(await pop.locator('tbody tr').count(),122);assert.equal(await pop.locator('td.sign').count(),122);assert.equal(await pop.locator('td.group-id[rowspan="2"]').count(),2);
  assert.equal(await pop.locator('section.sheet').first().locator('tbody tr').count(),14);assert.equal(await pop.getByText('報到日期：'+day,{exact:true}).count(),await pop.locator('section.sheet').count());
  assert.equal(await pop.locator('tr').filter({hasText:'D-001'}).count(),1);
  const duo=await pop.locator('td.group-id').filter({hasText:'D-001'}).evaluate(el=>{const row=el.closest('tr'),two=row.nextElementSibling;return {sameSheet:row.closest('.sheet')===two.closest('.sheet'),rowspan:el.rowSpan,people:[row,two].map(r=>({text:r.innerText,ticks:[...r.querySelectorAll('td.tick .check')].map(x=>x.textContent),sign:r.querySelector('td.sign')?.textContent}))};});
  assert.equal(duo.sameSheet,true);assert.equal(duo.rowspan,2);assert.match(duo.people[0].text,/選手一/);assert.match(duo.people[1].text,/選手二/);assert.ok(duo.people.every(x=>x.sign===''));
  assert.equal(await pop.getByText('紙本待核',{exact:true}).count(),1);assert.equal(await pop.locator('tr').filter({hasText:'紙本報名'}).locator('td.tick').last().locator('.check').innerText(),'');
  assert.equal(await pop.getByText('DO-NOT-EXPORT',{exact:false}).count(),0);assert.equal(await pop.getByText('person1@example.invalid',{exact:false}).count(),0);
  if(process.env.QA_PDF_DIR&&day===F.dates[0]&&!onlyDay){const dir=path.resolve(process.env.QA_PDF_DIR);fs.mkdirSync(dir,{recursive:true});await pop.pdf({path:path.join(dir,'synthetic-roster-'+width+'.pdf'),preferCSSPageSize:true,printBackground:true});}
  await pop.close();return duo.people.map(x=>x.ticks);
 }
 const disabled=await adminPage('owner',false);assert.equal(await disabled.page.locator('[data-rb-roster]').count(),0);await disabled.ctx.close();
 const staff=await adminPage('owner');assert.deepEqual(await printFor(staff.page,F.dates[0]),[['','✓'],['✓','']]);await staff.ctx.close();console.log('PASS',width,'day 1 original admin roster with independent signatures/check-ins and pagination');
 const next=await adminPage('owner');assert.deepEqual(await printFor(next.page,F.dates[1]),[['✓','✓'],['','']]);await next.ctx.close();console.log('PASS',width,'day 2 independent checked-in status');
 await memberSign('p2','duo-2',F.b);assert.equal((await call('agreementSigningRead',own('p2','duo-2'))).state,'signed');
 oneDay=true;const single=await adminPage('owner');assert.deepEqual(await printFor(single.page,F.dates[0],true),[['','✓'],['✓','✓']]);await single.ctx.close();console.log('PASS',width,'one-click single day after second participant signs');
 assert.equal(await F.count('bl_agreement_private.signed_proofs'),3);
 const reviewer=await adminPage('reviewer');const pending=reviewer.page.waitForEvent('popup');await reviewer.page.locator('[data-rb-roster]').click();const refused=await pending;if(!refused.isClosed())await refused.waitForEvent('close',{timeout:10000});await reviewer.ctx.close();assert.ok(actions.some(x=>x.action==='agreementSigningAdminAvailability'&&x.token==='reviewer'));assert.ok(!actions.some(x=>x.action==='agreementSigningOnsiteRoster'&&x.token==='reviewer'));
 assert.deepEqual(errors,[]);assert.deepEqual(errorsBrowser,[]);
 console.log('PASS',width,'authenticated real member touch/mouse -> actual Worker/PGlite proof -> original admin session card print, 2 dates, 122 rows/2 API pages, two independent duo rows, shared number/one paper sheet, checkmarks update per person, paper pending, one-click single-day, reviewer blocked, no private details or browser errors');
}finally{if(browser)await browser.close().catch(()=>{});if(api)await close(api);if(app)await close(app);if(F)await F.db.close();fs.rmSync(scratch,{recursive:true,force:true});}
