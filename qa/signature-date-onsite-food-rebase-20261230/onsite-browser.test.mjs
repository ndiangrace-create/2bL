import fs from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';import {fileURLToPath,pathToFileURL} from 'node:url';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';import {createServer} from 'node:http';import assert from 'node:assert/strict';
const here=fileURLToPath(new URL('.',import.meta.url)),backend=path.resolve(process.env.BACKEND_DIR||path.join(here,'backend')),candidate=path.resolve(process.env.ADMIN_INDEX||path.join(here,'onsite.candidate.html')),width=Number(process.env.WIDTH||390);
const req=createRequire(import.meta.url),{chromium}=req(process.env.PLAYWRIGHT_MODULE||'playwright');
const hash=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const admin=fs.readFileSync(candidate,'utf8'),code=fs.readFileSync(path.join(backend,'coser-date.integration.test.mjs'),'utf8');
assert.equal(hash(admin),'792615376059338ab3d429747fef449cad2c1102');assert.equal(hash(code),'364bb5b98218fd0c73b03145682a8d6a6fc8403d');
const pins=[["active-coser-compat.sql","46e40d07a0ab251175a469b767f006c567945312"],["active-coser-mail.sql","34276df39d96d7fd1b841249510ace27d643c227"],["active-coser-shape.sql","9d76694e308642fab49e9aba2e6d0a5bb52e15b5"],["active-roster-compat.mjs","110f83a72c41e3cf15cc4fbf98b87bd0a36c0060"],["adapter.sql","3dae4f3a688b867b14345bf22d56c01caab14b00"],["coser-date-ops.sql","8ed01abebb4e0a8a0fb2ccd54694b33a67b4aa24"],["coser-date.integration.test.mjs","364bb5b98218fd0c73b03145682a8d6a6fc8403d"],["coser-link.mjs","c5902f4bb8111f4476f41e394146bca7aa7d8978"],["coser-receive-hook.mjs","11a75642dbba2642f554fa417aa56e399b980f42"],["coser-receive.sql","26902ea5d29288c3f1e7feacd2e0c68f403aec70"],["five-kind-fixture.sql","768ff72f99b05c0f835c9db8a18d1655e47abfd3"],["invite-outbox.mjs","af4429a37f8cf28177e983b6c4325a23810b42ac"],["invite-outbox.sql","855f9288896253161dd168e936f0fe587f9f1810"],["invite.mjs","6b8bf8d02eed99f1681a40130112f1547d82a617"],["invite.sql","b32b7d4615f7f4f488002dc2c1f573dc889f4fc0"],["mine.sql","20834f8b24926a847f9ec4a5beccc4069cef08c5"],["native-integration.mjs","32f627b6b3e05dddaa881d2ce37ee38cc05bbe46"],["native-link.mjs","4674184102481547150b4bc61dc308e5e7904d56"],["privacy-canonical.mjs","e8187b8040bbe2def31ccbce53b4abf2538561fd"],["private-proof.sql","be124df418ba99149a00b65234a3d6dd8d273ba3"],["roster.mjs","521ea30342e4a5913619c0f73fb066ce7bbf6107"],["roster.sql","c565a0407ef161e6cded5349245b2cf9dfc84b06"],["service.mjs","479165bde85fd589227891199366a3b3a1932085"],["worker-adapter.mjs","d70e7742b10c9d54183b3864ff20555f094b64d1"]];for(const [f,sha] of pins)assert.equal(hash(fs.readFileSync(path.join(backend,f),'utf8')),sha,'backend source mismatch '+f);
const tmp=fs.mkdtempSync(path.join(tmpdir(),'2bl-coser-date-ui-'));const listen=s=>new Promise((res,rej)=>s.once('error',rej).listen(0,'127.0.0.1',()=>res('http://127.0.0.1:'+s.address().port)));const close=s=>new Promise(res=>{s.close(res);s.closeAllConnections();});let app,api,B,F;
try{
 let html;app=createServer((req,res)=>{const isDoc=req.headers['sec-fetch-dest']==='document'||String(req.headers.accept||'').includes('text/html');if(!isDoc){res.writeHead(404);res.end();return;}res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});const appOrigin=await listen(app);
 const stop=code.indexOf("const avail=await dateCall('agreementSigningAdminAvailability'");assert.ok(stop>0);
 let setup=code.slice(0,stop).replace("from '@electric-sql/pglite'",'from '+JSON.stringify(pathToFileURL(path.join(backend,'node_modules/@electric-sql/pglite/dist/index.js')).href)).replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(path.resolve(backend,p)).href)).replaceAll("allowedOrigin:o=>o==='https://fixture.invalid'","allowedOrigin:o=>o==="+JSON.stringify(appOrigin)).replaceAll("origin:'https://fixture.invalid'","origin:"+JSON.stringify(appOrigin));
 setup+='\nexport {db,q,env,dateWorker,dateCall,out,legacy,allowedDays,owner,onsite,list,assign,arrive,rosterDay,t,s};';
 const f=path.join(tmp,'setup.mjs');fs.writeFileSync(f,setup);process.chdir(backend);F=await import(pathToFileURL(f).href);

 const dates=F.allowedDays,receipt=F.out.receipt,legacy=F.legacy.receipt;
 for(const [kind,days] of [['duo',dates],['solo',[dates[1]]],['talent',[dates[0]]],['debut',[dates[0]]],['photographer',[dates[0]]]])assert.ok((await F.assign(receipt,kind,days)).ok);
 const session={id:F.s,name:'合成幻日祭',dates:dates.map(date=>({date})),dayStats:dates.map(activityDate=>({activityDate,payable:0,checkedIn:0}))};
 let apiOrigin;const calls=[],transportErrors=[],browserErrors=[];
 api=createServer(async(req,res)=>{try{
  const u=new URL(req.url,apiOrigin),parts=[];for await(const c of req)parts.push(c);const bytes=Buffer.concat(parts),p=bytes.length?JSON.parse(bytes.toString()):{},q=Object.fromEntries(u.searchParams),action=q.action||p.action;
  if(action.startsWith('agreementSigning')){
   if(req.method==='POST'){assert.equal(q.action,p.action);assert.equal(p.tenant,F.t);assert.equal(p.sessionId,F.s);assert.ok(!p.passcode);calls.push({action,token:p.token,role:p.role,activityDate:p.activityDate,checked:p.checked});}
   const wr=await F.dateWorker.fetch(new Request(u,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:bytes}:{})}),F.env);res.writeHead(wr.status,Object.fromEntries(wr.headers));res.end(Buffer.from(await wr.arrayBuffer()));return;
  }
  const cors={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Content-Type':'application/json'};if(req.method==='OPTIONS'){res.writeHead(204,cors);res.end();return;}
  let out=[];const token=p.token||q.token;
  if(action==='adminMe'){const role=token==='onsite'?'onsite_staff':token==='reviewer'?'application_reviewer':token==='denied'?'onsite_staff':'platform_super_admin';out={email:token+'@example.invalid',role,normalized_role:role,authorization:{role,allowedSessionIds:token==='denied'?['OTHER']: [F.s],capabilities:{canManageOnsite:role==='onsite_staff'||role==='platform_super_admin'}}};}
  else if(action==='onsiteSessions')out=token==='onsite'&&process.env.NO_NATIVE_DATES==='1'?[]:[session];
  else if(action==='onsitePasscodeVerify')out={sessionId:F.s,sessionName:session.name,dates:session.dates};
  else if(action==='onsiteRegs')out=[];
  else if(action==='onsiteDaySummary')out={};
  res.writeHead(200,cors);res.end(JSON.stringify(out));
 }catch(e){transportErrors.push(String(e));res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"fixture"}');}});apiOrigin=await listen(api);
 const apiLine="const API='https://2bl-v7.ndiangrace.workers.dev';";assert.equal(admin.split(apiLine).length,2);html=admin.replace(apiLine,"const API='"+apiOrigin+"';");
 async function start(token,flag=true){
  if(B)await B.close().catch(()=>{});B=await chromium.launch({executablePath:await req('@sparticuz/chromium').executablePath(),headless:true,args:req('@sparticuz/chromium').args.filter(x=>x!=='--disable-web-security')});
  const ctx=await B.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390});
  await ctx.route('**/*',r=>[appOrigin,apiOrigin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  await ctx.addInitScript(({token,flag})=>{window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED=true;window.RB_AGREEMENT_SIGNING_COSER_DATE_OPS_ENABLED=flag;if(token)localStorage.setItem('2bl_onsite_admin_token',token);},{token,flag});
  const page=await ctx.newPage();page.on('pageerror',e=>browserErrors.push(String(e)));await page.goto(appOrigin+'/onsite.html');return {page,ctx};
 }
 const {page,ctx}=await start('onsite');const b=page.locator('#rb-onsite-coser-date-open');await b.waitFor();
 assert.equal(await page.locator('#coser-onsite-open').count(),1);
 await b.click();const selector=page.locator('[data-rb-onsite-date]');await selector.waitFor();let select=await selector.evaluate(el=>el.tagName);
 async function read(day){if(select==='SELECT')await selector.selectOption(day);else await selector.fill(day);await page.getByRole('button',{name:'讀取本日名單',exact:true}).click();}
 if(select==='INPUT'){await read('2027-03-15');await page.getByText('你目前沒有本場、本日操作權限，或服務尚未開放。',{exact:true}).waitFor();}
 await read(dates[0]);await page.locator('[data-rb-onsite-completeness="partial"]').waitFor();
 const duo=page.locator('[data-rb-onsite-receipt="'+receipt+'"][data-rb-onsite-kind="duo"]');
 assert.equal(await duo.count(),1);assert.equal(await duo.locator('[data-rb-onsite-role]').count(),2);
 const p1=duo.locator('[data-rb-onsite-role="duo-1"]'),p2=duo.locator('[data-rb-onsite-role="duo-2"]');
 assert.equal(await p1.getByText(/已完成電子合約/).count(),1);
 async function confirmClick(row,yes=true,label='確認本日報到'){const d=page.waitForEvent('dialog');const q=row.getByRole('button',{name:label,exact:true}).click();const dialog=await d;if(yes)await dialog.accept();else await dialog.dismiss();await q;}
 await confirmClick(p1,false);assert.equal(calls.filter(x=>x.action==='agreementSigningCoserDateArrival').length,0);
 await confirmClick(p1);await p1.getByText(/請先使用既有 Coser 身分核對入口/).waitFor();
 assert.equal((await F.rosterDay(dates[0])).records.find(x=>x.role==='duo-1').checkedIn,false);
 await F.q("update coser_entry set door_a_verified=true where receipt_id=$1 and kind='duo'",[receipt]);
 await confirmClick(p1);await p1.getByRole('button',{name:'取消本日報到',exact:true}).waitFor();assert.equal(await p2.getByRole('button',{name:'確認本日報到',exact:true}).count(),1);
 await read(dates[1]);await p1.getByRole('button',{name:'確認本日報到',exact:true}).waitFor();
 await F.q("update coser_entry set door_b_verified=true where receipt_id=$1 and kind='duo'",[receipt]);
 await confirmClick(p2);await p2.getByRole('button',{name:'取消本日報到',exact:true}).waitFor();
 assert.equal((await F.rosterDay(dates[0])).records.find(x=>x.role==='duo-2').checkedIn,false);
 await F.assign(legacy,'duo',[dates[1]]);await read(dates[1]);await page.locator('[data-rb-onsite-completeness="complete"]').waitFor();assert.equal(await page.getByText(/姓名待核/).count(),2);
 await page.getByRole('button',{name:'返回現場入口',exact:true}).click();assert.equal(await page.locator('#rb-onsite-coser-date').count(),0);
 await b.click();await read(dates[1]);await p2.getByRole('button',{name:'取消本日報到',exact:true}).waitFor();await ctx.close();
 for(const role of ['reviewer','denied']){const n=await start(role);await n.page.locator('#appView:not(.hidden)').waitFor();assert.equal(await n.page.locator('#rb-onsite-coser-date-open').count(),0);await n.ctx.close();}
 const off=await start('onsite',false);await off.page.locator('#appView:not(.hidden)').waitFor();assert.equal(await off.page.locator('#rb-onsite-coser-date-open').count(),0);await off.ctx.close();
 const pass=await start('');await pass.page.locator('#loginView:not(.hidden)').waitFor();await pass.page.locator('#pcInput').fill('1234');pass.page.once('dialog',d=>d.accept('合成工作人員'));await pass.page.evaluate(()=>enterByPasscode());await pass.page.locator('#appView:not(.hidden)').waitFor();assert.equal(await pass.page.locator('#rb-onsite-coser-date-open').count(),0);await pass.ctx.close();
 assert.ok(calls.every(x=>x.token==='onsite'));assert.ok(calls.every(x=>!['agreementSigningAdminExport','agreementSigningCoserDateAssign','agreementSigningCoserDateList'].includes(x.action)));
 assert.equal((await F.q("select count(*)::int n from coser_entry where checked_in_at is not null")).rows[0].n,0);
 assert.deepEqual(transportErrors,[]);assert.deepEqual(browserErrors,[]);
 console.log('PASS',width,select,'standalone onsite_staff exact Worker/PGlite: independent per-day duo arrivals, existing door gate, legacy unknown/partial, closed/reopened, reviewer/out-of-scope/passcode/flag denied, no export/assignment/legacy writes');
}finally{if(B)await B.close().catch(()=>{});if(api)await close(api);if(app)await close(app);if(F)await F.db.close();fs.rmSync(tmp,{recursive:true,force:true});}
