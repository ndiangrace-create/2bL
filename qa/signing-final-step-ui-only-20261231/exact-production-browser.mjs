// Imported inside synthetic exact-active VM smoke; never fetch a real service.
// All browser requests intercepted, service workers disabled, credentials and mail synthetic.
import fs from 'node:fs';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {deliverNextPartnerInvitation} from './invite-outbox.mjs';
const req=createRequire(import.meta.url);
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const T='tuibile',S='SES_46f5567c897d42a181d6',ORIGIN='https://fixture.invalid';
const W=Number(process.env.BL_BROWSER_WIDTH||390);
const dialogSelector='dialog[aria-label="合約簽署及個資告知"]';
const roleSelector=r=>'[data-2bl-signing-role="'+r+'"]';
export async function runExactBrowserFixture({worker,env,token,token2,member,member2,member3,minor,minorToken,issueMemberToken,verifyMemberSessionToken,settings,deliveries,codes,call,scopes,proofs,indexPath,width=W,productionProviderMessages,productionWaits,workerOrigin,heldExpected=false}){
 assert.ok([390,1280].includes(width));assert.ok(minor&&typeof minor.birth==='string','fixture minor required');
 const rawIndex=fs.readFileSync(indexPath,'utf8');assert.equal(gitBlob(rawIndex),'ec1d37aad7c6bd860c681be5860a36fce3f0a0e6');
 const apiLine="const API_BASE = 'https://2bl-v7.ndiangrace.workers.dev';";assert.equal(rawIndex.split(apiLine).length,2);
 const html=rawIndex.replace(apiLine,"const API_BASE = '"+ORIGIN+"/api';");
 const token3=await issueMemberToken(member3,T,env);minorToken=minorToken||await issueMemberToken(minor,T,env);
 const identity=[{token,member},{token:token2,member:member2},{token:token3,member:member3},{token:minorToken,member:minor}];
 const productionMode=Array.isArray(productionProviderMessages)&&Array.isArray(productionWaits)&&workerOrigin==='https://2b-love.com';
 if(productionMode)assert.ok(identity.every(x=>String(x.member.email).endsWith('.test')),'production fixture recipients must use reserved .test');
 async function flushSyntheticWaits(){if(!productionMode)return;for(let i=0;i<20&&productionWaits.length;i++){const batch=productionWaits.splice(0);const res=await Promise.allSettled(batch);assert.ok(res.every(x=>x.status==='fulfilled'),'synthetic waitUntil failed');}assert.equal(productionWaits.length,0);}
 const lookup=t=>identity.find(x=>x.token===t);const mProfile=x=>({...x.member,id:x.member.member_id||x.member.id,brand:x.member.brand_name||'合成品牌',profileComplete:true});
 // Synthetic page bootstrap only. Registration, special member records, consent and signing use actual VM worker.
 const session={id:S,type:'活動報名',name:'合成幻日祭',venue:'合成活動場地',description:'合成活動說明',status:'報名中',registrationOpen:true,modules:{coserTeamOnce:true},dates:[{date:'2027-03-13',start:'14:00',end:'20:00',fee:0},{date:'2027-03-14',start:'14:00',end:'20:00',fee:0}],fee:0,deposit:0};
 const actualActions=new Set(['agreementSigningCapabilities','coserSettings','registerCoserEvent','coserMine','agreementSigningMine','agreementSigningInviteClaim','agreementSigningRead','agreementSigningChallengeStart','agreementSigningChallengeVerify','agreementSigningSubmit','agreementSigningSubmissionStatus','agreementSigningFinalizeRegistration']);
 const requests=[],transportErrors=[],browserErrors=[];let B,ctx,page,phase='boot',lastActual=null,registrationShape=null;
 const classify=x=>{const v=String(x||'');return [[/登入|會員|身分|驗證/,'identity'],[/日期|出勤/,'date'],[/費用|金額|價格/,'price'],[/規範|合約|規則/,'agreement'],[/雙人|隊友|選手|角色/,'contest'],[/照片|相片|連結/,'photo'],[/攝影|拍攝/,'photographer'],[/表演|演出|秒數|時間/,'performance'],[/未開放|額滿/,'closed'],[/收件|紀錄/,'receipt'],[/資料|必填|填寫/,'input']].find(([r])=>r.test(v))?.[1]||'none-or-other';};
 const codeSafe=x=>typeof x==='string'&&/^[a-z-]{1,48}$/.test(x)?x:null;
 const contestDetail=x=>{const v=String(x||'');return [[/兩位|兩名|兩人|二人|人數/,'two-person-count'],[/重複|相同|不同|不一致/,'distinct-or-match'],[/Email|email|信箱|電子郵件/,'email'],[/手機|電話/,'phone'],[/出生|生日|年齡|未成年/,'birth'],[/暱稱|姓名|名字/,'name'],[/公開稱呼/,'public-label'],[/作品類型|作品/,'work'],[/角色/,'character'],[/時間|秒|分鐘/,'duration'],[/道具|音樂|音檔/,'props-audio'],[/定裝|照片|圖檔|連結/,'photo'],[/同意|規範|承諾/,'consent'],[/主報名|主選手|代表/,'primary'],[/不雅|裸露|限制級/,'restricted']].filter(([r])=>r.test(v)).map(([,k])=>k);};
 const safeKey=k=>typeof k==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k);
 function shape(d){
  const ent=d.entries||{},picked=Object.keys(ent).filter(k=>['solo','duo','talent','debut','photographer'].includes(k)).sort(),duo=ent.duo||{},players=Array.isArray(duo.players)?duo.players:[],p=lookup(d.memberToken)?.member;
  return {picked,rootKeys:Object.keys(d).filter(safeKey).sort(),entryKeys:Object.fromEntries(picked.map(k=>[k,Object.keys(ent[k]||{}).filter(safeKey).sort()])),duoPlayers:players.length,
   duoPrimaryType:typeof duo.primary,duoPrimaryKnown:['1','2'].includes(duo.primary),acceptDoor:duo.acceptDoor===true,nonRestricted:duo.nonRestricted===true,workEnum:['animation','manga','game','tokusatsu'].includes(duo.workType),photoNow:duo.photoMode==='now',photoHttps:/^https:\/\//.test(duo.photoUrl||''),
   propsNone:duo.props==='none',audioNone:duo.audio==='none',timesKeys:Object.keys(duo.times||{}).filter(safeKey).sort(),timesValid:['setup','show','clear'].every(k=>/^\d+$/.test(String(duo.times?.[k]||''))),timesWithin240:['setup','show','clear'].reduce((n,k)=>n+Number(duo.times?.[k]||0),0)<=240,
   players:players.map((x,i)=>({keys:Object.keys(x||{}).filter(safeKey).sort(),required:['name','alias','birth','mobile','email','work','character'].every(k=>typeof x[k]==='string'&&!!x[k].trim()),birthValid:/^\d{4}-\d{2}-\d{2}$/.test(x.birth||''),phoneValid:/^09\d{8}$/.test(x.mobile||''),emailValid:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email||''),publicAs:['alias','name'].includes(x.publicAs),matchesFixtureEmail:x.email===(i===0?p?.email:member3.email),matchesFixturePhone:String(x.mobile)===String(i===0?p?.phone:member3.phone)})),
   contactMatch:d.contact?.email===p?.email&&String(d.contact?.phone)===String(p?.phone),agreementVersionsMatch:picked.every(k=>d.agreements?.[k]===settings[k]?.version),priceRevisionMatch:d.priceRevision===settings.competitionPricing?.revision,availability:Object.fromEntries(picked.map(k=>[k,Array.isArray(ent[k]?.availability)?ent[k].availability.map(x=>/^2027-03-(13|14)$/.test(x)?x:'invalid'):[]])),debutPerformer:ent.debut?.performer==='applicant',debutSocialPresent:typeof ent.debut?.social==='string'&&!!ent.debut.social};
 }
 const {chromium}=req(process.env.PLAYWRIGHT_MODULE||'playwright');
 async function launch(){
  if(B)await B.close().catch(()=>{});
  if(process.env.CHROMIUM_MODULE){const bin=req(process.env.CHROMIUM_MODULE);B=await chromium.launch({executablePath:await bin.executablePath(),headless:true,args:bin.args.filter(x=>x!=='--disable-web-security')});}
  else if(process.env.CHROMIUM_EXECUTABLE||fs.existsSync('/usr/bin/google-chrome'))B=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
  else B=await chromium.launch({headless:true,args:['--no-sandbox']});
 }
 async function actual(action,d,u,method,headers){
  const p=method==='POST'?d:Object.fromEntries(u.searchParams);
  if(action==='registerCoserEvent'){assert.ok([token2,minorToken].includes(d.memberToken));assert.equal(d.tenant,T);assert.equal(d.sessionId,S);registrationShape=shape(d);}
  if(action==='agreementSigningCapabilities'){assert.equal(method,'GET');assert.ok(!d.memberToken);assert.equal(d.tenant,T);}else if(action.startsWith('agreementSigning'))assert.ok(identity.some(x=>x.token===d.memberToken));
  // Actual worker receives original UI payload unchanged. Synthetic origin is the already reviewed VM CORS origin.
  const url=new URL(ORIGIN+'/');url.search=u.search;
  if(!url.searchParams.has('action'))url.searchParams.set('action',action);
  const origin=productionMode?workerOrigin:action.startsWith('agreementSigning')?ORIGIN:'https://2b-love.com';
  lastActual={action,method,stage:'request'};
  const result=await worker.fetch(new Request(url,{method,headers:{origin,'content-type':'application/json;charset=utf-8'},...(method==='POST'?{body:JSON.stringify(p)}:{})}),env,{waitUntil(promise){if(productionMode)productionWaits.push(promise);}});
  await flushSyntheticWaits();
  lastActual={action,method,status:result.status,stage:'response'};
  const value=await result.json();
  if(action==='agreementSigningCapabilities'){assert.equal(value.ok,true);assert.equal(value.agreementSigningMineEnabled,true);assert.equal(value.agreementSigningNativeEnabled,true);assert.equal(value.agreementSigningNativeBundleEnabled,true);if(heldExpected)assert.equal(value.agreementSigningSubmissionHoldCoserEnabled,true);}
  lastActual={...lastActual,ok:value?.ok===true,code:codeSafe(value?.code),category:classify(value?.error||value?.message),details:contestDetail(value?.error||value?.message)};
  if(action==='registerCoserEvent'&&value?.ok===true)requests.push({action,token:d.memberToken,receipt:value.receipt,registrations:value.registrations,agreementSigning:value.agreementSigning,fee:value.contestTotal});
  return {status:result.status,value};
 }
 async function start(initialToken=null){
  await launch();ctx=await B.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390,serviceWorkers:'block'});
  await ctx.addInitScript(({initialToken})=>{if(initialToken)localStorage.setItem('2bl_member_token',initialToken);},{initialToken});
  await ctx.route('**/*',async r=>{try{
   const request=r.request(),u=new URL(request.url()),method=request.method();if(u.origin!==ORIGIN)return r.abort('blockedbyclient');
   if(request.resourceType()==='document'&&u.pathname==='/')return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
   if(u.pathname!=='/api')return r.fulfill({status:404,body:''});
   if(method==='OPTIONS')return r.fulfill({status:204,body:''});
   const d=method==='POST'?(request.postDataJSON()||{}):Object.fromEntries(u.searchParams),action=d.action||u.searchParams.get('action');
   let value=[],status=200;
   if(actualActions.has(action)){
    requests.push({action,role:d.role||null,id:d.registrationId||null,token:d.memberToken||null,mode:d.mode||null});
    const out=await actual(action,d,u,method,request.headers());value=out.value;status=out.status;
   }else if(action==='frontBootstrap')value={tenant:{name:'合成主辦'},events:[],sessions:[session],announcements:[]};
   else if(action==='getSession')value=session;
   else if(action==='getSessionAgreement')value={agreementRequired:false};
   else if(action==='coserPaymentRead')value={ok:false,code:'fixture-read-only'};
   else if(action==='memberSession'){
    const x=lookup(d.memberToken);
    if(x&&verifyMemberSessionToken)assert.equal((await verifyMemberSessionToken(env,T,x.token))?.email,x.member.email);
    value=x?{member:mProfile(x)}:{error:'fixture identity unavailable'};
   }else if(action==='memberEmailPhoneLogin'){
    const x=identity.find(y=>y.member.email===d.email&&String(y.member.phone)===String(d.phone));
    if(x&&verifyMemberSessionToken)assert.equal((await verifyMemberSessionToken(env,T,x.token))?.email,x.member.email);
    value=x?{token:x.token,member:mProfile(x)}:{error:'fixture identity unavailable'};
   }else if(action==='getMember'){
    const x=identity.find(y=>y.member.email===d.email);value=x?mProfile(x):null;
   }else if(action==='checkMemberEmailPhone')value={exists:true,match:identity.some(x=>x.member.email===d.email&&String(x.member.phone)===String(d.phone))};
   // Native general records are deliberately empty: Coser section must fetch real current coserMine independently.
   return r.fulfill({status,contentType:'application/json; charset=utf-8',body:JSON.stringify(value)});
  }catch(e){transportErrors.push('fixture transport');return r.fulfill({status:500,contentType:'application/json',body:'{"ok":false,"code":"fixture"}'});}});
  page=await ctx.newPage();page.on('pageerror',()=>browserErrors.push('page error'));return page;
 }
 const read=async(t,id,role)=>(await call('agreementSigningRead',{memberToken:t,registrationId:id,role})).raw;
 async function formFor(person,kind){
  await page.goto(ORIGIN+'/?page=session&ses='+S+'&tenant='+T);const form=page.locator('[data-coser-native] form');await form.waitFor({timeout:20000});phase='registration-form-loaded';
  await form.locator('[name="contest_choice"][value="'+kind+'"]').check();phase='registration-edit-fields';
  const fill=(name,v)=>form.locator('[name="'+name+'"]').fill(String(v)),sel=(name,v)=>form.locator('[name="'+name+'"]').selectOption(v),check=name=>form.locator('[name="'+name+'"]').check();
  const fields=async(prefix,x)=>{const alias=prefix==='team1_'?'fixture-second':prefix==='team2_'?'fixture-b':'fixture-minor';for(const [k,v] of Object.entries({name:x.name,alias,birth:x.birth||'2000-01-01',mobile:x.phone,email:x.email,work:'合成作品',character:prefix==='team2_'?'合成角色乙':'合成角色'}))await fill(prefix+k,v);await sel(prefix+'publicAs','alias');};
  if(kind==='duo'){
   await fields('team1_',person);await fields('team2_',member3);
   await fill('team','合成隊');await sel('primary','1');await sel('workType','game');await check('nonRestricted');
   await fill('performance','合成雙人演出');await fill('intro','合成簡介');for(const [k,v] of [['setup',10],['show',60],['clear',10]])await fill(k,v);
   await sel('props','none');await sel('audio','none');await sel('photoMode','now');await fill('costumePhotoUrl',ORIGIN+'/photo');
   // Current canonical date availability is shared across both team members.
   await check('duo_date_2027-03-13');await check('duo_date_2027-03-14');
   await check('pick_debut');await fill('debut_character','合成角色');await fill('debut_photoUrl',ORIGIN+'/photo');await fill('debut_social','@fixture_coser');await check('debut_date_2027-03-13');await check('agree_debut');
   assert.match(await form.locator('[data-contest-total]').innerText(),/400/);
  }else{
   await fields('solo_',person);await fill('solo_performance','合成單人演出');await fill('solo_intro','合成簡介');await fill('solo_photoUrl',ORIGIN+'/photo');await check('solo_date_2027-03-13');assert.match(await form.locator('[data-contest-total]').innerText(),/200/);
  }
  await check('agree_'+kind);phase='registration-fields-filled';
  await form.getByRole('button',{name:'核對資料並開始手寫簽名'}).click();phase='registration-await-receipt';
  await form.getByText(heldExpected?/已建立待簽收件/:/已收件｜接著完成本人簽署/).waitFor({timeout:20000});phase='registration-receipt-shown';
  return form;
 }
 async function handSign(button,expectedId,expectedRole){
  assert.equal(await button.getAttribute('data-2bl-signing-reg'),expectedId);assert.equal(await button.getAttribute('data-2bl-signing-role'),expectedRole);
  const d=page.locator(dialogSelector);if(!await d.isVisible())await button.click();await d.getByRole('button',{name:'寄送本人簽署驗證碼'}).waitFor();
  assert.equal(await d.locator('[aria-label="合約全文"]').innerText(),'共同合成正式合約。');assert.ok((await d.locator('[aria-label="個資告知全文"]').textContent()).includes('代填：先向本人或法定代理人告知'));assert.match(await d.getByText(/個人資料蒐集告知事項｜2026-12-31-signing-v3/).innerText(),/2026-12-31-signing-v3/);
  const capacity=d.getByRole('checkbox',{name:'本人簽署資格聲明'}),start=d.getByRole('button',{name:'寄送本人簽署驗證碼'});assert.equal(await capacity.isChecked(),false);assert.equal(await start.isDisabled(),true);await capacity.check();await start.click();await d.getByText(/驗證碼已送至/).waitFor();
  const code=typeof codes.at(-1)==='string'?codes.at(-1):codes.at(-1)?.code;assert.match(code,/^\d{6}$/);
  await d.getByRole('textbox',{name:'驗證碼'}).fill(code);await d.getByRole('button',{name:'確認驗證碼'}).click();await d.getByText(/本人驗證完成/).waitFor();
  const save=d.getByRole('button',{name:'儲存本人電子簽名'});assert(await save.isDisabled());
  await d.getByRole('checkbox').nth(1).check();assert(await save.isDisabled());
  const c=d.locator('canvas');await c.scrollIntoViewIfNeeded();const box=await c.boundingBox(),points=[[.14,.28],[.25,.62],[.43,.24],[.55,.68],[.75,.4]].map(([x,y])=>({x:box.x+box.width*x,y:box.y+box.height*y}));
  if(width===390){const cd=await ctx.newCDPSession(page);await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[points[0]]});for(const p of points.slice(1))await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p]});await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cd.detach();}
  else{await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();for(const p of points.slice(1))await page.mouse.move(p.x,p.y,{steps:6});await page.mouse.up();}
  assert.equal(await save.isEnabled(),true);await save.click();await d.getByText(/已保存電子簽名/).waitFor({timeout:15000});assert.equal(await d.getByText('本人已滿18歲，或具有合法代表／簽署權限，並由本人完成本次簽署。',{exact:true}).count(),1);assert.match(await d.getByText(/聲明版本：/).innerText(),/capacity-v1-20261231.*記錄時間/);if(heldExpected){const finish=d.getByRole('button',{name:'完成正式送出（本人簽署）'});await finish.waitFor();assert.equal(requests.filter(x=>x.action==='agreementSigningFinalizeRegistration'&&x.id===expectedId&&x.role===expectedRole).length,0);await finish.click();await d.getByText(/本人已確認|本次報名簽署流程已完成/).waitFor();}await d.getByRole('button',{name:'關閉',exact:true}).click();
 }
 let teamId,minorId;
 try{
  phase='representative-native-registration';await start(token2);const f=await formFor(member2,'duo');
  const receipt=requests.filter(x=>x.action==='registerCoserEvent'&&x.receipt).at(-1);assert.equal(receipt.fee,400);assert.equal(receipt.registrations.length,2);teamId=receipt.registrations.find(x=>x.kind==='duo').registrationId;
  assert.match(teamId,/^REG-COSER-[a-f0-9]{32}-duo$/i);const continuation=f.locator('[data-rb-signing-after-submit]');assert.equal(await continuation.locator(roleSelector('duo-2')).count(),0);
  await handSign(continuation.locator(roleSelector('duo-1')),teamId,'duo-1');
  if(heldExpected){const debutId=receipt.registrations.find(x=>x.kind==='debut').registrationId;await handSign(continuation.locator(roleSelector('debut')),debutId,'debut');const pending=(await call('agreementSigningSubmissionStatus',{memberToken:token2,sessionId:S,registrationId:teamId,role:'duo-1'})).raw;assert.equal(pending.state,'awaiting-signatures');assert.equal(pending.remainingCount,1);}
  assert.equal((await read(token2,teamId,'duo-1')).state,'signed');assert.equal((await read(token2,teamId,'duo-2')).ok,false);const partnerBefore=await read(token3,teamId,'duo-2');assert.ok(partnerBefore.ok===false||partnerBefore.state==='unsigned');assert.equal([...proofs.values()].filter(p=>p.registrationId===teamId||[...scopes.values()].some(s=>s.id===p.scopeId&&s.registrationId===teamId)).length,1);
  await f.locator('[data-native-mine]').click();const own=page.locator('[data-coser-member-card][data-coser-kind="duo"]');await own.waitFor();await own.locator(roleSelector('duo-1')).click();await page.locator(dialogSelector).getByText(/已保存電子簽名/).waitFor();await page.locator(dialogSelector).getByRole('button',{name:'關閉',exact:true}).click();
  // Exact encrypted invitation delivery code, mock sender only.
  phase='synthetic-invite-delivery';const invitation=deliveries.find(x=>x.role==='duo-2');assert(invitation);let sent=null,finished=false;
  if(productionMode){await worker.scheduled({cron:'* * * * *'},env,{waitUntil(promise){productionWaits.push(promise);}});await flushSyntheticWaits();const captured=productionProviderMessages.find(x=>x.idem.endsWith('signing-invite-'+invitation.inviteId));assert.ok(captured&&captured.p.to.length===1&&captured.p.to[0]===member3.email);const href=captured.p.html.match(/href="([^"]+)"/)?.[1];assert.ok(href);const u=new URL(href);assert.equal(u.origin,workerOrigin);assert.match(u.hash,/^#agreementSigningInvite=[a-f0-9]{64}$/);sent={recipient:member3.email,url:ORIGIN+u.pathname+u.search+u.hash};finished=true;}else{
  const delivery=await deliverNextPartnerInvitation(env,{tenant:T,sessionId:S,dbRpc:async(_e,fn,p)=>{if(fn==='bl_agreement_candidate_invite_mail_lease')return {...invitation,leaseId:p.l};if(fn==='bl_agreement_candidate_invite_mail_finish'){finished=p.outcome==='sent';return true;}throw Error('fixture invite RPC denied');},provider:{synthetic:true,idempotent:true,send:async x=>{sent=x;return {accepted:true}}}});
  assert.equal(delivery.state,'sent');}assert(finished&&sent?.recipient===member3.email);const inviteUrl=sent.url,inviteToken=new URL(inviteUrl).hash.split('=')[1];assert.match(inviteToken,/^[a-f0-9]{64}$/);
  phase='wrong-actor-invitation';await start(token2);await page.goto(inviteUrl);await page.getByText(/此邀請無法在目前帳號核對/).waitFor({timeout:15000});assert.equal(new URL(page.url()).hash,'');assert.equal(await page.locator('#rbMemberSigningMine '+roleSelector('duo-2')).count(),0);
  phase='partner-independent-ui-login';await start(null);await page.goto(inviteUrl);await page.getByText(/這是活動合約簽署邀請/).waitFor({timeout:15000});
  await page.locator('#memberLookupEmail').fill(member3.email);await page.locator('#memberLookupPhone').fill(String(member3.phone));await page.locator('#memberLookupBtn').click();
  const mine=page.locator('#rbMemberSigningMine');await mine.locator(roleSelector('duo-2')).waitFor({timeout:15000});assert.equal(await mine.locator(roleSelector('duo-1')).count(),0);
  assert.equal(new URL(page.url()).hash,'');assert.ok(await page.evaluate(t=>!JSON.stringify([...Object.values(localStorage),...Object.values(sessionStorage),document.body.innerText]).includes(t),inviteToken));
  await handSign(mine.locator(roleSelector('duo-2')),teamId,'duo-2');assert.equal((await read(token3,teamId,'duo-2')).state,'signed');assert.equal((await read(token2,teamId,'duo-1')).state,'signed');
  if(heldExpected){const done=(await call('agreementSigningSubmissionStatus',{memberToken:token3,sessionId:S,registrationId:teamId,role:'duo-2'})).raw;assert.equal(done.state,'finalized');assert.equal(done.remainingCount,0);}
  await page.reload();await mine.locator(roleSelector('duo-2')).waitFor();await mine.locator(roleSelector('duo-2')).click();await page.locator(dialogSelector).getByText(/已保存電子簽名/).waitFor();
  phase='minor-paper-only';await start(minorToken);const mf=await formFor(minor,'solo');const mreq=requests.filter(x=>x.action==='registerCoserEvent'&&x.receipt).at(-1);minorId=mreq.registrations.find(x=>x.kind==='solo').registrationId;assert.equal(mreq.fee,200);
  const d=page.locator(dialogSelector);if(!await d.isVisible())await mf.locator('[data-rb-signing-after-submit] '+roleSelector('solo')).click();await d.getByText(/法定代理人同意/).waitFor();assert.equal(await d.locator('canvas').count(),0);assert.equal(await d.getByRole('button',{name:'寄送本人簽署驗證碼'}).count(),0);assert.equal(await d.getByRole('button',{name:'儲存本人電子簽名'}).count(),0);
  await d.getByRole('button',{name:'改用現場紙本簽名'}).click();await d.getByText(/尚未簽署/).waitFor();assert.equal(await d.getByText(/已保存電子簽名/).count(),0);if(heldExpected){await d.getByRole('button',{name:'確認紙本簽署安排'}).click();await d.getByText(/本人已確認/).waitFor();}const paper=await read(minorToken,minorId,'solo');assert.equal(paper.state,'paper');assert.equal(paper.requiresGuardian,true);
  assert.equal((await read(minorToken,teamId,'duo-1')).ok,false);
  const teamProofs=[...proofs.values()].filter(p=>p.registrationId===teamId||[...scopes.values()].some(s=>s.id===p.scopeId&&s.registrationId===teamId));assert.equal(teamProofs.length,2);assert.equal(new Set(teamProofs.map(p=>p.signerId)).size,2);
  assert.ok(requests.filter(x=>x.action==='agreementSigningCapabilities').length>=3);assert.equal(requests.filter(x=>['agreementSigningFinalizeRegistration','agreementSigningSubmissionStatus'].includes(x.action)).length,0);assert.deepEqual(transportErrors,[]);assert.deepEqual(browserErrors,[]);
  return {passed:true,width,coverage:'actual-browser-to-exact-worker-vm; synthetic REST and OTP provider only',productionMode,heldExpected,holdAPICalls:0,authoritativeCapabilities:true,capacityDeclaration:true,canonicalReceipt:true,memberTokenVerified:true,adultIndependent:true,minorPaperOnly:true,existingMineReopen:true,registrationFeePreserved:true,externalEgress:false};
 }catch(e){
  let domCategory='none-or-other',invalidControls=0;
  try{const dom=await page.locator('[data-coser-native] form').evaluate(f=>({status:f.querySelector('.submit-row [role=status]')?.textContent||'',invalid:f.querySelectorAll(':invalid').length}));domCategory=classify(dom.status);invalidControls=Number(dom.invalid)||0;}catch{}
  const diagnostic={stage:phase,lastActual,registrationShape,domCategory,invalidControls,requestCount:requests.length,registrationRequests:requests.filter(x=>x.action==='registerCoserEvent'&&!x.receipt).length,receiptCount:requests.filter(x=>x.action==='registerCoserEvent'&&x.receipt).length,transportErrors:transportErrors.length,browserErrors:browserErrors.length};
  const err=Error('SIGNING_BROWSER_'+phase.replaceAll('-','_').toUpperCase(),{cause:e});err.safeBrowserDiagnostics=diagnostic;throw err;
 }
 finally{if(B)await B.close().catch(()=>{});}
}
