import fs from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';import {fileURLToPath,pathToFileURL} from 'node:url';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';import {createServer} from 'node:http';import assert from 'node:assert/strict';
const here=fileURLToPath(new URL('.',import.meta.url)),backend=path.resolve(process.env.BACKEND_DIR||path.join(here,'backend')),candidate=path.resolve(process.env.ADMIN_INDEX||path.join(here,'admin.coser-date-candidate-v3.html')),width=Number(process.env.WIDTH||390);
const req=createRequire(import.meta.url),{chromium}=req(process.env.PLAYWRIGHT_MODULE||'playwright'),binary=req(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const hash=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const admin=fs.readFileSync(candidate,'utf8'),code=fs.readFileSync(path.join(backend,'coser-date.integration.test.mjs'),'utf8');
assert.equal(hash(admin),'890930c1b9b509e95f7eadd6486276eb729447d5');assert.equal(hash(code),'364bb5b98218fd0c73b03145682a8d6a6fc8403d');
const pins=[["active-coser-compat.sql","46e40d07a0ab251175a469b767f006c567945312"],["active-coser-mail.sql","34276df39d96d7fd1b841249510ace27d643c227"],["active-coser-shape.sql","9d76694e308642fab49e9aba2e6d0a5bb52e15b5"],["active-roster-compat.mjs","110f83a72c41e3cf15cc4fbf98b87bd0a36c0060"],["adapter.sql","3dae4f3a688b867b14345bf22d56c01caab14b00"],["coser-date-ops.sql","8ed01abebb4e0a8a0fb2ccd54694b33a67b4aa24"],["coser-date.integration.test.mjs","364bb5b98218fd0c73b03145682a8d6a6fc8403d"],["coser-link.mjs","c5902f4bb8111f4476f41e394146bca7aa7d8978"],["coser-receive-hook.mjs","11a75642dbba2642f554fa417aa56e399b980f42"],["coser-receive.sql","26902ea5d29288c3f1e7feacd2e0c68f403aec70"],["five-kind-fixture.sql","768ff72f99b05c0f835c9db8a18d1655e47abfd3"],["invite-outbox.mjs","af4429a37f8cf28177e983b6c4325a23810b42ac"],["invite-outbox.sql","855f9288896253161dd168e936f0fe587f9f1810"],["invite.mjs","6b8bf8d02eed99f1681a40130112f1547d82a617"],["invite.sql","b32b7d4615f7f4f488002dc2c1f573dc889f4fc0"],["mine.sql","20834f8b24926a847f9ec4a5beccc4069cef08c5"],["native-integration.mjs","32f627b6b3e05dddaa881d2ce37ee38cc05bbe46"],["native-link.mjs","4674184102481547150b4bc61dc308e5e7904d56"],["privacy-canonical.mjs","e8187b8040bbe2def31ccbce53b4abf2538561fd"],["private-proof.sql","be124df418ba99149a00b65234a3d6dd8d273ba3"],["roster.mjs","521ea30342e4a5913619c0f73fb066ce7bbf6107"],["roster.sql","c565a0407ef161e6cded5349245b2cf9dfc84b06"],["service.mjs","479165bde85fd589227891199366a3b3a1932085"],["worker-adapter.mjs","d70e7742b10c9d54183b3864ff20555f094b64d1"]];for(const [f,sha] of pins)assert.equal(hash(fs.readFileSync(path.join(backend,f),'utf8')),sha,'backend source mismatch '+f);
const tmp=fs.mkdtempSync(path.join(tmpdir(),'2bl-coser-date-ui-'));const listen=s=>new Promise((res,rej)=>s.once('error',rej).listen(0,'127.0.0.1',()=>res('http://127.0.0.1:'+s.address().port)));const close=s=>new Promise(res=>{s.close(res);s.closeAllConnections();});let app,api,B,F;
try{
 let html;app=createServer((req,res)=>{const isDoc=req.headers['sec-fetch-dest']==='document'||String(req.headers.accept||'').includes('text/html');if(!isDoc){res.writeHead(404);res.end();return;}res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});const appOrigin=await listen(app);
 const stop=code.indexOf("const avail=await dateCall('agreementSigningAdminAvailability'");assert.ok(stop>0);
 let setup=code.slice(0,stop).replace("from '@electric-sql/pglite'",'from '+JSON.stringify(pathToFileURL(path.join(backend,'node_modules/@electric-sql/pglite/dist/index.js')).href)).replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(path.resolve(backend,p)).href)).replaceAll("allowedOrigin:o=>o==='https://fixture.invalid'","allowedOrigin:o=>o==="+JSON.stringify(appOrigin)).replaceAll("origin:'https://fixture.invalid'","origin:"+JSON.stringify(appOrigin));
 setup+='\nexport {db,q,env,dateWorker,dateCall,out,legacy,allowedDays,owner,onsite,list,assign,arrive,rosterDay,t,s};';
 const f=path.join(tmp,'setup.mjs');fs.writeFileSync(f,setup);process.chdir(backend);F=await import(pathToFileURL(f).href);
 const dates=F.allowedDays,receipt=F.out.receipt,legacy=F.legacy.receipt;
 const session={id:F.s,type:'活動報名',name:'合成幻日祭',venue:'合成場地',status:'報名中',dates:dates.map(date=>({date,start:'14:00',end:'20:00',fee:0})),fee:0,deposit:0,eventId:'FIXTURE',limit:200,modules:{}};
 let apiOrigin;const calls=[],transportErrors=[],browserErrors=[];
 api=createServer(async(req,res)=>{try{
  const u=new URL(req.url,apiOrigin),chunks=[];for await(const c of req)chunks.push(c);const bytes=Buffer.concat(chunks),p=bytes.length?JSON.parse(bytes.toString()):{},q=Object.fromEntries(u.searchParams),action=q.action||p.action;
  if(action?.startsWith('agreementSigning')){
   if(req.method==='POST'){assert.equal(q.action,p.action);calls.push({action,token:p.token,receipt:p.receipt,kind:p.kind,role:p.role,dates:p.dates,expectedRevision:p.expectedRevision,activityDate:p.activityDate,checked:p.checked});}
   const wr=await F.dateWorker.fetch(new Request(u,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:bytes}:{})}),F.env);res.writeHead(wr.status,Object.fromEntries(wr.headers));res.end(Buffer.from(await wr.arrayBuffer()));return;
  }
  const cors={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Content-Type':'application/json'};if(req.method==='OPTIONS'){res.writeHead(204,cors);res.end();return;}
  let out=[];const token=p.token||q.token,role=token==='onsite'?'session_coordinator':'platform_super_admin';
  if(u.pathname.endsWith('/admin/me'))out={email:token+'@example.invalid',display_name:'合成管理員',normalized_role:role,tenant_id:role==='platform_super_admin'?'platform':F.t,authorization:{role,scopeType:role==='platform_super_admin'?'platform':'session',allowedSessionIds:role==='platform_super_admin'?null:[F.s],capabilities:{canPlatform:role==='platform_super_admin',canManageTenantSettings:role==='platform_super_admin',canManageRegistrations:true,canManageOnsite:true}}};
  else if(action==='getSessionDashboard')out=[session];
  else if(action==='sessionCoordinatorSessions')out={sessions:[session],canReview:false};
  else if(action==='sessionCoordinatorRoster')out={session:{...session,checkinEnabled:true},rows:[]};
  res.writeHead(200,cors);res.end(JSON.stringify(out));
 }catch(e){transportErrors.push(String(e));res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"fixture"}');}});apiOrigin=await listen(api);
 const apiLine="const API = (location.protocol==='https:' && /(^|\\.)2b-love\\.com$/i.test(location.hostname)) ? (location.origin+'/s/api') : 'https://2bl-v7.ndiangrace.workers.dev';";assert.equal(admin.split(apiLine).length,2);html=admin.replace(apiLine,"const API = '"+apiOrigin+"';");
 async function start(token,flag=true){
  if(B)await B.close().catch(()=>{});B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args.filter(x=>x!=='--disable-web-security')});
  const ctx=await B.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390});await ctx.route('**/*',r=>[appOrigin,apiOrigin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  await ctx.addInitScript(({token,flag})=>{window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED=true;window.RB_AGREEMENT_SIGNING_COSER_DATE_OPS_ENABLED=flag;localStorage.setItem('tb_v3',JSON.stringify({email:token+'@example.invalid',token,role:token==='onsite'?'session_coordinator':'platform_super_admin',tenantId:'tuibile'}));const native=window.open;window.open=function(...args){const w=native.apply(this,args);if(w){w.print=()=>{w.__qaPrintCalls=(w.__qaPrintCalls||0)+1;};}return w;};},{token,flag});
  const page=await ctx.newPage();page.on('pageerror',e=>browserErrors.push(String(e)));await page.goto(appOrigin+'/admin.html?tenant='+F.t);await page.getByText(session.name,{exact:true}).first().waitFor({timeout:15000});return{page,ctx};
 }
 async function confirm(page,ok=true){await page.locator('#uiConfirmOverlay').getByRole('button',{name:ok?'確定':'取消',exact:true}).click();}
 const off=await start('owner',false);assert.equal(await off.page.locator('[data-rb-coser-date-manage],[data-rb-coser-date-arrival]').count(),0);await off.ctx.close();
 const own=await start('owner');let page=own.page;
 const closePanel=()=>page.evaluate(()=>closeAllPanels());
 const manage=page.locator('[data-rb-coser-date-manage]'),arrival=page.locator('[data-rb-coser-date-arrival]'),print=page.locator('[data-rb-roster]');
 const plan=(id,k)=>page.locator('[data-rb-date-receipt="'+id+'"][data-rb-date-kind="'+k+'"]');
 const pcheck=(r,d)=>r.locator('[data-rb-assign-date="'+d+'"]');
 async function waitPending(n){await page.getByText('待確認／需重新確認：'+n+' 筆。日期未完成確認前，不提供完整簽到表。',{exact:true}).waitFor();}
 async function setPlan(id,k,ds,expectedPending){
  const row=plan(id,k);await row.waitFor();for(const d of dates){const ch=pcheck(row,d);if(await ch.count()&&await ch.isEnabled()){if(ds.includes(d))await ch.check();else await ch.uncheck();}}
  await row.getByRole('button',{name:'確認日期安排',exact:true}).click();await confirm(page);await waitPending(expectedPending);
  await row.getByText('已確認',{exact:true}).waitFor();
 }
 async function printFor(date,expectComplete){
  await closePanel();await print.click();await page.locator('#rbRosterDate').selectOption(date);
  const pending=page.waitForEvent('popup');await page.locator('#rbRosterPrint').click();const pop=await pending;
  if(!expectComplete){if(!pop.isClosed())await pop.waitForEvent('close',{timeout:15000});await page.getByText(/不能列印完整簽到表/).waitFor();return null;}
  await pop.locator('tbody tr').first().waitFor();await pop.waitForFunction(()=>window.__qaPrintCalls===1);return pop;
 }
 await manage.click();await waitPending(6);assert.equal(await page.locator('[data-rb-date-kind]').count(),6);
 assert.equal(await page.locator('[data-rb-date-kind] input[type=checkbox]:checked').count(),0);
 assert.equal(await plan(receipt,'photographer').getByText('本人填寫可出勤：2027-03-13',{exact:true}).count(),1);
 assert.equal(await pcheck(plan(receipt,'photographer'),dates[1]).isDisabled(),true);
 assert.equal(await plan(receipt,'duo').count(),1);
 // Cancel explicit owner action: no writes, then force a stale CAS by a concurrent synthetic owner assignment.
 await pcheck(plan(receipt,'duo'),dates[0]).check();await plan(receipt,'duo').getByRole('button',{name:'確認日期安排',exact:true}).click();await confirm(page,false);
 assert.equal(calls.filter(x=>x.action==='agreementSigningCoserDateAssign').length,0);
 const concurrent=await F.assign(receipt,'duo',[dates[1]]);assert.ok(concurrent.ok);
 await plan(receipt,'duo').getByRole('button',{name:'確認日期安排',exact:true}).click();await confirm(page);
 await plan(receipt,'duo').getByText(/資料已變動/).waitFor();
 assert.deepEqual((await F.list({})).records.find(x=>x.receipt===receipt&&x.kind==='duo').assignedDates,[dates[1]]);
 await plan(receipt,'duo').getByRole('button',{name:'重新讀取日期',exact:true}).click();await waitPending(5);
 await setPlan(receipt,'duo',dates,5);await setPlan(receipt,'solo',[dates[1]],4);await setPlan(receipt,'talent',[dates[0]],3);await setPlan(receipt,'debut',[dates[0]],2);await setPlan(receipt,'photographer',[dates[0]],1);
 assert.deepEqual((await F.list({})).records.find(x=>x.receipt===legacy).assignedDates,[]);
 // No false complete print while old team remains unassigned.
 await printFor(dates[0],false);await closePanel();await arrival.click();await page.locator('[data-rb-arrival-day]').selectOption(dates[0]);await page.locator('[data-rb-arrival-completeness="partial"]').waitFor();
 const duo=(p=page)=>p.locator('[data-rb-arrival-receipt="'+receipt+'"][data-rb-arrival-kind="duo"]');
 const role=(r,k)=>r.locator('[data-rb-arrival-role="'+k+'"]');
 await duo().waitFor();assert.equal(await duo().locator('[data-rb-arrival-role]').count(),2);assert.equal(await duo().getByText(/已完成電子合約/).count(),2);
 async function arrive(k,checked,error){
  const r=role(duo(),k);await r.locator('[data-rb-arrival-toggle]').click();await confirm(page);
  if(error){await r.getByText(error).waitFor();return;}
  await role(duo(),k).getByText(checked?'取消本日報到':'確認本日報到',{exact:true}).waitFor();
 }
 await arrive('duo-1',true,/請先使用既有 Coser 身分核對入口/);
 assert.equal((await F.rosterDay(dates[0])).records.find(x=>x.role==='duo-1').checkedIn,false);
 await F.q("update coser_entry set door_a_verified=true where receipt_id=$1 and kind='duo'",[receipt]);
 await arrive('duo-1',true);assert.equal(await role(duo(),'duo-2').getByText('確認本日報到',{exact:true}).count(),1);
 await arrive('duo-2',true,/請先使用既有 Coser 身分核對入口/);
 await F.q("update coser_entry set door_b_verified=true where receipt_id=$1 and kind='duo'",[receipt]);
 await page.locator('[data-rb-arrival-day]').selectOption(dates[1]);await role(duo(),'duo-1').getByText('確認本日報到',{exact:true}).waitFor();await arrive('duo-2',true);
 assert.equal((await F.rosterDay(dates[0])).records.find(x=>x.role==='duo-2').checkedIn,false);
 await closePanel();await manage.click();await waitPending(1);await setPlan(legacy,'duo',[dates[1]],0);
 const pop=await printFor(dates[0],true);assert.equal(await pop.locator('tbody tr').count(),5);assert.equal(await pop.locator('td.group-id[rowspan="2"]').count(),1);for(const title of ['達人秀','亮相秀','攝影師'])assert.equal(await pop.locator('td small').getByText(title,{exact:true}).count(),1);
 const duoPrint=await pop.locator('td.group-id[rowspan="2"]').evaluate(e=>{const first=e.closest('tr'),second=first.nextElementSibling;return {sameSheet:first.closest('.sheet')===second.closest('.sheet'),rows:[first,second].map(x=>({ticks:[...x.querySelectorAll('td.tick .check')].map(y=>y.textContent),sig:x.querySelector('td.sign')?.textContent}))};});
 assert.equal(duoPrint.sameSheet,true);assert.deepEqual(duoPrint.rows,[{ticks:['✓','✓'],sig:''},{ticks:['','✓'],sig:''}]);await pop.close();
 const p2=await printFor(dates[1],true);assert.equal(await p2.locator('tbody tr').count(),5);assert.equal(await p2.locator('td.group-id[rowspan="2"]').count(),2);assert.equal(await p2.getByText('（姓名待核）',{exact:false}).count(),2);await p2.close();
 // Date changes invalidate previous assignment. Never silently reinterpret previous dates or print them as complete.
 await F.q("update coser_event_option set available_dates='[\"2027-03-13\"]'::jsonb where kind='duo'");await closePanel();await manage.click();await plan(receipt,'duo').getByText('日期需重新確認',{exact:true}).waitFor();await printFor(dates[0],false);
 assert.equal((await F.q("select count(*)::int n from coser_entry where checked_in_at is not null")).rows[0].n,0);
 assert.deepEqual((await F.q("select kind,contest_fee_twd from coser_entry where receipt_id=$1 and kind in ('duo','solo') order by kind",[receipt])).rows,[{kind:'duo',contest_fee_twd:300},{kind:'solo',contest_fee_twd:150}]);await own.ctx.close();
 const onsitePage=await start('onsite');assert.equal(await onsitePage.page.locator('[data-rb-coser-date-manage]').count(),0);assert.equal(await onsitePage.page.locator('[data-rb-coser-date-arrival]').count(),1);await onsitePage.page.locator('[data-rb-coser-date-arrival]').click();await onsitePage.page.locator('[data-rb-arrival-completeness="partial"]').waitFor();await onsitePage.ctx.close();
 const reviewer=await start('reviewer');await reviewer.page.locator('[data-rb-coser-date-manage]').click();await reviewer.page.getByText(/沒有此場操作權限/).waitFor();await reviewer.ctx.close();
 assert.ok(!calls.some(x=>x.token==='reviewer'&&x.action==='agreementSigningCoserDateList'));assert.ok(!calls.some(x=>x.token==='onsite'&&x.action==='agreementSigningCoserDateAssign'));
 assert.deepEqual(transportErrors,[]);assert.deepEqual(browserErrors,[]);
 console.log('PASS',width,'actual exact-DLL Worker/PGlite Coser owner date UI: no auto assignment, photographer declaration, cancel/stale CAS, one duo record, per-day/per-role door-verified arrival, incomplete print blocked, complete multi-kind/duo print correct marks, legacy unsigned, reviewer denied, no original fee/overall checkin mutation');
}finally{if(B)await B.close().catch(()=>{});if(api)await close(api);if(app)await close(app);if(F)await F.db.close();fs.rmSync(tmp,{recursive:true,force:true});}
