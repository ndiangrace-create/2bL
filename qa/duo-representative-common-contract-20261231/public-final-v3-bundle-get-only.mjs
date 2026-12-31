// Post-release public GET-only verifier. Run only after root confirms actual final Worker and static deployment.
// No credentials, no personal inputs, no checkbox consent/submit, no customer writes.
import {chromium} from 'playwright';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const site='https://2b-love.com',worker='2bl-v7.ndiangrace.workers.dev',S='SES_46f5567c897d42a181d6',canonicalPrivacy='0ff1f58e5ee3cdc63bf4cea80bf0906c02ce01e7f49ac1382a724596f2b83a67';
const pins=JSON.parse(process.env.FINAL_STATIC_PINS||'{}');assert.deepEqual(Object.keys(pins).sort(),['admin.html','attendance-roster.mjs','coser-export.mjs','coser-staff-ui.mjs','index.html','submission-review-ui.mjs']);
const hash=t=>createHash('sha256').update(t).digest('hex'),gitBlob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const declaration='我已閱讀並同意活動規範及個資告知，並已向隊友說明、取得其同意由我代表本組報名及提供姓名、角色、年齡、電話與電子郵件；如有未滿18歲成員，已取得其法定代理人同意。';
const bodyHash='5cd6704e9e1b7257c1b1212372a99b145b9eea0fb3f2edaabfeb845b4a6c1372';
const GET=async url=>{const r=await fetch(url,{method:'GET',cache:'no-store',headers:{Origin:site},redirect:'error'});assert.equal(r.status,200);return r;};
let browser,stage='static pins';
try{
 for(const [file,pin] of Object.entries(pins)){
  assert.match(pin,/^[a-f0-9]{40}$/);let got;for(let i=0;i<12;i++){const response=await GET(site+'/'+file+'?qa='+Date.now());got=gitBlob(Buffer.from(await response.arrayBuffer()));if(got===pin)break;await new Promise(r=>setTimeout(r,3000));}assert.equal(got,pin);console.log('PASS LIVE ASSET',file,got);
 }
 stage='public readiness';const cap=await (await GET('https://'+worker+'/?action=agreementSigningCapabilities&tenant=tuibile')).json();for(const k of ['agreementSigningMineEnabled','agreementSigningNativeEnabled','agreementSigningNativeBundleEnabled','agreementSigningSubmissionHoldCoserEnabled','agreementSigningSubmissionHoldNativeEnabled','agreementSigningBundleCheckboxEnabled'])assert.equal(cap[k],true,k);assert.notEqual(cap.agreementSigningSubmissionHoldBundleEnabled,true,'bundle hold must be off');
 const cfg=await (await GET('https://'+worker+'/?action=coserSettings&tenant=tuibile&sessionId='+S)).json();assert.equal(cfg.readiness.duoRepresentativeRegistrationEnabled,true);for(const k of ['solo','duo','talent','debut','photographer']){assert.equal(cfg[k].open,true);const marker='【幻日祭活動規範合約｜261231-1】\n';assert.equal(cfg[k].rule.split(marker).length,2);assert.equal(hash(cfg[k].rule.split(marker)[1]),bodyHash);}assert.equal(cfg.competitionPricing.solo,200);assert.equal(cfg.competitionPricing.duo,400);
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox']});
 for(const width of [320,390,1280])for(const [event,short] of [['IDOL','i4tcbk'],['Coser','mr5vzb']]){
  stage=width+' '+event;const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block'}),p=await ctx.newPage();let blocked=[],errors=[];p.on('pageerror',()=>errors.push('browser'));
  await ctx.route('**/*',route=>{const q=route.request(),u=new URL(q.url()),m=q.method();let a=u.searchParams.get('action')||'';if(m==='POST'&&!a){try{a=q.postDataJSON()?.action||'';}catch{}}if(!['GET','HEAD','OPTIONS'].includes(m)||/registerCoserEvent|submit|save|delete|update|send|login|logout|payment.*(report|confirm)/i.test(a)){blocked.push({method:m,host:u.hostname===worker?'worker':'other',action:/^[A-Za-z][A-Za-z0-9]{1,80}$/.test(a)?a:'none',telemetry:u.pathname.startsWith('/cdn-cgi/rum')||u.hostname.includes('cloudflareinsights')});return route.abort('blockedbyclient');}return route.continue();});
  const shortResponse=await fetch(site+'/s/'+short,{method:'GET',cache:'no-store',redirect:'follow'});assert.ok(shortResponse.ok);const url=new URL(shortResponse.url);assert.equal(url.origin,site);await p.goto(url.href,{waitUntil:'domcontentloaded',timeout:25000});await p.locator('#formActivityInfo').waitFor();assert.equal(await p.locator('#registrationPrivacyNotice').isVisible(),false);
  if(event==='Coser'){
   const f=p.locator('[data-coser-native] form');await f.waitFor();assert.equal(await f.locator('.choice').count(),5);assert.equal(await f.locator('[data-agreements]').isVisible(),false);await f.locator('[name=contest_choice][value=solo]').check();assert.match(await f.locator('[data-contest-total]').innerText(),/200/);assert.equal(await f.getByRole('button',{name:'核對資料並開始手寫簽名'}).count(),1);await f.locator('[name=contest_choice][value=duo]').check();assert.match(await f.locator('[data-contest-total]').innerText(),/400/);const final=f.locator('[data-agreements]');assert.equal(await f.locator('[name=primary]').count(),0);assert.deepEqual((await f.locator('[name^=team2_]').evaluateAll(x=>x.map(y=>y.name))).sort(),['team2_age','team2_character','team2_email','team2_name','team2_phone']);assert.ok(await f.locator('[name=duo_date_2027-03-13]').isEnabled()&&await f.locator('[name=duo_date_2027-03-14]').isEnabled());const agree=final.locator('[name=agree_duo]');assert.equal(await agree.isChecked(),false);assert.equal(await agree.evaluate(e=>e.parentElement.innerText),declaration);assert.equal(await f.getByRole('button',{name:'送出報名',exact:true}).count(),1);assert.equal(await f.locator('[data-coser-sign-next]').isVisible(),false);
   const share=final.locator('[data-teammate-privacy-share]');assert.equal(await share.evaluate(x=>x.open),false);await share.locator('summary').click();const notice=await share.getByRole('textbox',{name:'隊友個資告知全文'}).inputValue();assert.match(notice,/資料來源：資料由雙人組報名代表提供。/);assert.equal(hash(notice.split('\n').slice(3,-1).join('\n')),canonicalPrivacy);
   await final.locator('[data-final-review]>summary').click();assert.match(await final.locator('[data-coser-privacy-notice]').innerText(),/261231-1/);assert.equal(await agree.isChecked(),false);await f.locator('[name=pick_debut]').check();assert.equal(await f.getByRole('button',{name:'核對資料並開始手寫簽名'}).count(),1);assert.equal(await f.locator('[data-coser-sign-next]').isVisible(),true);
  }else{
   const card=p.locator('#contractCard');await card.waitFor({state:'visible'});assert.equal(await card.locator('#registrationAgreementConfirm').isChecked(),false);await card.getByRole('button',{name:/閱讀合約與個資告知/}).click();const modal=p.locator('#agreementModal');await modal.getByText('兔彼樂共創活動｜市集攤商參與合約暨管理規範',{exact:true}).waitFor();assert.match(await modal.locator('#agreementModalVersion').innerText(),/261212/);assert.doesNotMatch(await modal.locator('#agreementContractText').textContent(),/幻日祭|Coser亮相秀/);const notice=modal.locator('.rb-privacy-notice');await notice.locator('summary').click();assert.equal(hash(await notice.locator('.rb-privacy-text').textContent()),canonicalPrivacy);await modal.getByRole('button',{name:'已閱讀，返回確認'}).click();assert.equal(await card.locator('#registrationAgreementConfirm').isChecked(),false);
  }
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);assert.ok(blocked.every(x=>x.telemetry||x.host==='other'&&!/register|submit|save|delete|update|send|login|payment/i.test(x.action)||x.host==='worker'&&/^(?:get|read|list|front|coserSettings|trackVisit|logVisit|pageView)/i.test(x.action)));console.log('PASS PUBLIC FINAL '+JSON.stringify({width,event,allIntakeOpen:true,exactConsent:true,noWrite:true,noLogin:true,noSubmit:true,noPersonalInput:true}));await ctx.close();
 }

 stage='public bundle options';
 const publicBundles=await (await GET('https://'+worker+'/?action=getBundlesPublic&tenant=tuibile')).json();const availableBundles=Array.isArray(publicBundles)?publicBundles.filter(b=>Array.isArray(b.sessions)&&b.sessions.length>=2):[];
 let tested=0;
 for(const width of [390,1280]){
   let observed=false;
   for(const b of availableBundles.slice(0,8)){
    for(const leg of b.sessions.slice(0,6)){
      const id=String(leg?.id||'');if(!/^[A-Za-z0-9_-]{1,160}$/.test(id))continue;
      const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block'}),p=await ctx.newPage();let blockedDanger=false;
      await ctx.route('**/*',route=>{const q=route.request(),u=new URL(q.url()),a=u.searchParams.get('action')||'';if(!['GET','HEAD','OPTIONS'].includes(q.method())||/registerCoserEvent|submit|save|delete|update|send|login|logout|payment.*(report|confirm)/i.test(a)){if(/register|submit|save|delete|update|send|login|payment/i.test(a))blockedDanger=true;return route.abort('blockedbyclient');}return route.continue();});
      try{
        await p.goto(site+'/?page=session&ses='+encodeURIComponent(id)+'&tenant=tuibile',{waitUntil:'domcontentloaded',timeout:25000});
        const addon=p.locator('.bundleAddonChk').filter({hasNot:p.locator('[disabled]')});await p.locator('#formActivityInfo').waitFor({timeout:12000});const candidate=addon.filter({hasNot:p.locator('[disabled]')}).first();
        if(!await candidate.isVisible()||!await candidate.isEnabled())continue;
        await candidate.check();const terms=p.locator('#rbBundleAgreementTerms');await terms.waitFor();await terms.getByText('每一場各自閱讀並確認，不以本場同意代替其他場次。',{exact:true}).waitFor({timeout:12000});
        assert.equal(await p.locator('#submitBtn').innerText(),'送出套組報名');assert.equal(await p.locator('#registrationSigningNext').isVisible(),false);assert.equal(await terms.locator('[data-rb-bundle-agreement]:checked').count(),0);assert.equal(blockedDanger,false);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));console.log('PASS LIVE NATIVE BUNDLE '+JSON.stringify({width,checkboxOnly:true,allLegTerms:true,noHandwriting:true,noPII:true,noSubmit:true}));observed=true;tested++;break;
      }finally{await ctx.close();}
    }
    if(observed)break;
   }
   if(!observed)console.log('NO PUBLIC OPEN NATIVE BUNDLE UI FOUND AT WIDTH '+width+'; capability true; direct live write not attempted');
 }
 console.log('LIVE BUNDLE VIEW COUNT '+tested);
}catch(e){console.error('FAIL PUBLIC FINAL '+stage);process.exitCode=1;}finally{if(browser)await browser.close();}
