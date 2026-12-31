// Isolated actual Chromium -> exact bundled Worker, injected synthetic REST/provider only.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ORIGIN='https://fixture.invalid',T='tuibile';
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const dlg='dialog[aria-label="合約簽署及個資告知"]';
const stateNames=['awaiting-signatures','awaiting-paper-review','finalized','legacy'];
const safeCode=s=>typeof s==='string'&&/^[a-z-]{1,48}$/.test(s)?s:null;
export async function runExactNativeHeldBrowser({worker,env,member,token,session,sessions,bundle,tenant=T,call,rows,scopes,proofs,deliveredCodes,providerMessages,pending=[],indexPath,width=390}){
 assert.equal(tenant,T);assert.ok([390,1280].includes(width));assert.match(member.email,/\.test$/);assert.ok(token&&sessions&&bundle);assert.ok(Array.isArray(deliveredCodes));
 const raw=fs.readFileSync(indexPath,'utf8');assert.equal(blob(raw),'cf941ed0622887eaddb1459703aaf4c86f89519f');
 const marker="const API_BASE = 'https://2bl-v7.ndiangrace.workers.dev';";assert.equal(raw.split(marker).length,2);const html=raw.replace(marker,"const API_BASE = '"+ORIGIN+"/api';");
 const profile={...member,id:member.member_id||member.id,brand:member.brand_name||member.brand||'合成品牌',source:'members',profileComplete:true,fb:'https://example.test/fixture',sellCat:'文創',invoiceEmail:member.email};
 const normalize=x=>({...x,id:x.id,type:x.type||'市集場次',name:x.name||x.id,venue:x.venue||'合成場地',description:x.description||'合成說明',status:'報名中',registrationOpen:true,agreementRequired:x.agreementRequired??x.agreement_required??true,agreementTitle:x.agreementTitle??x.agreement_title,agreementVersion:x.agreementVersion??x.agreement_version,modules:x.modules??x.modules_json??{},dates:x.dates??x.dates_json??[],fee:Number(x.fee??700),deposit:Number(x.deposit??500)});
 const vendor=normalize(session),all=[vendor,...sessions.map(normalize)].filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i);
 const legs=(bundle.sessions||[]).map(x=>all.find(y=>y.id===(typeof x==='string'?x:x.id))||normalize(x));
 assert.equal(legs.length,3);assert.equal(legs.filter(x=>x.agreementRequired).length,2);
 const bundleDisplay={...bundle,id:bundle.id,name:bundle.name||'合成組合',bundlePrice:bundle.bundlePrice??bundle.bundle_price??2100,sessions:legs};
 const actualActions=new Set(['agreementSigningCapabilities','getSessionAgreement','register','registerBundle','getMyRegs','agreementSigningRead','agreementSigningChallengeStart','agreementSigningChallengeVerify','agreementSigningSubmit','agreementSigningSubmissionStatus','agreementSigningFinalizeRegistration','agreementSigningMine']);
 let phase='boot',last=null,page=null;const requests=[],receipts=[],errors=[],transport=[],agreementShapes=[];
 async function drain(){for(let i=0;i<20&&pending.length;i++){const batch=pending.splice(0);const out=await Promise.allSettled(batch);assert.ok(out.every(x=>x.status==='fulfilled'),'synthetic provider wait failed');}assert.equal(pending.length,0);}
 async function actual(action,p,u,method){
  const endpoint=new URL(ORIGIN+'/');endpoint.search=u?.search||'';endpoint.searchParams.set('action',action);
  last={action,method};const response=await worker.fetch(new Request(endpoint,{method,headers:{origin:'https://2b-love.com','content-type':'application/json;charset=utf-8'},...(method==='POST'?{body:JSON.stringify(p)}:{})}),env,{waitUntil:p=>pending.push(p),passThroughOnException(){}});await drain();
  const value=await response.json();last={...last,status:response.status,code:safeCode(value?.code),ok:value?.ok===true||value?.success===true};
  requests.push({action,id:p.registrationId||p.sessionId||null,role:p.role||null,state:value?.state??value?.submissionState??null});if(action==='getSessionAgreement'){const a=value?.data??value;agreementShapes.push({id:/^SES_FIXTURE_[A-Z][0-9]$/.test(p.id||'')?p.id:null,required:a?.agreementRequired===true,requiredType:typeof a?.agreementRequired,title:typeof a?.title==='string'&&!!a.title.trim(),version:typeof a?.version==='string'&&!!a.version.trim(),content:typeof a?.content==='string'&&!!a.content.trim(),wrapped:!!value?.data,error:!!value?.error});}
  if(action==='agreementSigningCapabilities'){assert.equal(method,'GET');assert.notEqual(value.agreementSigningSubmissionHoldNativeEnabled,true);assert.equal(value.agreementSigningNativeCheckboxEnabled,true);assert.equal(value.agreementSigningCoserCheckboxEnabled,true);assert.notEqual(value.agreementSigningSubmissionHoldBundleEnabled,true);assert.equal(value.agreementSigningBundleCheckboxEnabled,true);}
  if(['register','registerBundle'].includes(action)){assert.equal(p.memberToken,token);assert.equal(p.tenant,T);if(value?.success===true||value?.ok===true)receipts.push({action,body:p,value});}
  if(action.startsWith('agreementSigning')&&action!=='agreementSigningCapabilities')assert.equal(p.memberToken,token);
  return {status:response.status,value};
 }
 const requestDirect=async(action,p)=> (await actual(action,{tenant:T,memberToken:token,role:'registrant',...p},null,'POST')).value;
 const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');let browser;
 if(process.env.CHROMIUM_MODULE){const binary=require(process.env.CHROMIUM_MODULE);browser=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args.filter(x=>x!=='--disable-web-security')});}
 else browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390,serviceWorkers:'block'});
  await ctx.route('**/*',async route=>{try{const rq=route.request(),u=new URL(rq.url()),method=rq.method();if(u.origin!==ORIGIN)return route.abort('blockedbyclient');if(rq.resourceType()==='document'&&u.pathname==='/')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});if(u.pathname!=='/api')return route.fulfill({status:404,body:''});if(method==='OPTIONS')return route.fulfill({status:204,body:''});const p=method==='POST'?(rq.postDataJSON()||{}):Object.fromEntries(u.searchParams),action=p.action||u.searchParams.get('action'),id=p.id||p.sessionId;let value=[],status=200;
    if(actualActions.has(action)){const out=await actual(action,p,u,method);value=out.value;status=out.status;}
    else if(action==='frontBootstrap')value={tenant:{name:'合成主辦'},events:[],sessions:all,announcements:[]};
    else if(action==='getSession')value=all.find(x=>x.id===id)||null;
    else if(action==='getBundlesPublic')value=[bundleDisplay];
    else if(action==='memberSession')value=p.memberToken===token?{member:profile}:{error:'fixture identity'};
    else if(action==='memberEmailPhoneLogin')value=p.email===member.email&&String(p.phone)===String(member.phone)?{member:profile,token}:{error:'fixture identity'};
    else if(action==='getMember')value=p.email===member.email?profile:null;
    else if(action==='checkMemberEmailPhone')value={exists:true,match:p.email===member.email&&String(p.phone)===String(member.phone)};
    return route.fulfill({status,contentType:'application/json;charset=utf-8',body:JSON.stringify(value)});
  }catch(e){transport.push({phase,last,error:e?.name||'Error'});return route.fulfill({status:500,contentType:'application/json',body:'{"ok":false,"code":"fixture"}'});}});
  page=await ctx.newPage();page.on('pageerror',()=>errors.push('page error'));
  const open=async s=>{await page.goto(ORIGIN+'/?page=session&ses='+s.id+'&tenant='+T);await page.locator('#formActivityInfo').getByText(s.name,{exact:true}).waitFor();};
  async function primaryConsent(){const card=page.locator('#contractCard');await card.getByRole('button',{name:/閱讀合約與個資告知/}).click();await page.locator('#agreementContractText').waitFor();await page.getByRole('button',{name:'已閱讀，返回確認'}).click();await page.locator('#registrationAgreementConfirm').check();}
  async function completeForm(s,isBundle){
   await open(s);if(isBundle){await page.locator('.bundleAddonChk').waitFor();await page.locator('.bundleAddonChk').check();await page.locator('#rbBundleAgreementTerms [data-rb-bundle-agreement]').first().waitFor();const items=page.locator('#rbBundleAgreementTerms [data-rb-bundle-agreement]');for(let i=0;i<await items.count();i++)await items.nth(i).check();}
   else if(await page.locator('#dp_0').isVisible())await page.locator('#dp_0').check();
   if(await page.locator('#stallCategory_0').isVisible()){const opts=await page.locator('#stallCategory_0 option').evaluateAll(e=>e.map(x=>x.value));const pick=opts.find(x=>/文創/.test(x));if(pick)await page.locator('#stallCategory_0').selectOption(pick);}
   assert.ok(['核對報名資料（下一步）',isBundle?'送出套組報名':'送出報名'].includes(await page.locator('#submitBtn').innerText()));assert.equal(await page.locator('#registrationSigningNext').isVisible(),false);await primaryConsent();const before=receipts.length,lookup=page.locator('#step1Email'),success=page.locator('#regSuccessModal'),full=page.locator('#f_email'),startedInFull=await full.count()>0;
   await page.locator('#submitBtn').click();
   // Guest preview -> existing verified session may open the full native form
   // without showing the lookup card. Reconfirm exact terms in that new form.
   if(!startedInFull){
    await Promise.any([lookup.waitFor({state:'visible',timeout:15000}),success.waitFor({state:'visible',timeout:15000}),full.waitFor({state:'attached',timeout:15000})]);
    if(await lookup.isVisible()){await lookup.fill(member.email);await page.locator('#step1Phone').fill(String(member.phone));await page.locator('#memberLookupContinueBtn').click();await full.waitFor({state:'attached'});}
    if(!await success.isVisible()&&await full.count()){
     if(isBundle){const addon=page.locator('.bundleAddonChk');if(await addon.isVisible()&&!await addon.isChecked())await addon.check();const items=page.locator('#rbBundleAgreementTerms [data-rb-bundle-agreement]');await items.first().waitFor();for(let i=0;i<await items.count();i++)await items.nth(i).check();}
     else if(await page.locator('#dp_0').isVisible()&&!await page.locator('#dp_0').isChecked())await page.locator('#dp_0').check();
     await primaryConsent();await page.locator('#submitBtn').click();
    }
   }
   await page.locator('#regSuccessModal').waitFor({timeout:20000});assert.equal(receipts.length,before+1);const receipt=receipts.at(-1);if(isBundle){assert.equal(receipt.value.bundleAgreementConsentAccepted,true);assert.notEqual(receipt.value.submissionState,'awaiting-signatures');assert.match(await page.locator('#regSuccessModal').innerText(),/套組報名已送出，等候主辦審核/);assert.doesNotMatch(await page.locator('#regSuccessModal').innerText(),/手寫|待簽|完成簽署/);}else{assert.equal(receipt.value.registrationAgreementConsentAccepted,true);assert.notEqual(receipt.value.submissionState,'awaiting-signatures');assert.match(await page.locator('#regSuccessModal').innerText(),/報名已送出，等候主辦審核/);assert.doesNotMatch(await page.locator('#regSuccessModal').innerText(),/手寫|待簽|完成簽署/);}return receipt;
  }
  async function handSign(id,sid,openByButton){
   const d=page.locator(dlg);if(!await d.isVisible())await openByButton.click();await d.getByRole('checkbox',{name:'本人簽署資格聲明'}).check();const start=d.getByRole('button',{name:'寄送本人簽署驗證碼'});await start.click();await d.getByText(/驗證碼已送至/).waitFor();const code=typeof deliveredCodes.at(-1)==='string'?deliveredCodes.at(-1):deliveredCodes.at(-1)?.code;assert.match(code,/^\d{6}$/);await d.getByRole('textbox',{name:'驗證碼'}).fill(code);await d.getByRole('button',{name:'確認驗證碼'}).click();await d.getByText(/本人驗證完成/).waitFor();await d.getByRole('checkbox').nth(1).check();
   const c=d.locator('canvas');await c.scrollIntoViewIfNeeded();const b=await c.boundingBox(),pts=[[.14,.28],[.25,.62],[.43,.24],[.55,.68],[.75,.4]].map(([x,y])=>({x:b.x+b.width*x,y:b.y+b.height*y}));
   if(width===390){const cd=await ctx.newCDPSession(page);await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pts[0]]});for(const p of pts.slice(1))await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p]});await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cd.detach();}
   else{await page.mouse.move(pts[0].x,pts[0].y);await page.mouse.down();for(const p of pts.slice(1))await page.mouse.move(p.x,p.y,{steps:6});await page.mouse.up();}
   await d.getByRole('button',{name:'儲存本人電子簽名'}).click();await d.getByText(/已保存電子簽名/).waitFor();const finish=d.getByRole('button',{name:'完成正式送出（本人簽署）'});await finish.waitFor();const before=await requestDirect('agreementSigningSubmissionStatus',{registrationId:id,sessionId:sid});assert.equal(before.state,'awaiting-signatures');assert.equal(before.ownState,'ready-to-finalize');
   await finish.click();await d.getByText(/本人已確認|本次報名簽署流程已完成/).waitFor();const after=await requestDirect('agreementSigningSubmissionStatus',{registrationId:id,sessionId:sid});assert.ok(stateNames.includes(after.state));assert.equal(after.confirmedCount,before.confirmedCount+1);await d.getByRole('button',{name:'關閉',exact:true}).click();return after;
  }
  const slots=r=>{const x=r.value.agreementSigning;return (Array.isArray(x)?x:[x]).filter(Boolean);};
  phase='native-single';const initialOTP=deliveredCodes.length,initialProofs=proofs?.length;const one=await completeForm(vendor,false),slot=slots(one);assert.equal(one.action,'register');assert.equal(slot.length,0);assert.equal(one.body.agreementVersion,vendor.agreementVersion);assert.equal(one.body.agreementViewed,true);assert.equal(one.body.agreementAccepted,true);assert.equal(deliveredCodes.length,initialOTP);if(typeof initialProofs==='number')assert.equal(proofs.length,initialProofs);assert.equal(await page.locator('#regSuccessModal [data-2bl-signing-reg]').count(),0);assert.equal(await page.locator(dlg).count(),0);await page.locator('#regSuccessModal button').filter({hasText:'查看我的紀錄'}).click();
  phase='fresh-bundle';const beforeOTP=deliveredCodes.length,beforeProofs=proofs?.length;const many=await completeForm(legs[0],true),ms=slots(many);assert.equal(many.action,'registerBundle');assert.equal(ms.length,0);assert.equal(many.body.bundleId,bundle.id);for(const leg of legs)assert.equal(many.body.agreementVersions[leg.id],leg.agreementRequired?leg.agreementVersion:'');assert.deepEqual(many.body.agreementConsent,Object.fromEntries(legs.filter(x=>x.agreementRequired).map(x=>[x.id,true])));assert.equal(deliveredCodes.length,beforeOTP);if(typeof beforeProofs==='number')assert.equal(proofs.length,beforeProofs);const queue=page.locator('#regSuccessModal');assert.equal(await queue.locator('[data-2bl-signing-reg]').count(),0);assert.equal(await page.locator(dlg).count(),0);await queue.getByRole('button',{name:'查看我的紀錄'}).click();assert.deepEqual(errors,[]);assert.deepEqual(transport,[]);
  return {passed:true,width,ordinaryNativeCheckbox:true,freshBundleCheckbox:true,allLegVersions:true,allLegConsent:true,noBundleOTP:true,noBundleHandwrite:true,noNewNativeOTP:true,noNewNativeHandwrite:true,noNewPaper:true,externalEgress:false};
 }catch(e){const diagnostic=page?await page.evaluate(()=>{const safe=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,60}$/.test(x)?x:'unknown';const vis=e=>e&&e.offsetWidth>0&&e.offsetHeight>0;const texts=['#standardGuestError','#formError','#memberLookupError','#memberLookupStatus'].map(s=>document.querySelector(s)).filter(vis).map(x=>x.textContent||'').join(' ');const category=[[/合約|規範/,'agreement'],[/日期|場次/,'date'],[/登入|會員|帳號|聯絡/,'identity'],[/選擇|必填|資料/,'input'],[/報名過/,'duplicate'],[/簽署|暫時/,'signing']].find(([r])=>r.test(texts))?.[1]||'none';return {invalid:[...document.querySelectorAll(':invalid')].filter(vis).map(x=>safe(x.id||x.name)).slice(0,15),category,lookup:vis(document.querySelector('#step1Email')),fullRegistration:!!document.querySelector('#f_email'),bundleTerms:vis(document.querySelector('#rbBundleAgreementTerms')),bundleAgreementButton:vis(document.querySelector('[data-rb-bundle-agreement]')),bundleRetry:!!Array.from(document.querySelectorAll('#rbBundleAgreementTerms button')).find(x=>x.textContent==='重新讀取加報合約'),submitDisabled:document.querySelector('#submitBtn')?.disabled===true,guest:vis(document.querySelector('#standardGuestError')),form:vis(document.querySelector('#formError'))};}).catch(()=>null):null;const safeBrowserDiagnostics={phase,last,requests:requests.length,receipts:receipts.length,errors:errors.length,transport:transport.length,diagnostic,agreementShapes:agreementShapes.slice(-10),error:e?.name||'Error',line:String(e?.stack||'').split('\n').find(x=>x.includes('exact-paused-native-browser.mjs'))?.match(/:\d+:\d+/)?.[0]};console.error('NATIVE_HELD_BROWSER_FAILED '+JSON.stringify(safeBrowserDiagnostics));const err=Error('NATIVE_HELD_BROWSER_FAILED:'+phase);err.safeBrowserDiagnostics=safeBrowserDiagnostics;throw err;}finally{await browser.close().catch(()=>{});}
}
