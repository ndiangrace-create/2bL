const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const binary=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
const html=fs.readFileSync(process.env.FRONTEND_INDEX||__dirname+'/index.html','utf8');
const u=i=>'https://douhmxipedgpfbvfynbq.supabase.co/storage/v1/object/public/covers/tuibile/198765432100'+i+'_qa'+i+'.jpg';
const all=Array.from({length:9},(_,i)=>u(i));
const make=(id,type,images)=>({id,type,name:'測試'+id,venue:'合成場地',description:'獨立活動資訊與前台報名流程',status:'報名中',registrationOpen:true,cover:images[0]||'',modules:{...(type==='活動報名'?{coserTeamOnce:true}:{}),registrationGallery:images.slice(1)},dates:[{date:'2099-03-13',label:'六',start:'14:00',end:'20:00',fee:100}],fee:100,deposit:0});
const coser=make('SES_46f5567c897d42a181d6','活動報名',all),vendor=make('QA-MKT','市集場次',all.slice(0,4)),single=make('QA-SINGLE','市集場次',all.slice(0,1)),empty=make('QA-EMPTY','市集場次',[]);
const fixtures=[coser,vendor,single,empty];
const cfg={readiness:{enabled:true,teamOnce:true,identity:true,receive:true,photoLinks:true,protectedProofs:true,nativeRegistration:true,dateAvailability:true},competitionPricing:{active:true,revision:'price-test',duo:300,solo:150}};
for(const k of ['duo','solo','talent','debut','photographer'])cfg[k]={open:true,rule:'說明\n\n【幻日祭活動規範合約｜261230-2】\n合成合約',version:k+'-backend-v2',availableDates:['2099-03-13']};
cfg.photographer.availableDates=['2099-03-13'];
(async()=>{
 for(const [width,height] of [[320,760],[390,844],[1280,900],[1000,650]]){
  const b=await chromium.launch({executablePath:await binary.executablePath(),headless:true,args:binary.args});
  const ctx=await b.newContext({viewport:{width,height},isMobile:width<400,hasTouch:width<400});
  const page=await ctx.newPage(),writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url());
    if(req.resourceType()==='document'&&url.host==='fixture.invalid')return r.fulfill({body:html,contentType:'text/html'});
    if(req.resourceType()==='image'){
      if(url.href===u(3))return r.fulfill({status:404,body:''});
      const index=all.indexOf(url.href);const dark=['#afbbd8','#dab3ba','#8bcbad','#efb381','#d1bbe5','#e0d099'][Math.max(index,0)%6];
      return r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${dark}"/><text x="200" y="210" text-anchor="middle" font-family="sans-serif" font-size="80">${index+1}</text></svg>`});
    }
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
    if(req.method()==='OPTIONS')return r.fulfill({headers});
    const q=Object.fromEntries(url.searchParams);let p={};try{p=req.postDataJSON()||{};}catch{}
    const action=p.action||q.action;
    if(action&&/(submit|save|delete|update|register)/i.test(action))writes.push(action);
    const out={frontBootstrap:{tenant:{name:'兔彼樂'},events:[],sessions:fixtures,announcements:[]},getSession:fixtures.find(x=>x.id===(q.id||p.id))||null,getSessionAgreement:{agreementRequired:false},getBundlesPublic:[],coserSettings:cfg,coserMine:{entries:[]}}[action]||[];
    return r.fulfill({body:JSON.stringify(out),contentType:'application/json',headers});
  });
  async function open(f){await page.goto('https://fixture.invalid/?page=session&ses='+f.id+'&tenant=tuibile');await page.locator('#formActivityInfo').getByText(f.name,{exact:true}).waitFor();}
  const count=()=>page.locator('.form-gallery-count').innerText();
  const thumb=i=>page.getByRole('button',{name:'顯示第 '+i+' 張圖片',exact:true});
  const selected=()=>page.locator('.form-gallery-thumb[aria-current="true"]');
  async function expectCurrent(i,n){
    await page.waitForFunction(([i,n])=>document.querySelector('.form-gallery-count')?.textContent===i+' / '+n && document.querySelectorAll('.form-gallery-thumb[aria-current="true"]').length===1 && document.querySelector('.form-gallery-thumb[aria-current="true"]')?.dataset.galleryIndex===String(i-1),[i,n]);
  }
  for(const f of [coser,vendor]){
    await open(f);const n=f.modules.registrationGallery.length+1;
    assert.equal(await page.locator('.form-gallery-thumb').count(),n);
    await expectCurrent(1,n);
    const rects=await page.evaluate(()=>{const m=document.querySelector('.form-gallery-main').getBoundingClientRect(),s=document.querySelector('.form-gallery-thumbs').getBoundingClientRect(),t=document.querySelector('.form-gallery-track').getBoundingClientRect(),o=document.querySelector('.form-gallery-main .form-hero-overlay').getBoundingClientRect();return {main:[m.width,m.height,m.bottom],strip:[s.top,s.height,s.width],track:[t.width,t.height],overlayBottom:o.bottom,span:document.documentElement.scrollWidth,view:innerWidth}});
    assert.ok(Math.abs(rects.main[0]-rects.main[1])<2,JSON.stringify(rects)); assert.ok(Math.abs(rects.track[0]-rects.track[1])<2,JSON.stringify(rects));assert.ok(rects.strip[0]>=rects.main[2]-1); assert.ok(rects.overlayBottom<=rects.strip[0]+1);assert.ok(rects.strip[1]<92);assert.ok(rects.span<=rects.view+1);
    await thumb(2).click();await expectCurrent(2,n);
    await page.getByRole('button',{name:'下一張',exact:true}).click();await expectCurrent(3,n);
    await page.locator('.form-gallery-track').focus();await page.keyboard.press('ArrowLeft');await expectCurrent(2,n);
    await page.locator('.form-gallery-track').evaluate((e,n)=>e.scrollLeft=e.clientWidth*(n-1),n);await expectCurrent(n,n);
    assert.ok(await page.getByRole('button',{name:'下一張',exact:true}).isDisabled());
    const visible=await thumb(n).evaluate(e=>{const a=e.getBoundingClientRect(),b=e.parentElement.getBoundingClientRect();return a.left>=b.left-1&&a.right<=b.right+1});assert.ok(visible);
    await thumb(n).focus();await page.keyboard.press('ArrowLeft');await expectCurrent(n-1,n);
    await thumb(4).click();await expectCurrent(4,n);await page.locator('.form-gallery-slide:nth-child(4) .form-gallery-error').waitFor({state:'visible'});await thumb(4).locator('.form-gallery-thumb-error').waitFor({state:'visible'});
    await thumb(1).click();await expectCurrent(1,n);
    assert.ok(await page.getByRole('button',{name:'上一張',exact:true}).isDisabled());
    if(f===coser){assert.ok(await page.getByText('選擇報名項目',{exact:true}).isVisible());}
  }
  for(const f of [single,empty]){await open(f);assert.equal(await page.locator('.form-gallery-thumbs').count(),0);assert.equal(await page.locator('.form-hero-has-gallery').count(),0);}
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);console.log('PASS',width,height,'Coser + market, 9/4 slides, click/arrow/swipe/keyboard sync, last thumbnail scroll, image-error fallback, square unchanged, zero/single unchanged; no mutation');
  await b.close();
 }
})().catch(e=>{console.error(e);process.exit(1)});
