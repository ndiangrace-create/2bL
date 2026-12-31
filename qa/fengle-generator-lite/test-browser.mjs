import {prepareGeneratorDescription,PREVIOUS,NEXT} from './description-draft.mjs';
import {chromium} from 'playwright';import assert from 'node:assert/strict';import fs from 'node:fs';import {createHash} from 'node:crypto';
const source=fs.readFileSync(process.argv[2],'utf8');
const site='https://2b-love.com',api='https://2bl-v7.ndiangrace.workers.dev',T='tuibile';
const ids=['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d'];
const labels=['小老闆','情人節','IDOL','幻日祭攤商'];
async function publicGet(action,id){const u=new URL(api);u.searchParams.set('action',action);u.searchParams.set('tenant',T);if(id)u.searchParams.set('id',id);const r=await fetch(u,{method:'GET',headers:{origin:site},cache:'no-store',redirect:'error'});assert.equal(r.status,200);return r.json()}
const cfg=new Map(),agreements=new Map(),safetyWords=/發電機|滅火器|防污|防漏|明火|暗火|瓦斯|炭火|酒精燈|油煙/;
for(const [i,id] of ids.entries()){
 const s=await publicGet('getSession',id),a=await publicGet('getSessionAgreement',id);assert.equal(s.id,id);assert.equal(s.modules.foodSafetyProof,true);
 cfg.set(id,{...s,agreementVersion:'261231-FENGLE-FOOD-2',modules:{...s.modules,generatorRequest:true}});agreements.set(id,{...a,version:'261231-FENGLE-FOOD-2'});
 const original=String(s.desc??s.description??''),draft=prepareGeneratorDescription(s);assert.equal(draft.replace(NEXT,PREVIOUS),original);assert.ok(!draft.includes(PREVIOUS));
 const relevant=String(s.description||s.desc||'').split(/\n/).filter(x=>safetyWords.test(x)).map(x=>x.trim().slice(0,400));
 const agreementRelevant=String(a.content||'').split(/\n/).filter(x=>/發電機|滅火器|防污|防漏/.test(x)).map(x=>x.trim().slice(0,400));
 console.log('PUBLIC DESCRIPTION '+JSON.stringify({event:labels[i],agreementVersion:a.version,descriptionLines:relevant,agreementLines:agreementRelevant}));
}
const coser=await publicGet('getSession','SES_46f5567c897d42a181d6');cfg.set(coser.id,coser);
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox']});
try{
 for(const width of [390,1280])for(const id of ids){
  const context=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block'}),p=await context.newPage(),blocked=[];
  await context.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url());if(q.resourceType()==='document'&&u.hostname==='fixture.invalid')return r.fulfill({status:200,contentType:'text/html',body:source});
   if(u.hostname===new URL(api).hostname){
    let b={};try{b=q.postDataJSON()||{}}catch{}
    const action=u.searchParams.get('action')||b.action;
    if(/register|submit|save|delete|update|send|login|logout|payment.*(report|confirm)/i.test(action||'')){blocked.push(action);return r.abort();}
    // All non-document responses are local fixtures; there are no real backend writes.
    const data={frontBootstrap:{tenant:{name:'合成'},events:[],sessions:[cfg.get(id)],announcements:[]},getSession:cfg.get(id),getSessionAgreement:agreements.get(id),getBundlesPublic:[],getSiteConfig:{},listActivePhotoFrames:{},agreementSigningCapabilities:{ok:true,agreementSigningMineEnabled:false,agreementSigningNativeEnabled:false,agreementSigningNativeBundleEnabled:false}}[action]||[];
    return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data),headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'}});
   }
   return r.abort();
  });
  await p.goto('https://fixture.invalid/?page=session&ses='+id+'&tenant='+T,{waitUntil:'domcontentloaded'});
  const cat=p.locator('#stallCategory_0');await cat.waitFor({state:'visible',timeout:25000});
  const section=p.locator('#silentGeneratorSection'),opt=p.locator('#silentGeneratorOptIn'),photo=p.locator('#silentGeneratorPhoto'),consent=p.locator('#silentGeneratorConsent');
  await cat.selectOption(id===ids[0]?'小老闆':'一般攤位');assert.equal(await section.isVisible(),false);
  await cat.selectOption('餐飲桌攤');assert.equal(await section.isVisible(),true);assert.equal(await opt.isChecked(),false);assert.equal(await photo.isVisible(),false);assert.equal(await p.locator('#foodSafetyFile').isVisible(),true);
  await opt.check();assert.ok(await photo.isVisible());assert.equal(await photo.getAttribute('multiple'),null);assert.ok(await consent.isVisible());assert.equal(await consent.isChecked(),false);
  assert.match(await p.evaluate(()=>generatorRequestError(ST.currentSession)),/一張靜音發電機照片/);
  await photo.setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from([137,80,78,71,13,10,26,10,...Array(12).fill(1)])});
  assert.match(await p.evaluate(()=>generatorRequestError(ST.currentSession)),/勾選同意/);await consent.check();assert.equal(await p.evaluate(()=>generatorRequestError(ST.currentSession)),'');
  const saved=await p.evaluate(()=>{const d=captureGeneratorGuest(ST.currentSession);document.getElementById('silentGeneratorOptIn').checked=false;syncGeneratorRequestField();restoreGeneratorGuest(ST.currentSession,d);return {file:document.getElementById('silentGeneratorPhoto').files[0]?.name,checked:document.getElementById('silentGeneratorConsent').checked};});assert.deepEqual(saved,{file:'fixture.png',checked:true});
  await cat.selectOption('餐車');assert.ok(await p.locator('#stall_rule_truck_length_0').isVisible());assert.ok(await p.locator('#stallPhotoUpload').isVisible());assert.ok(await p.locator('#foodSafetyFile').isVisible());assert.ok(await opt.isChecked());assert.ok(await consent.isChecked());
  await cat.selectOption(id===ids[0]?'小老闆':'一般攤位');assert.equal(await section.isVisible(),false);assert.equal(await opt.isChecked(),false);assert.equal(await consent.isChecked(),false);assert.equal(await photo.evaluate(x=>x.files.length),0);assert.equal(await p.evaluate(()=>generatorRequestError(ST.currentSession)),'');
  await cat.selectOption('餐車');assert.equal(await opt.isChecked(),false);assert.equal(await photo.isVisible(),false);
  assert.equal(await p.evaluate(()=>generatorRequestEnabled({...ST.currentSession,modules:{...ST.currentSession.modules,generatorRequest:false}})),false);
  assert.equal(await p.evaluate(()=>generatorRequestEnabled({...ST.currentSession,id:'SES_OTHER'})),false);assert.equal(await p.evaluate(()=>generatorRequestEnabled({...ST.currentSession,agreementVersion:'261212'})),false);
  assert.deepEqual(blocked,[]);console.log('PASS synthetic public-shaped front '+JSON.stringify({width,event:labels[ids.indexOf(id)],optional:true,photoAndConsent:true,draftRetained:true,truckAndFoodUnchanged:true,noSubmission:true}));
  await context.close();
 }
}finally{await browser.close()}
console.log('PASS all eight isolated viewport+session combinations; real public GET metadata audit only');
