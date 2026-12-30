import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';

const here=fileURLToPath(new URL('.',import.meta.url));
const backend=resolve(process.env.BACKEND_DIR||join(here,'../../agreement-signing-candidate/phase2-unverified'));
const candidate=resolve(process.env.FRONTEND_INDEX||join(here,'index.signature-pr152-candidate.html'));
const width=Number(process.env.WIDTH||390);
assert.ok([390,1280].includes(width));
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const sha=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const original=readFileSync(candidate,'utf8');
assert.equal(sha(original),'4025c734129fc771eff791e105c5119db326bf09');
const pinnedBackendFiles=[["adapter.sql","3dae4f3a688b867b14345bf22d56c01caab14b00"],["coser-link.mjs","c5902f4bb8111f4476f41e394146bca7aa7d8978"],["coser-receive-hook.mjs","7ac52ae9e3dea7d09714cda9138224306903e302"],["coser-receive.sql","26902ea5d29288c3f1e7feacd2e0c68f403aec70"],["invite.mjs","6b8bf8d02eed99f1681a40130112f1547d82a617"],["invite.sql","b32b7d4615f7f4f488002dc2c1f573dc889f4fc0"],["native-integration.mjs","32f627b6b3e05dddaa881d2ce37ee38cc05bbe46"],["native-link.mjs","4674184102481547150b4bc61dc308e5e7904d56"],["native-link.sql","e08c6e84b9860f5cf70156d1f607e58def506bce"],["patch-tracked-native.mjs","5ced4050d7b57bc7751a891cb2677147f60a67d8"],["phase2.integration.test.mjs","e28e7eff77e2776c2cdb2a027d89f62a2c4f551f"],["privacy-canonical.mjs","e8187b8040bbe2def31ccbce53b4abf2538561fd"],["private-proof.sql","be124df418ba99149a00b65234a3d6dd8d273ba3"],["roster.mjs","e499db9a59f1a5ef673abccb1da01ff493d0b557"],["roster.sql","c565a0407ef161e6cded5349245b2cf9dfc84b06"],["service.mjs","191d6b8e9f4596b644898445546577311b983697"],["tracked-coser-fixture.sql","f62882be2b92dc039db7381b5154e2bc515ecf43"],["worker-adapter.mjs","561c6c9cf5436bedea4c8e4c622571ffe2c18bdf"]];
for(const [name,hash] of pinnedBackendFiles)assert.equal(sha(readFileSync(join(backend,name),'utf8')),hash,'Backend source hash mismatch: '+name);
const fixtureSource=readFileSync(join(backend,'phase2.integration.test.mjs'),'utf8');
assert.equal(sha(fixtureSource),'e28e7eff77e2776c2cdb2a027d89f62a2c4f551f');
const scratch=mkdtempSync(join(tmpdir(),'2bl-combo-qa-'));
const origin='http://127.0.0.1';
const listen=server=>new Promise((res,rej)=>server.once('error',rej).listen(0,'127.0.0.1',()=>res(origin+':'+server.address().port)));
const close=server=>new Promise(res=>{server.close(res);server.closeAllConnections();});
let app,api,browser,F;
try {
 // Frontend uses the real candidate. ONLY redirect its one API address to local HTTP.
 let html;
 app=createServer((req,res)=>{
   if(req.headers['sec-fetch-dest']!=='document'&&!String(req.headers.accept||'').includes('text/html')){res.writeHead(404,{'Content-Type':'text/plain'});res.end('fixture has no external assets');return;}
   res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(html);
 });
 const appOrigin=await listen(app);
 // Start from the pinned backend test's actual SQL and receipt hooks, stopping before its synthetic signatures.
 const boundary=fixtureSource.indexOf('const p1={tenant:t,registrationId:saved.receipt');
 assert.ok(boundary>0);
 let setup=fixtureSource.slice(0,boundary)
  .replace("from '@electric-sql/pglite'",'from '+JSON.stringify(pathToFileURL(join(backend,'node_modules/@electric-sql/pglite/dist/index.js')).href))
  .replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(resolve(backend,p)).href))
  .replace("allowedOrigin:o=>o==='https://fixture.invalid'","allowedOrigin:o=>o==="+JSON.stringify(appOrigin))
  .replace("assertSession:async(e,tenant,sid)=>tenant===t&&sid===s","assertSession:async(e,tenant,sid)=>(tenant===t&&sid===s)||(tenant==='fixture'&&sid==='SES_A')");
 assert.ok(setup.includes('allowedOrigin:o=>o==='+JSON.stringify(appOrigin)));
 assert.ok(setup.includes("sid==='SES_A'"));
 setup+='\nexport {db,q,count,env,saved,worker,codes,a,b,t,s,v,canonical,cfg,nativeMineHook,dbRpc,verifyMemberSessionToken};\n';
 const setupPath=join(scratch,'fixture.mjs');writeFileSync(setupPath,setup);
 process.chdir(backend); F=await import(pathToFileURL(setupPath).href);
 const receipt=F.saved.receipt;
 assert.ok(receipt);assert.equal(await F.count('bl_agreement_private.signed_proofs'),0);
 const actions=[],transportErrors=[];
 const roleFor=token=>token==='p1'?'duo-1':token==='p2'?'duo-2':null;
 const descriptor=(id,role)=>({registrationId:id,agreementSigningAvailable:true,agreementSigningRole:role});
 const ses={id:F.s,type:'活動報名',name:'合成幻日祭',venue:'合成場地',description:'合成測試',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2099-03-13',start:'14:00',end:'20:00',fee:300}],fee:300,deposit:0};
 const publicCfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true},competitionPricing:{active:true,revision:'price-fixture',duo:300,solo:150},duo:{open:true,rule:F.cfg.duo.rule,version:F.v}};
 // Signing API goes through actual backend Worker Request/Response, never mock results.
 // The unrelated frontBootstrap/Coser account/receipt listing is a narrow synthetic transport adapter.
 let apiOrigin;
 async function postWorker(action,p) {
  const result=await F.worker.fetch(new Request(apiOrigin+'/?action='+action,{method:'POST',headers:{origin:appOrigin,'content-type':'application/json'},body:JSON.stringify({action,...p})}),F.env);
  return result.json();
 }
 api=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,apiOrigin);
   const chunks=[];for await(const c of req)chunks.push(c);
   const bytes=Buffer.concat(chunks),data=bytes.length?JSON.parse(bytes.toString()):{};
   const params=Object.fromEntries(url.searchParams);
   const action=params.action||data.action;
   if(process.env.DEBUG_QA)console.log('HTTP',req.method,action);
   if(action?.startsWith('agreementSigning')){
    if(req.method==='POST')actions.push({action,tenant:data.tenant,role:data.role,registrationId:data.registrationId,token:data.memberToken,revision:data.revision,proofPoints:data.signature?.strokes?.flat()?.length||0});
    const request=new Request(url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:bytes}:{})});
    const response=await F.worker.fetch(request,F.env);
    const body=Buffer.from(await response.arrayBuffer());
    if(process.env.DEBUG_QA){let data={};try{data=JSON.parse(body)}catch{}console.log('Worker',response.status,req.headers.origin||'NO ORIGIN',data.ok,data.code||'',data.scope?.role||'');}
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(body);return;
   }
   const cors={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Content-Type':'application/json'};
   if(req.method==='OPTIONS'){res.writeHead(204,cors);res.end();return;}
   const token=data.memberToken||params.memberToken,tenant=data.tenant||params.tenant||'tuibile';
   let out=[];
   if(action==='frontBootstrap')out={tenant:{name:'測試'},sessions:[ses],events:[],announcements:[]};
   else if(action==='getSession')out=params.id===ses.id?ses:null;
   else if(action==='getSessionAgreement')out={agreementRequired:false};
   else if(action==='coserSettings')out=publicCfg;
   else if(action==='memberSession'){const result=await F.verifyMemberSessionToken(F.env,tenant,token);out=result?{member:{...result.member,id:result.email,phone:'0900000000'}}:{error:'invalid'};}
   else if(action==='coserMine'){
    const role=roleFor(token);
    const result=role?await postWorker('agreementSigningRead',{tenant:F.t,registrationId:receipt,role,memberToken:token}):null;
    out={entries:result?.ok?[{kind:'duo',status:'pending',receipt,agreementSigning:descriptor(receipt,role)}]:[]};
   }else if(action==='getMyRegs'&&tenant==='fixture'&&token==='p1'){
    out=[];for(const id of ['REG_OK','REG_L1']){const d=await F.nativeMineHook(F.env,tenant,{email:F.a},{id,tenant_id:'fixture',session_id:'SES_A',email:F.a},F.dbRpc);
    out.push({id,sessionId:'SES_A',sessionName:'合成原生單人 '+id,status:'待審核',total:0,...d});}
   }
   res.writeHead(200,cors);res.end(JSON.stringify(out));
  }catch(e){transportErrors.push(String(e));res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"fixture transport"}');}
 });
 apiOrigin=await listen(api);
 const endpoint="const API_BASE = 'https://2bl-v7.ndiangrace.workers.dev';";
 assert.equal(original.split(endpoint).length,2);
 html=original.replace(endpoint,"const API_BASE = '"+apiOrigin+"';");
 browser=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args.filter(a=>a!=='--disable-web-security')});
 const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390});
 // Prohibit all external pages, real services, fonts and assets. Browser can only access these 2 loopback listeners.
 await ctx.route('**/*',route=>[appOrigin,apiOrigin].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
 const page=await ctx.newPage();const browserErrors=[];page.on('pageerror',e=>browserErrors.push(String(e)));
 const dialog=page.locator('dialog[aria-label="合約簽署及個資告知"]');
 async function openActor(token,role,tenant='tuibile'){
   await page.goto(appOrigin+'/?page=session&ses='+F.s+'&tenant='+tenant);
   await page.evaluate(t=>{memberSaveToken(t);sessionStorage.removeItem('2bl_tenant');},token);
   await page.reload();
   const selector=page.locator('[data-2bl-signing-role="'+role+'"]');
   await selector.waitFor({state:'visible',timeout:15000});
   assert.equal(await page.locator('[data-2bl-signing-role="'+(role==='duo-1'?'duo-2':'duo-1')+'"]').count(),0);
   await selector.click();
   try{await dialog.getByText(/合約版本：/).waitFor({timeout:10000});}catch(e){console.log('dialog fixture',await dialog.innerText().catch(()=>''),transportErrors,browserErrors);throw e;}
   assert.equal(await dialog.getByText('合約版本：'+F.v).count(),1);
 }
 async function closeDialog(){await dialog.getByRole('button',{name:'關閉',exact:true}).click();await dialog.waitFor({state:'detached'});}
 async function drawAndSubmit(email) {
   const save=dialog.getByRole('button',{name:'儲存本人電子簽名'});
   assert.equal(await save.isEnabled(),false);
   await dialog.getByRole('button',{name:'寄送本人簽署驗證碼'}).click();
   await dialog.getByText(/驗證碼已送至/).waitFor();
   // OTP only in this fixture's in-memory fake mailbox. Never print it, log it or send any email.
   const code=F.codes[email];assert.match(code,/^[0-9]{6}$/);
   await dialog.getByRole('textbox',{name:'驗證碼'}).fill(code);
   await dialog.getByRole('button',{name:'確認驗證碼'}).click();
   await dialog.getByText(/本人驗證完成/).waitFor();
   await dialog.getByRole('checkbox').check();
   const canvas=dialog.locator('canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();
   const p=[[.14,.28],[.25,.62],[.43,.24],[.55,.68],[.75,.40]].map(([x,y])=>({x:box.x+box.width*x,y:box.y+box.height*y}));
   if(width===390){
    const c=await ctx.newCDPSession(page);
    await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p[0]]});
    for(const point of p.slice(1))await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});
    await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await c.detach();
   }else {
    await page.mouse.move(p[0].x,p[0].y);await page.mouse.down();
    for(const point of p.slice(1))await page.mouse.move(point.x,point.y,{steps:6});
    await page.mouse.up();
   }
   assert.equal(await save.isEnabled(),true);
   await save.click();await dialog.getByText(/已保存電子簽名/).waitFor({timeout:15000});
 }
 const own=(token,role,tenant=F.t)=>({tenant,registrationId:receipt,role,memberToken:token});
 console.log('Stage browser started; testing scoped worker read');
 const initial1=await postWorker('agreementSigningRead',own('p1','duo-1')),initial2=await postWorker('agreementSigningRead',own('p2','duo-2'));
 assert.equal(initial1.state,'unsigned');assert.equal(initial2.state,'unsigned');assert.deepEqual(initial1.agreement,initial2.agreement);
 assert.equal((await postWorker('agreementSigningRead',own('p1','duo-2'))).ok,false);
 assert.equal((await postWorker('agreementSigningRead',own('p2','duo-1'))).ok,false);
 assert.equal((await postWorker('agreementSigningRead',own('p2','duo-2','fixture'))).ok,false);
 // Malicious submit has plausible proof but wrong scope, must not write a partner proof.
 const forged={...own('p1','duo-2'),revision:initial2.agreement.revision,requestId:crypto.randomUUID(),mode:'electronic',consentElectronic:true,signature:{width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]}};
 assert.equal((await postWorker('agreementSigningSubmit',forged)).ok,false);
 assert.equal(await F.count('bl_agreement_private.signed_proofs'),0);
 console.log('Stage p1 browser page');
 await openActor('p1','duo-1');
 assert.equal(await dialog.locator('[aria-label="合約全文"]').innerText(),initial1.agreement.content);
 assert.equal(await dialog.locator('[aria-label="個資告知全文"]').innerText(),initial1.agreement.privacyDisclosure.content);
 await drawAndSubmit(F.a);
 await closeDialog();
 const after1=await postWorker('agreementSigningRead',own('p1','duo-1'));
 assert.equal(after1.state,'signed');assert.equal((await postWorker('agreementSigningRead',own('p2','duo-2'))).state,'unsigned');
 // Change fixture public Coser rule (NOT saved scope) after player 1 signs. Exact saved version must still reopen.
 await F.q("update public.coser_event_option set rule_version='261231-3', rule_text='改版公開規則' where tenant_id=$1 and session_id=$2 and kind='duo'",[F.t,F.s]);
 publicCfg.duo.version='261231-3';publicCfg.duo.rule='改版公開規則';
 console.log('Stage p1 browser page');
 await openActor('p1','duo-1');
 await dialog.getByText(/已保存電子簽名/).waitFor();
 assert.equal(await dialog.locator('[aria-label="合約全文"]').innerText(),initial1.agreement.content);
 assert.equal(await dialog.getByRole('button',{name:'儲存本人電子簽名'}).count(),0);
 await closeDialog();
 await openActor('p2','duo-2');
 assert.equal(await dialog.locator('[aria-label="合約全文"]').innerText(),initial2.agreement.content);
 await drawAndSubmit(F.b);await closeDialog();
 const after2=await postWorker('agreementSigningRead',own('p2','duo-2'));
 assert.equal(after2.state,'signed');assert.notEqual(after2.proof.id,after1.proof.id);
 assert.deepEqual(after2.agreement,initial2.agreement);
 await openActor('p2','duo-2');await dialog.getByText(/已保存電子簽名/).waitFor();await closeDialog();
 assert.equal(await F.count('bl_agreement_private.signed_proofs'),2);
 assert.equal(actions.filter(a=>a.action==='agreementSigningSubmit').length,2);
 assert.ok(actions.filter(a=>a.action==='agreementSigningSubmit').every(a=>a.proofPoints>=3));
 console.log('PASS',width,'real browser touch/mouse -> actual Worker + PGlite: independent duo roles, OTP, both electronic signatures, re-open after public revision, role/tenant denied');
 // Native record via real front renderMyRegs and backend nativeMine hook. Use fixture account descriptor, not invented evidence.
 await page.goto(appOrigin+'/?page=member&tenant=fixture');
 await page.evaluate(()=>{memberSaveToken('p1');sessionStorage.setItem('2bl_tenant','fixture');});
 await page.reload();
 const nativeButton=page.locator('[data-2bl-signing-reg="REG_OK"]');
 if(!(await nativeButton.isVisible())){
   // The fixture does not emulate the full legacy login UI; fetch from real isolated transport and render the native records.
   const nativeInit=await page.evaluate(async()=>{
    memberSaveToken('p1');
    const regs=await apiPost({action:'getMyRegs',memberToken:memberSafeToken()});
    navTo('member');memberShowArea('regs');renderMyRegs(regs);
    document.getElementById('myRegsList').style.display='block';
    return {tenant:TENANT_ID,token:memberSafeToken(),records:regs?.length,descriptors:regs?.map(r=>({id:r.id,available:r.agreementSigningAvailable,role:r.agreementSigningRole}))};
   });
   if(process.env.DEBUG_QA)console.log('Native initialization fixture',nativeInit);
 }
 try{await nativeButton.waitFor({state:'visible',timeout:10000});}catch(e){console.log('fixture visible state',await page.evaluate(()=>({tenant:TENANT_ID,token:memberSafeToken(),recordText:document.querySelector('#myRegsList')?.innerText,activePage:document.querySelector('.page.active')?.id})));throw e;}await nativeButton.click();
 await dialog.getByText('合約版本：261230-2').waitFor();
 assert.equal(await dialog.locator('[aria-label="合約全文"]').innerText(),'原始版本條款');
 await drawAndSubmit(F.a);await closeDialog();
 const native=await postWorker('agreementSigningRead',{tenant:'fixture',registrationId:'REG_OK',role:'registrant',memberToken:'p1'});
 assert.equal(native.state,'signed');assert.equal(native.agreement.content,'原始版本條款');assert.equal(await F.count('bl_agreement_private.signed_proofs'),3);
 assert.equal((await postWorker('agreementSigningRead',{tenant:'fixture',registrationId:'REG_OK',role:'registrant',memberToken:'p2'})).ok,false);
 const paperButton=page.locator('[data-2bl-signing-reg="REG_L1"]');
 await paperButton.waitFor({state:'visible'});await paperButton.click();
 await dialog.getByRole('button',{name:'改用現場紙本簽名'}).click();
 await dialog.getByText(/已登記改用現場紙本，尚未簽署/).waitFor();
 assert.equal(await dialog.getByText(/已保存電子簽名/).count(),0);
 await closeDialog();
 await paperButton.click();await dialog.getByText(/已登記改用現場紙本，尚未簽署/).waitFor();await closeDialog();
 const paper=await postWorker('agreementSigningRead',{tenant:'fixture',registrationId:'REG_L1',role:'registrant',memberToken:'p1'});
 assert.equal(paper.state,'paper');assert.equal(paper.proof.mode,'paper');assert.equal(await F.count('bl_agreement_private.signed_proofs'),4);
 const proofs=await F.q("select proof from bl_agreement_private.signed_proofs");
 assert.equal(proofs.rows.filter(r=>r.proof.mode==='electronic').length,3);
 const paperProof=proofs.rows.find(r=>r.proof.mode==='paper').proof;assert.equal(paperProof.signature,null);assert.equal(paperProof.consentElectronic,false);assert.equal(paperProof.verificationId,null);
 console.log('PASS',width,'paper path real database: unsigned electronic consent, null signature, persistent explicitly paper state');
 assert.deepEqual(transportErrors,[]);assert.deepEqual(browserErrors,[]);
 console.log('PASS',width,'native record exact pre-update agreement -> real Worker/SQL signature; wrong owner denied; 3 independent proof rows');
} catch(e){console.error('QA failure',e);throw e;} finally{
 if(browser)await browser.close();if(api)await close(api);if(app)await close(app);
 if(F)await F.db.close();rmSync(scratch,{recursive:true,force:true});
}
