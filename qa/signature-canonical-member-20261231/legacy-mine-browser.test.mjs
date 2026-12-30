import fs from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';import {fileURLToPath,pathToFileURL} from 'node:url';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';import {createServer} from 'node:http';import assert from 'node:assert/strict';
const here=fileURLToPath(new URL('.',import.meta.url)),backend=path.resolve(process.env.BACKEND_DIR||path.join(here,'backend')),candidate=path.resolve(process.env.FRONTEND_INDEX||path.join(here,'index.invite-mine-candidate-v6.html')),width=Number(process.env.WIDTH||390);
const req=createRequire(import.meta.url),{chromium}=req(process.env.PLAYWRIGHT_MODULE||'playwright'),binary=req(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const hash=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const frontend=fs.readFileSync(candidate,'utf8'),code=fs.readFileSync(path.join(backend,'five-kind.integration.test.mjs'),'utf8');
assert.equal(hash(frontend),'9929b2789761b29016586d2f076e45d8d1f76252');assert.equal(hash(code),'afbb80ba933c725aa6eb39320bd78fb8e6572685');
const pins=[["adapter.sql","3dae4f3a688b867b14345bf22d56c01caab14b00"],["coser-link.mjs","c5902f4bb8111f4476f41e394146bca7aa7d8978"],["coser-receive-hook.mjs","accbd63b796214cb7c6e5464d48833b807dea3f0"],["coser-receive.sql","26902ea5d29288c3f1e7feacd2e0c68f403aec70"],["five-kind-fixture.sql","768ff72f99b05c0f835c9db8a18d1655e47abfd3"],["five-kind.integration.test.mjs","afbb80ba933c725aa6eb39320bd78fb8e6572685"],["invite-outbox.integration.test.mjs","1d75958a903ff92b9738e34bac262a1053e05f66"],["invite-outbox.mjs","af4429a37f8cf28177e983b6c4325a23810b42ac"],["invite-outbox.sql","855f9288896253161dd168e936f0fe587f9f1810"],["invite.mjs","6b8bf8d02eed99f1681a40130112f1547d82a617"],["invite.sql","b32b7d4615f7f4f488002dc2c1f573dc889f4fc0"],["mine.sql","20834f8b24926a847f9ec4a5beccc4069cef08c5"],["native-handler.http.integration.test.mjs","73043f600998f6289ad02311e9f2f0a036e90ed3"],["native-integration.mjs","32f627b6b3e05dddaa881d2ce37ee38cc05bbe46"],["native-link.mjs","4674184102481547150b4bc61dc308e5e7904d56"],["native-link.sql","e08c6e84b9860f5cf70156d1f607e58def506bce"],["patch-tracked-native.mjs","5ced4050d7b57bc7751a891cb2677147f60a67d8"],["phase2.integration.test.mjs","e28e7eff77e2776c2cdb2a027d89f62a2c4f551f"],["privacy-canonical.mjs","e8187b8040bbe2def31ccbce53b4abf2538561fd"],["private-proof.sql","be124df418ba99149a00b65234a3d6dd8d273ba3"],["roster.http.integration.test.mjs","15dfaef53af91fed428c8ab51de5b6292ed28a88"],["roster.mjs","cca5f67e6e724942fcc02e08bbaafb95e8f83a04"],["roster.sql","c565a0407ef161e6cded5349245b2cf9dfc84b06"],["service.mjs","13da468d819ef0af18102a9ee5a7e5f086efe6e8"],["tracked-coser-fixture.sql","f62882be2b92dc039db7381b5154e2bc515ecf43"],["tracked-native-registration-fixture.mjs","1a1d8789e46b1e02a5fd5747ee7f74c9c4b8c281"],["worker-adapter.mjs","bff9c2679b84f1adfaf1a3127d9d6c56962fa327"]];
for(const [file,sha] of pins)assert.equal(hash(fs.readFileSync(path.join(backend,file),'utf8')),sha,'Backend source mismatch: '+file);
const scratch=fs.mkdtempSync(path.join(tmpdir(),'2bl-invite-mine-'));const listen=s=>new Promise((res,rej)=>s.once('error',rej).listen(0,'127.0.0.1',()=>res('http://127.0.0.1:'+s.address().port)));const close=s=>new Promise(res=>{s.close(res);s.closeAllConnections();});let app,api,B,F;
try{
 let html;app=createServer((req,res)=>{const isDoc=req.headers['sec-fetch-dest']==='document'||String(req.headers.accept||'').includes('text/html');if(!isDoc){res.writeHead(404);res.end();return;}res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});const appOrigin=await listen(app);
 const stop=code.indexOf("assert.equal((await call('agreementSigningInviteClaim'");assert.ok(stop>0);let setup=code.slice(0,stop).replace("from '@electric-sql/pglite'",'from '+JSON.stringify(pathToFileURL(path.join(backend,'node_modules/@electric-sql/pglite/dist/index.js')).href)).replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(path.resolve(backend,p)).href)).replace("allowedOrigin:o=>o==='https://fixture.invalid'","allowedOrigin:o=>o==="+JSON.stringify(appOrigin));setup+='\nexport {db,q,env,out,worker,token,codes,delivered,a,b,t,s,v,cfg,verifyMemberSessionToken};';
 const f=path.join(scratch,'setup.mjs');fs.writeFileSync(f,setup);process.chdir(backend);F=await import(pathToFileURL(f).href);assert.equal(F.delivered.recipient,F.b);
 const inviteUrl=appOrigin+'/'+new URL(F.delivered.url).hash;const actions=[],transportErrors=[],browserErrors=[];
 const ses={id:F.s,type:'活動報名',name:'合成幻日祭',venue:'合成地點',description:'合成測試',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:300}],fee:300,deposit:0};
 const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:true,dateAvailability:true},competitionPricing:{active:true,revision:'fixture',duo:300,solo:150}};
 for(const [k,v] of Object.entries(F.cfg))cfg[k]={...v,open:true,availableDates:['2027-03-13','2027-03-14']};cfg.photographer.availableDates=['2027-03-13'];
 let apiOrigin;async function call(action,p){return(await F.worker.fetch(new Request(apiOrigin+'/?action='+action,{method:'POST',headers:{origin:appOrigin,'content-type':'application/json'},body:JSON.stringify({action,...p})}),F.env)).json();}
 function sensitiveLeak(req){return req.url.includes(F.token)||String(req.headers.referer||'').includes(F.token);}
 api=createServer(async(req,res)=>{try{
  assert.equal(sensitiveLeak(req),false,'invite token must never appear in URL/query or referer');
  const u=new URL(req.url,apiOrigin),chunks=[];for await(const c of req)chunks.push(c);const bytes=Buffer.concat(chunks),d=bytes.length?JSON.parse(bytes.toString()):{},q=Object.fromEntries(u.searchParams),action=q.action||d.action;
  if(action?.startsWith('agreementSigning')){
   if(req.method==='POST'){assert.equal(d.action,q.action);if(action!=='agreementSigningInviteClaim')assert.ok(!JSON.stringify(d).includes(F.token));actions.push({action,role:d.role,token:d.memberToken,sessionId:d.sessionId,registrationId:d.registrationId});}
   const wr=await F.worker.fetch(new Request(u,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:bytes}:{})}),F.env);res.writeHead(wr.status,Object.fromEntries(wr.headers));res.end(Buffer.from(await wr.arrayBuffer()));return;
  }
  const cors={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Content-Type':'application/json'};if(req.method==='OPTIONS'){res.writeHead(204,cors);res.end();return;}
  const token=d.memberToken||q.memberToken;let out=[];
  if(action==='frontBootstrap')out={tenant:{name:'測試'},sessions:[ses],events:[],announcements:[]};
  else if(action==='getSession')out=q.id===ses.id?ses:null;
  else if(action==='getSessionAgreement')out={agreementRequired:false};
  else if(action==='coserSettings')out=cfg;
  else if(action==='coserMine')out={entries:[]}; // Intentional: new mine must not depend on legacy representative receipt listing.
  else if(action==='memberSession'){const x=await F.verifyMemberSessionToken(F.env,F.t,token);out=x?{member:{...x.member,id:x.email,phone:'0900000000'}}:{error:'invalid'};}
  else if(action==='memberEmailPhoneLogin'){const tok=d.email===F.a?'p1':d.email===F.b?'p2':null;const x=tok?await F.verifyMemberSessionToken(F.env,F.t,tok):null;out=x&&d.phone==='0900000000'?{token:tok,member:{...x.member,id:x.email,phone:'0900000000'}}:{error:'fixture login invalid'};}
  // No native reported registrations. Partner should still recover both signed scopes.
  res.writeHead(200,cors);res.end(JSON.stringify(out));
 }catch(e){transportErrors.push(String(e));res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"fixture"}');}});apiOrigin=await listen(api);
 html=frontend.replace("const API_BASE = 'https://2bl-v7.ndiangrace.workers.dev';","const API_BASE = '"+apiOrigin+"';");
 async function start(initialToken,flag=true){
  if(B)await B.close().catch(()=>{});B=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args.filter(x=>x!=='--disable-web-security')});
  const ctx=await B.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390});await ctx.route('**/*',r=>[appOrigin,apiOrigin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());await ctx.addInitScript(({t,flag})=>{window.RB_AGREEMENT_SIGNING_MINE_ENABLED=flag;if(t)localStorage.setItem('2bl_member_token',t);},{t:initialToken,flag});
  const page=await ctx.newPage();page.on('pageerror',e=>browserErrors.push(String(e)));return {page,ctx};
 }
 async function assertNoInviteInBrowser(page){assert.equal(new URL(page.url()).hash,'');const persisted=await page.evaluate(()=>({local:Object.values(localStorage),session:Object.values(sessionStorage),text:document.body.innerText}));assert.ok(!JSON.stringify(persisted).includes(F.token));assert.equal(await page.evaluate(()=>typeof pendingAgreementInvite),'undefined');}
 const own=(token,role)=>({tenant:F.t,registrationId:F.out.receipt,role,memberToken:token});
 const wrong=await start('p1');await wrong.page.goto(inviteUrl);await wrong.page.getByText(/此邀請無法在目前帳號核對/).waitFor({timeout:15000});await assertNoInviteInBrowser(wrong.page);assert.equal(await wrong.page.locator('#rbMemberSigningMine [data-2bl-signing-role]').count(),0);assert.ok(!actions.some(x=>x.action==='agreementSigningMine'&&x.token==='p1'));await wrong.ctx.close();
 const user=await start(null);let page=user.page,ctx=user.ctx;await page.goto(inviteUrl);await page.getByText(/這是活動合約簽署邀請/).waitFor({timeout:15000});await assertNoInviteInBrowser(page);
 assert.equal(await page.locator('#rbMemberSigningMine [data-2bl-signing-role]').count(),0);
 await page.locator('#memberLookupEmail').fill(F.b);await page.locator('#memberLookupPhone').fill('0900000000');await page.locator('#memberLookupBtn').click();
 const mine=page.locator('#rbMemberSigningMine');await mine.locator('[data-2bl-signing-role="duo-2"]').waitFor({timeout:15000});
 async function roles(){return (await page.locator('#rbMemberSigningMine [data-2bl-signing-role]').evaluateAll(xs=>xs.map(x=>x.dataset['2blSigningRole']||x.getAttribute('data-2bl-signing-role')))).sort();}
 assert.deepEqual(await roles(),['duo-2','talent']);await assertNoInviteInBrowser(page);assert.equal(await page.getByText(/查無符合的報名紀錄/).count(),0);
 const dlg=page.locator('dialog[aria-label="合約簽署及個資告知"]');
 async function signRole(role){
  const row=mine.locator('[data-2bl-signing-role="'+role+'"]');await row.click();await dlg.getByRole('button',{name:'寄送本人簽署驗證碼'}).click();
  assert.equal(await dlg.locator('[aria-label="合約全文"]').innerText(),F.cfg[role==='duo-2'?'duo':role].rule);
  await dlg.getByText(/驗證碼已送至/).waitFor();assert.match(F.codes[F.b],/^\d{6}$/);await dlg.getByRole('textbox',{name:'驗證碼'}).fill(F.codes[F.b]);await dlg.getByRole('button',{name:'確認驗證碼'}).click();await dlg.getByText(/本人驗證完成/).waitFor();
  await dlg.getByRole('checkbox').check();const canvas=dlg.locator('canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox(),p=[[.14,.28],[.25,.62],[.43,.24],[.55,.68],[.75,.40]].map(([x,y])=>({x:box.x+box.width*x,y:box.y+box.height*y}));
  if(width===390){const c=await ctx.newCDPSession(page);await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p[0]]});for(const point of p.slice(1))await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await c.detach();}
  else {await page.mouse.move(p[0].x,p[0].y);await page.mouse.down();for(const point of p.slice(1))await page.mouse.move(point.x,point.y,{steps:6});await page.mouse.up();}
  await dlg.getByRole('button',{name:'儲存本人電子簽名'}).click();await dlg.getByText(/已保存電子簽名/).waitFor({timeout:15000});await dlg.getByRole('button',{name:'關閉',exact:true}).click();
  await mine.locator('[data-2bl-signing-role="'+role+'"]').filter({hasText:'查看本人已簽合約'}).waitFor({timeout:15000});
 }
 await signRole('duo-2');assert.equal((await call('agreementSigningRead',own('p2','talent'))).state,'unsigned');assert.equal((await call('agreementSigningRead',own('p1','duo-1'))).state,'unsigned');
 await signRole('talent');assert.equal((await call('agreementSigningRead',own('p2','talent'))).state,'signed');
 assert.deepEqual(await roles(),['duo-2','talent']);assert.equal(await mine.getByText(/已完成電子簽署/).count(),2);
 // Reload cleaned URL, no pending invite. Owner list still recovers both proofs from actual mine endpoint.
 await page.reload();await mine.locator('[data-2bl-signing-role="talent"]').waitFor();assert.deepEqual(await roles(),['duo-2','talent']);assert.equal(await mine.getByText(/已完成電子簽署/).count(),2);
 await page.evaluate(()=>memberLogout());assert.equal(await page.locator('#rbMemberSigningMine').count(),0);await ctx.close();
 const rep=await start('p1');page=rep.page;await page.goto(appOrigin+'/?page=member&tenant='+F.t);await page.locator('#rbMemberSigningMine [data-2bl-signing-role="photographer"]').waitFor({timeout:15000});assert.deepEqual(await roles(),['debut','duo-1','photographer','solo']);
 await page.goto(appOrigin+'/?page=session&ses='+F.s+'&tenant='+F.t);const activity=page.locator('[data-rb-coser-signing-mine]');await activity.locator('[data-2bl-signing-role="solo"]').waitFor();assert.equal(await activity.locator('[data-2bl-signing-role]').count(),4);await rep.ctx.close();
 const off=await start('p2',false);await off.page.goto(appOrigin+'/?page=member&tenant='+F.t);await off.page.locator('#memberArea').waitFor({state:'visible'});assert.equal(await off.page.locator('#rbMemberSigningMine').count(),0);await off.ctx.close();
 assert.equal((await F.q('select count(*)::int n from bl_agreement_private.signed_proofs')).rows[0].n,2);assert.equal((await F.q('select count(*)::int n from public.coser_receipt')).rows[0].n,1);
 assert.ok(actions.filter(x=>x.action==='agreementSigningInviteClaim').some(x=>x.token==='p1'));assert.ok(actions.filter(x=>x.action==='agreementSigningInviteClaim').some(x=>x.token==='p2'));assert.ok(actions.filter(x=>x.action==='agreementSigningMine').every(x=>x.sessionId===F.s));assert.deepEqual(transportErrors,[]);assert.deepEqual(browserErrors,[]);
 console.log('PASS',width,'actual encrypted synthetic invite -> guest login -> owner-only Mine, wrong actor denied, fragment removed/no storage, duo-2 + talent independent browser signatures, reload recovery, representative own 4 roles, logout/feature gate, one receipt only');
}finally{if(B)await B.close().catch(()=>{});if(api)await close(api);if(app)await close(app);if(F)await F.db.close();fs.rmSync(scratch,{recursive:true,force:true});}
