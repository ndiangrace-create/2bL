// Browser acceptance over the real combined Worker and loopback PostgREST.
// NO actual 2BL, external organizer or Facebook requests can leave the browser.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {chromium} from 'playwright';
import {fixture as xlsxFixture} from './test-fixtures/roster-xlsx.mjs';
import {buildSharedStaticRelease} from './build-shared-static-release.mjs';
import {reviewedIntegratedMain} from './market-intel/patch-admin.mjs';

import {offerHeaderTemplate} from './admin/store-import-preview.mjs';

// Full-width Excel fixture, using the actual downloadable offer header. All
// values are explicitly text except the intentionally invalid numeric phone.
// A tiny stored-ZIP writer avoids adding another spreadsheet dependency to CI.
function fullOfferXlsx({manual=false}={}){
 const headers=offerHeaderTemplate.trimEnd().split(',');
 const values={'店名':'Browser Excel Offer Shop','縣市':'台中市','地址':'Excel Offer Fixture Address','電話':'0912345679','合作方式':'寄賣、格位出租','寄賣報名連結':'https://example.invalid/excel-import-consignment','寄賣私人條件':'PRIVATE IMPORT OFFER','寄賣公開說明':'Public import terms','寄賣團友優惠':'Imported discount','寄賣優惠開始日':'2020-01-01','寄賣優惠結束日':'2099-01-01','寄賣每品牌限一次':'是','格位出租公開說明':'Public rental import'};
 if(manual)Object.assign(values,{'店名':'隔離驗收完整優惠店','地址':'隔離驗收完整優惠地址','電話':'0912345680','寄賣報名連結':'https://example.invalid/review-offer-original','寄賣私人條件':'PRIVATE REVIEW OFFER','寄賣公開說明':'合成寄賣公開說明','寄賣團友優惠':'兩個月租金折抵100元','格位出租公開說明':'合成格位公開說明'});
 const col=n=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const rows=[headers,headers.map(h=>values[h]??''),headers.map(h=>h==='店名'?(manual?'隔離驗收優惠錯誤店':'Invalid Excel Offer Shop'):h==='縣市'?'澎湖縣':h==='地址'?'Invalid Excel Address':h==='電話'?912345678:'')];
 const data=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{const ref=col(j)+(i+1);return typeof v==='number'?'<c r="'+ref+'"><v>'+v+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t>'+esc(v)+'</t></is></c>';}).join('')+'</row>').join('');
 const s='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships';
 const files={
  '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  '_rels/.rels':'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':'<workbook xmlns="'+s+'" xmlns:r="'+rel+'"><sheets><sheet name="Roster" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+s+'"><dimension ref="A1:'+col(headers.length-1)+'3"/><sheetData>'+data+'</sheetData></worksheet>'
 };
 const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const local=[],central=[];let offset=0;
 for(const [name,xml] of Object.entries(files)){
  const n=Buffer.from(name),b=Buffer.from(xml),check=crc(b);
  const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt32LE(check,14);l.writeUInt32LE(b.length,18);l.writeUInt32LE(b.length,22);l.writeUInt16LE(n.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(check,16);c.writeUInt32LE(b.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,b);central.push(c,n);offset+=l.length+n.length+b.length;
 }
 const cd=Buffer.concat(central),end=Buffer.alloc(22),count=Object.keys(files).length;end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,cd,end]);
}

export async function openPostgrestMapBrowser({mainRoot,worker,env,coverIds=[]}){
 const dir=await mkdtemp(join(tmpdir(),'2bl-real-map-browser-'));
 let browser;
 try{
  const out=join(dir,'static');
  await buildSharedStaticRelease({mainRoot,destination:out,reviewedCommit:reviewedIntegratedMain});
  browser=await chromium.launch({headless:process.env.POSTGREST_REVIEW_MODE!=='1'});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[];
  let manualResponseLoss=null,applicationCapture=null,manualOwnSession=null,marketStageCapture=null,marketReviewFault=null;
  page.on('pageerror',error=>errors.push(String(error)));
  const origin='https://2b-love.com',api='https://2bl-v7.ndiangrace.workers.dev';
  await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
  const type={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png'};
  // Context-level interception also covers the first request of new tabs/popups.
  await page.context().route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===origin){
    // Manual review can follow ONLY its disposable own-session detail link.
    // Never fall through to a deployed page, even for an unknown session.
    if(manualOwnSession&&req.method()==='GET'&&url.pathname==='/'&&url.search==='?tenant=tuibile&page=session&ses='+encodeURIComponent(manualOwnSession.id)){
     return route.fulfill({contentType:'text/html; charset=utf-8',body:await readFile(join(out,'public','index.html'))});
    }
    if(url.pathname==='/alliance/ci-admin.html')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body></body>'});
    const path=url.pathname==='/alliance/'?'alliance/index.html':url.pathname.slice(1);
    if(!/^alliance\/[a-zA-Z0-9_./-]+$/.test(path)||path.split('/').includes('..'))return route.abort();
    const bytes=await readFile(join(out,'public',path)).catch(()=>null);
    return bytes?route.fulfill({body:bytes,contentType:type[extname(path)]||'application/octet-stream'}):route.abort();
   }
   if(url.origin==='https://challenges.cloudflare.com'&&url.pathname==='/turnstile/v0/api.js'&&url.searchParams.get('onload')==='twoBlFriendlyProofReady'){
    return route.fulfill({contentType:'text/javascript',body:`globalThis.turnstile={render(el,o){const b=document.createElement('button');b.type='button';b.textContent='完成測試驗證';b.onclick=()=>{b.disabled=true;o.callback('fixture-challenge')};el.append(b);this.reset=()=>{b.disabled=false};this.remove=()=>b.remove();return 'fixture-widget'}};window.twoBlFriendlyProofReady();`});
   }
   if(url.hostname==='tile.openstreetmap.org')return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/RsAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
   if(url.origin!==api)return route.abort();
   if(manualOwnSession&&url.pathname==='/'&&req.method()==='GET'){
    const action=url.searchParams.get('action');
    if(action==='getSession'){
     if(url.searchParams.get('tenant')!=='tuibile'||url.searchParams.get('id')!==manualOwnSession.id)return route.abort();
     const response=await worker.fetch(new Request(url,{headers:req.headers()}),env,{waitUntil:()=>{}});
     return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
    }
    // The same public bootstrap substitutes as the automated original-detail
    // check; no registration, login or payment API is exposed here.
    if(['frontBootstrap','getBundlesPublic','getSiteConfig'].includes(action)){
     const json=action==='frontBootstrap'?{events:[],sessions:[],tenant:{name:'隔離驗收兔彼樂'}}:action==='getSiteConfig'?{}:[];
     return route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
    }
   }
   // No browser-side cover bypass: exercise the actual Worker, authorization
   // RPC and private-storage adapter, preserving the binary response.
   // New uploads receive fresh UUIDs; the real Worker decides public eligibility.
    // A fresh social review includes a 32-hex cache-busting nonce. Forward it
    // unchanged to the real Worker; all other query strings remain blocked.
   if(/^\/friendly-alliance\/photo\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(url.pathname)&&(url.search===''||/^\?review=[a-f0-9]{32}$/.test(url.search))&&req.method()==='GET'){
    const response=await worker.fetch(new Request(url,{headers:req.headers()}),env,{waitUntil:()=>{}});
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
   }
   if(['/friendly-alliance/admin','/friendly-shops/apply'].includes(url.pathname)&&['POST','OPTIONS'].includes(req.method())){
    assert.equal(url.searchParams.get('tenant'),'tuibile');
    const headers=new Headers(req.headers());
    headers.set('CF-Connecting-IP','192.0.2.1');
    const response=await worker.fetch(new Request(url,{method:req.method(),headers,...(req.method()==='POST'?{body:req.postData()}: {})}),env,{waitUntil:()=>{}});
    const payload=req.method()==='POST'?req.postDataJSON():null;
    if(applicationCapture&&url.pathname==='/friendly-shops/apply'&&req.method()==='POST'){
     const capture=applicationCapture;
     capture.push({payload,status:response.status,body:await response.clone().json()});
     // Drop the first successful response only after the real DB committed.
     // The applicant must retain fields, reverify and reuse the request ID.
     if(capture.length===1&&response.status===202)return route.abort('failed');
    }
    if(manualResponseLoss&&url.pathname==='/friendly-alliance/admin'&&payload?.action==='addFriendlyStoreRows'&&payload.payload?.source==='manual'){
     const loss=manualResponseLoss;manualResponseLoss=null;
     const body=await response.json();
     // The actual Worker and DB have committed; only the browser response is lost.
     loss.first={status:response.status,body,requestId:payload.payload.rows[0].request_id};
     await loss.gate;
     return route.abort('failed');
    }
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
   }
   if(['/market-intel/preview','/market-intel/stage','/market-intel/inbox','/market-intel/review','/market-intel/own-location-read','/market-intel/own-location-review'].includes(url.pathname)&&['POST','OPTIONS'].includes(req.method())){
    assert.equal(url.search,'');
    const response=await worker.fetch(new Request(url,{method:req.method(),headers:req.headers(),...(req.method()==='POST'?{body:req.postData()}: {})}),env,{waitUntil:()=>{}});
    // Faults occur only after the real Worker has responded, never instead
    // of a real DB transaction. Capture counts without retaining credentials.
    if(marketReviewFault&&req.method()==='POST'){
     const fault=marketReviewFault,payload=req.postDataJSON();
     if(url.pathname==='/market-intel/review'&&payload.action===fault.action){
      const body=await response.clone().json();
      fault.writes.push({status:response.status,body});
      if(fault.writes.length===1&&response.status===200&&body.ok===true&&fault.drop==='receipt'){
       fault.dropped++;return route.abort('failed');
      }
     }
     if(url.pathname==='/market-intel/inbox'&&fault.drop==='readback'&&fault.writes[0]?.body.ok===true&&payload.reviewStatus==='pending'&&fault.dropped===0){
      fault.dropped++;return route.abort('failed');
     }
    }
    if(marketStageCapture&&url.pathname==='/market-intel/stage'&&req.method()==='POST'){
     const capture=marketStageCapture;capture.push({payload:req.postDataJSON(),status:response.status,body:await response.clone().json()});
     if(capture.length===1&&response.status===200&&capture[0].body.ok)return route.abort('failed');
    }
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
   }
   if(!['/','/market-intel/public','/market-intel/own-public','/friendly-shops/apply-config'].includes(url.pathname)||!['GET','OPTIONS'].includes(req.method()))return route.abort();
   if(url.pathname==='/'&&url.searchParams.get('action')!=='getFriendlyMap')return route.abort();
   // In-process Worker: its fetch is pinned by the enclosing test to loopback
   // PostgREST. CORS/status/body are from the actual candidate, not fixtures.
   const response=await worker.fetch(new Request(url,{method:req.method(),headers:req.headers()}),env,{waitUntil:()=>{}});
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  await page.context().routeWebSocket('**/*',ws=>ws.close());
  const evidenceDir=process.env.POSTGREST_MOBILE_EVIDENCE_DIR;
  const evidence=async(name,anchor,card)=>{
   if(!evidenceDir)return;
   assert.match(name,/^[0-9]{2}-[a-z0-9-]+$/);
   if(card){
    // A visible link may still be clipped inside the horizontal snap rail.
    // Capture the intended whole card, not the preceding card in the carousel.
    await card.evaluate(el=>el.scrollIntoView({block:'center',inline:'start',behavior:'instant'}));
    await card.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(await card.evaluate(el=>{const r=el.getBoundingClientRect(),rail=el.parentElement.getBoundingClientRect();return r.left>=Math.max(0,rail.left)-1&&r.right<=Math.min(innerWidth,rail.right)+1&&r.top>=-1&&r.bottom<=innerHeight+1;}),name+' card must be fully in the viewport and horizontal rail');
   }else await anchor.scrollIntoViewIfNeeded();
   return page.screenshot({path:join(evidenceDir,name+'.png'),scale:'css',fullPage:false});
  };
  const noPrivate=async()=>assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE STORE NOTE|PRIVATE OWNER|PRIVATE TERMS|PRIVATE SOURCE EVIDENCE|PRIVATE OWN NOTE|private-store@example/);
  return {
   // Assembled current-main frontend in a separate mobile tab. Its public
   // bootstrap is synthetic; the copied URL is passed to real Worker/DB.
   async copySessionShareUrl(sessionId){
    const share=await context.newPage();
    try{
     await share.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()==='GET'&&url.origin===origin&&url.pathname==='/'&&url.search==='?tenant=tuibile'){
       return route.fulfill({contentType:'text/html; charset=utf-8',body:await readFile(join(out,'public','index.html'))});
      }
      if(req.method()==='GET'&&url.origin===api&&url.pathname==='/'){
       const action=url.searchParams.get('action');
       if(action==='frontBootstrap'||action==='getBundlesPublic'){
        const json=action==='frontBootstrap'?{events:[],sessions:[],tenant:{name:'隔離分享測試兔彼樂'}}:[];
        return route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
       }
      }
      return route.abort();
     });
     await share.goto(origin+'/?tenant=tuibile');
     await share.bringToFront();
     await share.waitForFunction(()=>typeof openSharePanel==='function'&&typeof buildFrontShareUrl==='function');
     assert.equal(await share.evaluate(()=>TENANT_ID),'tuibile');
     // Invoke the existing share handler; read actual browser clipboard.
     await share.evaluate(async id=>{await openSharePanel('session',id,'隔離分享測試');},sessionId);
     const copied=await share.evaluate(()=>navigator.clipboard.readText());
     assert.equal(copied,origin+'/s/session/'+sessionId);
     const lineHref=await share.evaluate(id=>{
      const wrapper=document.createElement('div');
      wrapper.innerHTML=frontLineButton('session',id,'隔離分享測試');
      return wrapper.querySelector('a').href;
     },sessionId);
     assert.equal(lineHref,'https://line.me/R/msg/text/?'+encodeURIComponent('隔離分享測試\n'+copied));
     return copied;
    }finally{await share.close();await page.bringToFront();}
   },
   // Follow the real Worker redirect or a verified own-map detail link in a
   // mobile tab with a stale tenant. Bootstrap is synthetic; getSession is
   // the actual pinned Worker and disposable PostgREST, not a response fixture.
   async verifySharedSessionTenant(shareUrl,sessionId,{direct=false,expectedName,checkSettings=false}={}){
    const tab=await context.newPage(),reads=[];
    try{
     await tab.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET')return route.abort();
      if(url.origin===origin&&url.pathname==='/s/session/'+sessionId){
       const response=await worker.fetch(new Request(url,{headers:req.headers()}),env,{waitUntil:()=>{}});
       assert.equal(response.status,302);
       return route.fulfill({status:302,headers:Object.fromEntries(response.headers),body:''});
      }
      if(url.origin===origin&&url.pathname==='/'){
       return route.fulfill({contentType:'text/html; charset=utf-8',body:await readFile(join(out,'public','index.html'))});
      }
      if(url.origin===api&&url.pathname==='/'){
       const action=url.searchParams.get('action');
       if(action==='getSession'){
        reads.push({tenant:url.searchParams.get('tenant'),id:url.searchParams.get('id')});
        assert.equal(url.searchParams.get('tenant'),'tuibile');
        assert.equal(url.searchParams.get('id'),sessionId);
        const response=await worker.fetch(new Request(url,{headers:req.headers()}),env,{waitUntil:()=>{}});
        const json=await response.clone().json();
        assert.equal(response.status,200);
        assert.equal(json.id,sessionId);
        assert.equal(json.name,expectedName);
        assert.equal(json.registrationOpen,true);
        assert.doesNotMatch(JSON.stringify(json),/PRIVATE OWN NOTE|PRIVATE OG NOTE/);
        if(checkSettings){
         assert.equal(json.fee,1500);
         assert.equal(json.deposit,500);
         assert.deepEqual(json.dates.map(d=>d.fee),[650,850]);
         assert.equal(json.basicEquip,'隔離主辦提供桌椅');
         assert.equal(json.equip.燈.price,80);
        }
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
       }
       if(['frontBootstrap','getBundlesPublic','getSiteConfig'].includes(action)){
        const json=action==='frontBootstrap'?{events:[],sessions:[],tenant:{name:'隔離分享測試兔彼樂'}}:action==='getSiteConfig'?{}:[];
        return route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
       }
      }
      return route.abort();
     });
     await tab.goto(origin+'/?tenant=other');
     assert.equal(await tab.evaluate(()=>sessionStorage.getItem('2bl_tenant')),'other');
     await tab.goto(direct?shareUrl:shareUrl+'?tenant=other&token=fixture-private');
     await tab.waitForFunction(()=>typeof readFrontDeepLink==='function'&&typeof TENANT_ID==='string');
     assert.equal(await tab.evaluate(()=>TENANT_ID),'tuibile');
     assert.equal(await tab.evaluate(()=>sessionStorage.getItem('2bl_tenant')),'tuibile');
     assert.equal(await tab.evaluate(()=>readFrontDeepLink().sessionId),sessionId);
     assert.equal(new URL(tab.url()).searchParams.has('token'),false);
     await tab.waitForFunction(name=>document.getElementById('formBackTitle')?.textContent===name,expectedName);
     await tab.locator('#startSessionRegistrationBtn').waitFor();
     if(checkSettings){
      const fees=await tab.locator('#publicActivityDatesAndFees').innerText();
      for(const value of ['NT$650','NT$850','NT$500'])assert.ok(fees.includes(value),fees);
      assert.match(await tab.locator('#publicSessionIncluded').innerText(),/隔離主辦提供桌椅/);
      assert.match(await tab.locator('#publicSessionEquipment').innerText(),/燈.*NT\$80/);
      assert.doesNotMatch(await tab.locator('#publicSessionEquipment').innerText(),/隔離關閉設備/);
     }
     assert.doesNotMatch(await tab.locator('body').innerText(),/PRIVATE OWN NOTE|PRIVATE OG NOTE/);
     assert.ok(reads.length>0);
     assert.ok(reads.every(r=>r.tenant==='tuibile'&&r.id===sessionId));
    }finally{await tab.close();await page.bringToFront();}
   },
   async applyStore(application,photoBytes){
    await page.goto(origin+'/alliance/');
    await page.getByRole('link',{name:'我是店家｜申請加入聯盟'}).click();
    const proof=page.getByRole('button',{name:'完成測試驗證'});
    const submit=page.getByRole('button',{name:'送出加入申請'});
    await proof.waitFor();
    assert.equal(await submit.isEnabled(),false);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    for(const field of ['name','address','owner_name','email','venue_photo_url','private_terms']){
     await page.locator('[name='+field+']').fill(application[field]);
    }
    await page.locator('[name=city]').selectOption(application.city);
    for(const kind of application.kinds)await page.locator('[name=kinds][value='+kind+']').check();
    await page.locator('[name=consignment_url]').fill(application.consignment_url);
    await page.locator('[name=public_consent][value='+(application.public_consent?'yes':'no')+']').check();
    if(photoBytes)await page.locator('[name=application_photo]').setInputFiles({name:'fixture.webp',mimeType:'image/webp',buffer:photoBytes});
    const capture=[];
    applicationCapture=capture;
    try{
     await proof.click();
     await submit.click();
     await page.getByText('尚未收到送出確認，資料仍保留在這頁。請驗證後再試。',{exact:true}).waitFor().catch(error=>{throw new Error('Recruitment receipt-loss scenario failed; captured HTTP statuses: '+capture.map(x=>x.status).join(','),{cause:error});});
     assert.equal(capture.length,1);
     assert.equal(capture[0].status,202);
     assert.deepEqual(capture[0].body,{accepted:true});
     assert.equal(await page.locator('[name=name]').inputValue(),application.name);
     assert.equal(await page.locator('[name=private_terms]').inputValue(),application.private_terms);
     assert.equal(await page.locator('[name=venue_photo_url]').inputValue(),application.venue_photo_url);
     assert.equal(await page.locator('#uncertainNotice').isVisible(),true);
     for(const field of ['name','private_terms','venue_photo_url','consignment_url','email','public_consent'])
      assert.equal(await page.locator('[name='+field+']').first().isEnabled(),false,'ambiguous receipt must lock '+field);
     assert.equal(await submit.isEnabled(),false);
     await proof.click();
     await submit.click();
     await page.getByRole('heading',{name:'已收到店家加入申請'}).waitFor();
     assert.equal(capture.length,2);
     assert.equal(capture[1].status,202);
     assert.deepEqual(capture[1].body,{accepted:true});
     assert.match(capture[0].payload.request_id,/^[a-f0-9-]{36}$/i);
     assert.deepEqual(capture[0].payload,capture[1].payload,'retry must preserve exact submission');
     if(photoBytes)assert.equal(Buffer.from(capture[0].payload.photo_base64,'base64').subarray(8,12).toString(),'WEBP');
     for(const [key,value] of Object.entries(application))assert.deepEqual(capture[0].payload.application[key],value,key);
     assert.equal(await page.locator('#applyForm').isVisible(),false);
     await evidence('01-recruitment-receipt',page.getByRole('heading',{name:'已收到店家加入申請'}));
     console.log('2BL isolated mobile recruitment: committed response loss, verified retry, same receipt');
     return capture[0].payload.request_id;
    }finally{applicationCapture=null;}
   },
   async store({slug,name,applicationUrl}){
    const started=performance.now();
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    await page.locator('.leaflet-marker-icon').first().waitFor();
    const timing=await page.evaluate(()=>({domContentLoadedMs:Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd||0),resources:performance.getEntriesByType('resource').length}));
    console.log('2BL isolated mobile map sample '+JSON.stringify({...timing,cardAndMarkerMs:Math.round(performance.now()-started)}));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await noPrivate();
   },
   // Large synthetic fixture: exercise the real mobile UI and public snapshots,
   // not just the API cursor. A concurrent pause must evict an already loaded
   // card and marker on the next load-more, without destroying unchanged nodes.
   async scaledStores({marker,names,pause}){
    await page.goto(origin+'/alliance/');
    await page.locator('#city').selectOption('臺中市');
    await page.locator('#mode').selectOption('popup');
    await page.locator('#goods').fill('紙品');
    await page.locator('#query').fill(marker);
    const started=performance.now();
    await page.locator('#filterGo').click();
    const snapshot=async(count,hasMore)=>{
     const status='顯示 '+count+' 間店家'+(hasMore?'（還有更多）':'');
     await page.waitForFunction(({count,status,marker})=>{
      const cards=[...document.querySelectorAll('#cards article')];
      return document.querySelector('#message').textContent===status&&cards.length===count&&
       cards.every(c=>c.querySelector('h3')?.textContent.startsWith(marker+' '))&&
       !document.querySelector('#more').disabled;
     },{count,status,marker});
     const rows=await page.locator('#cards article').evaluateAll(cards=>cards.map(c=>({
      id:c.id.slice(5),name:c.querySelector('h3').textContent
     })));
     assert.equal(new Set(rows.map(x=>x.id)).size,count);
     assert.equal(new Set(rows.map(x=>x.name)).size,count);
     for(const row of rows)assert.ok(names.has(row.name),'unexpected public store '+row.name);
     assert.equal(await page.locator('.leaflet-marker-icon.map-target:not(.market-event-pin)').count(),count);
     assert.equal(await page.locator('#more').isVisible(),hasMore);
     assert.doesNotMatch(await page.locator('body').innerText(),/LOAD_PRIVATE_CONTACT|LOAD_PRIVATE_TERMS|object_path/);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     return rows;
    };
    const first=await snapshot(30,true);
    const removed=first[0],retained=first[1];
    await page.locator('#shop-'+retained.id).evaluate(el=>{el.dataset.acceptanceRetained='yes'});
    await pause(removed);
    names.delete(removed.name);
    await page.locator('#more').click();
    const second=await snapshot(60,true);
    assert.ok(second.some(x=>x.id===retained.id));
    assert.equal(await page.locator('#shop-'+retained.id).getAttribute('data-acceptance-retained'),'yes');
    assert.equal(await page.locator('#shop-'+removed.id).count(),0);
    assert.equal(await page.locator('.leaflet-marker-icon').evaluateAll((pins,name)=>pins.some(pin=>pin.title===name),removed.name),false);
    await page.locator('#more').click();await snapshot(90,true);
    await page.locator('#more').click();await snapshot(120,true);
    await page.locator('#more').click();const final=await snapshot(124,false);
    assert.deepEqual(new Set(final.map(x=>x.name)),names);
    const elapsedMs=Math.round(performance.now()-started);
    // A different county resets cursor and removes all stale cards and pins.
    await page.locator('#city').selectOption('新北市');
    await page.getByText('目前篩選條件沒有符合的店家。',{exact:true}).waitFor();
    assert.equal(await page.locator('#cards article').count(),0);
    assert.equal(await page.locator('.leaflet-marker-icon.map-target:not(.market-event-pin)').count(),0);
    assert.equal(await page.locator('#more').isVisible(),false);
    await page.locator('#city').selectOption('臺中市');
    await snapshot(30,true);
    console.log('2BL isolated mobile scaled map '+JSON.stringify({pages:[30,60,90,120,124],paused:1,filterReset:true,elapsedMs}));
    await noPrivate();
   },
   async storePhoto({slug,visible,coverUrl}){
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name:'Test Store',exact:true}).waitFor();
    const photo=page.locator('#cards article .photos img');
    if(visible){
     await photo.waitFor();
     assert.equal(await photo.getAttribute('src'),coverUrl);
     await page.waitForFunction(()=>document.querySelector('#cards article .photos img')?.naturalWidth===12);
    }else{
     await page.getByText('尚無店面照片',{exact:true}).waitFor();
     assert.equal(await photo.count(),0);
    }
    await noPrivate();
   },
   async reviewApplicationPhoto({auth,storeId,base64,transfer=false}){
    await page.goto(origin+'/alliance/ci-admin.html');
    await page.evaluate(async auth=>{
     const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
     await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
    },auth);
    const d=page.getByRole('dialog',{name:'友善店家管理'});
    await d.getByLabel('顯示狀態').selectOption('pending');
    await d.locator('button[data-store-id="'+storeId+'"]').click();
    await d.getByText('招募申請附檔（僅管理員）',{exact:true}).click();
    await d.getByRole('button',{name:'查看申請附檔'}).click();
    const img=d.getByRole('img',{name:'私人申請照片'});await img.waitFor();await img.evaluate(i=>i.decode());
    assert.equal(await img.getAttribute('src'),'data:image/webp;base64,'+base64);
    const link=d.getByRole('link',{name:'下載私人申請照片'});assert.equal(await link.getAttribute('href'),'data:image/webp;base64,'+base64);
    assert.equal(await link.getAttribute('download'),'application-photo.webp');
    if(transfer){
     const select=d.getByRole('button',{name:'選用申請附檔入庫'});
     await select.click();
     const file=d.getByLabel('選擇店家照片檔案');
     assert.equal(await file.evaluate(f=>f.files[0]?.name),'application-photo.webp');
     assert.equal(await file.evaluate(async f=>btoa(String.fromCharCode(...new Uint8Array(await f.files[0].arrayBuffer())))),base64);
     const note=d.getByLabel('照片入庫備註'),ack=d.getByLabel('確認僅私人入庫');
     assert.equal(await note.inputValue(),'');assert.equal(await ack.isChecked(),false);
     await d.getByRole('button',{name:'上傳私人照片'}).click();
     assert.equal(await d.getByLabel('已入庫照片識別碼').count(),0);
     await d.getByRole('button',{name:'清除選取的照片'}).click();
     assert.equal(await file.evaluate(f=>f.files.length),0);
     await select.click();await note.fill('Previous selection');await ack.check();
     await file.setInputFiles({name:'different-selection.webp',mimeType:'image/webp',buffer:Buffer.from(base64,'base64')});
     assert.equal(await note.inputValue(),'');assert.equal(await ack.isChecked(),false);
     await select.click();assert.equal(await file.evaluate(f=>f.files[0]?.name),'different-selection.webp');
     await d.getByRole('button',{name:'上傳私人照片'}).click();
     assert.equal(await d.getByLabel('已入庫照片識別碼').count(),0);
     await d.getByRole('button',{name:'清除選取的照片'}).click();
     await select.click();await note.fill('Synthetic application attachment import');await ack.check();
     await d.getByRole('button',{name:'上傳私人照片'}).click();
     await d.getByLabel('已入庫照片識別碼').waitFor();
     await d.getByText('目前照片未授權；須先核對照片 ID 及權利人同意，店家暫停後才能新增授權。',{exact:true}).waitFor();
     await d.getByRole('button',{name:'查看私人照片（僅管理員）'}).click();
     const saved=d.getByRole('img',{name:'僅管理員可見的店家照片'});
     await saved.waitFor();await saved.evaluate(i=>i.decode());
     assert.equal(await saved.evaluate(i=>i.naturalWidth),12);
    }
   },
   async purgeApplicationPhoto({auth,storeId}){
    await page.goto(origin+'/alliance/ci-admin.html');
    await page.evaluate(async auth=>{
     const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
     await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
    },auth);
    const d=page.getByRole('dialog',{name:'友善店家管理'});
    await d.getByLabel('顯示狀態').selectOption('paused');
    await d.locator('button[data-store-id="'+storeId+'"]').click();
    await d.getByText('招募申請附檔（僅管理員）',{exact:true}).click();
    await d.getByRole('button',{name:'查看申請附檔'}).click();
    const purge=d.getByRole('button',{name:'確認清理申請附檔'});await purge.waitFor();assert.ok(await purge.isDisabled());
    await d.getByLabel('清理原因').fill('isolated retention confirmation');assert.ok(await purge.isDisabled());
    await d.getByRole('checkbox',{name:'確認永久移除申請附檔'}).check();await purge.click();
    await d.getByText('申請附檔已清理（收件紀錄保留）',{exact:true}).waitFor();
    assert.equal(await d.getByRole('img',{name:'私人申請照片'}).count(),0);
    await d.getByRole('button',{name:'查看申請附檔'}).click();
    await d.getByText('申請附檔已清理（收件紀錄保留）',{exact:true}).waitFor();
   },
   async uploadPrivatePhoto({auth,storeId,bytes}){
    await page.goto(origin+'/alliance/ci-admin.html');
    await page.evaluate(async auth=>{
     const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
     await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
    },auth);
    const d=page.getByRole('dialog',{name:'友善店家管理'});
    await d.getByLabel('顯示狀態').selectOption('paused');
    await d.locator('button[data-store-id="'+storeId+'"]').click();
    await d.getByText('新增私人店家照片',{exact:true}).click();
    await d.getByLabel('選擇店家照片檔案').setInputFiles({name:'fixture.webp',mimeType:'image/webp',buffer:bytes});
    await d.getByLabel('照片入庫備註').fill('Synthetic upload consent pending');
    await d.getByLabel('確認僅私人入庫').check();
    await d.getByRole('button',{name:'上傳私人照片'}).click();
    await d.getByLabel('已入庫照片識別碼').waitFor();
    await d.getByRole('button',{name:'查看私人照片（僅管理員）'}).click();
    const img=d.getByRole('img',{name:'僅管理員可見的店家照片'});
    await img.waitFor();await img.evaluate(i=>i.decode());assert.equal(await img.evaluate(i=>i.naturalWidth),12);
    await d.getByText('照片入庫對帳紀錄（僅管理員）',{exact:true}).click();
    await d.getByRole('button',{name:'讀取照片對帳紀錄'}).click();
    await d.getByText('待核對共 0 筆；最多顯示50筆，優先列入待核對紀錄。',{exact:true}).waitFor();
    await d.getByText(/^[a-f0-9-]{36}｜已登記｜/).waitFor();
   },
   async uploadedPhotoPublication({auth,storeId,name,photoId,slug,initialState='paused',applicationUrl}){
    const open=async state=>{
     await page.goto(origin+'/alliance/ci-admin.html');
     await page.evaluate(async auth=>{
      const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
      await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
     },auth);
     const d=page.getByRole('dialog',{name:'友善店家管理'});
     await d.getByLabel('顯示狀態').selectOption(state);
     await d.locator('button[data-store-id="'+storeId+'"]').click();
     await d.getByLabel('已入庫照片識別碼').waitFor();
     return d;
    };
    const change=async d=>{
     await d.getByLabel('已入庫照片識別碼').selectOption(photoId);
     await d.getByLabel('照片授權或撤回依據').fill('Synthetic uploaded photo consent');
     await d.getByLabel('確認此照片的授權變更').check();
     await d.getByRole('button',{name:'儲存照片授權紀錄'}).click();
    };
    let d=await open(initialState);
    await change(d);
    await d.getByText('目前照片已授權；儲存將撤回此照片公開授權。',{exact:true}).waitFor();
    if(applicationUrl){
     assert.equal(await d.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),applicationUrl);
     await d.getByLabel('我已核對這個網址，可供品牌使用').check();
     await d.getByRole('button',{name:'記錄表單已核對'}).click();
     await d.getByText('寄賣表單已核對',{exact:true}).waitFor();
    }
    await d.getByLabel('定位緯度').fill('24.15');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    const img=page.locator('#cards article .photos img');
    await img.waitFor();
    assert.equal(await img.getAttribute('src'),api+'/friendly-alliance/photo/'+photoId);
    await img.evaluate(i=>i.decode());
    assert.equal(await img.evaluate(i=>i.naturalWidth),12);
    if(applicationUrl)assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    await noPrivate();
    if(applicationUrl)await evidence('13-authorized-photo',img);
    d=await open('active');
    await change(d);
    await d.getByText('目前照片未授權；須先核對照片 ID 及權利人同意，店家暫停後才能新增授權。',{exact:true}).waitFor();
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    await page.getByText('尚無店面照片',{exact:true}).waitFor();
    assert.equal(await page.locator('#cards article .photos img').count(),0);
    if(applicationUrl)await evidence('14-withdrawn-photo',page.getByText('尚無店面照片',{exact:true}));
    if(applicationUrl)assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    d=await open('active');
    await d.getByRole('button',{name:'暫停下架'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    console.log('2BL uploaded photo publication: new private object authorized, decoded on public map, withdrawn and store paused.');
   },
   async reviewPhotoJournalOverview({auth,name,cleanup=false}){
    await page.goto(origin+'/alliance/ci-admin.html');
    await page.evaluate(async auth=>{
     const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
     await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
    },auth);
    const d=page.getByRole('dialog',{name:'友善店家管理'});
    await d.getByText('跨店照片待核對總覽（僅管理員）',{exact:true}).click();
    await d.getByRole('button',{name:'讀取跨店照片待核對'}).click();
    await d.getByText(name+'｜待核對 1 筆',{exact:true}).waitFor();
    await d.getByText('店家已不存在｜待核對 1 筆',{exact:true}).waitFor();
    const row=d.getByText(name+'｜待核對 1 筆',{exact:true}).locator('..');
    await row.getByRole('button',{name:'讀取此店家照片紀錄'}).click();
    await row.getByRole('button',{name:'核對私人儲存'}).click();
    await row.getByText('私人儲存可讀取｜資料庫未登記｜店家存在｜待核對。僅供核對，不代表可刪除。',{exact:true}).waitFor();
    const orphan=d.getByText('店家已不存在｜待核對 1 筆',{exact:true}).locator('..');
    await orphan.getByRole('button',{name:'讀取此店家照片紀錄'}).click();
    await orphan.getByRole('button',{name:'核對私人儲存'}).click();
    await orphan.getByText('私人儲存讀取未確認｜資料庫未登記｜店家已不存在｜待核對。僅供核對，不代表可刪除。',{exact:true}).waitFor();
    assert.equal(await orphan.getByRole('button',{name:'重試安全補償'}).count(),0);
    if(cleanup){
     await row.getByRole('textbox',{name:'補償重試原因'}).fill('隔離手機重試');
     await row.getByRole('checkbox',{name:'確認僅重試已鎖定的未登記物件'}).check();
     await row.getByRole('button',{name:'重試安全補償'}).click();
     await row.getByText('已確認補償，請重新讀取對帳紀錄。',{exact:true}).waitFor();
    }else assert.equal(await row.getByRole('button',{name:'重試安全補償'}).count(),0);
   },
   async reviewLargePhotoJournal({auth,firstId,lastId}){
     await page.goto(origin+'/alliance/ci-admin.html');
     await page.evaluate(async auth=>{
      const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
      await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
     },auth);
     const d=page.getByRole('dialog',{name:'友善店家管理'});
     await d.getByText('跨店照片待核對總覽（僅管理員）',{exact:true}).click();
     await d.getByRole('button',{name:'讀取跨店照片待核對'}).click();
     const row=d.getByText('店家已不存在｜待核對 55 筆',{exact:true}).locator('..');
     await row.getByRole('button',{name:'讀取此店家照片紀錄'}).click();
     await row.getByRole('button',{name:'分頁查看全部待核對'}).click();
     await row.getByText('目前待核對共 55 筆；本頁 50 筆（依識別碼排序）。',{exact:true}).waitFor();
     assert.equal(await row.getByText(firstId+'｜待核對｜',{exact:false}).count(),1);
     assert.equal(await row.getByRole('button',{name:'核對私人儲存'}).count(),50);
     await row.getByRole('button',{name:'下一頁待核對'}).click();
     await row.getByText('目前待核對共 55 筆；本頁 5 筆（依識別碼排序）。',{exact:true}).waitFor();
     assert.equal(await row.getByText(lastId+'｜待核對｜',{exact:false}).count(),1);
     assert.equal(await row.getByRole('button',{name:'下一頁待核對'}).count(),0);
     await row.getByText(lastId+'｜待核對｜',{exact:false}).locator('..').getByRole('button',{name:'核對私人儲存'}).click();
     await row.getByText('私人儲存讀取未確認｜資料庫未登記｜店家已不存在｜待核對。僅供核對，不代表可刪除。',{exact:true}).waitFor();
     await row.getByRole('button',{name:'回第一頁待核對'}).click();
     await row.getByText('目前待核對共 55 筆；本頁 50 筆（依識別碼排序）。',{exact:true}).waitFor();
     await row.getByRole('button',{name:'返回近期對帳紀錄'}).click();
     await row.getByText('待核對共 55 筆；最多顯示50筆，優先列入待核對紀錄。',{exact:true}).waitFor();
   },
   async reviewPhotoConsent({auth,storeId,name,photoId,coverUrl}){
    const open=async state=>{
     await page.goto(origin+'/alliance/ci-admin.html');
     await page.evaluate(async auth=>{
      const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
      await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
     },auth);
     const d=page.getByRole('dialog',{name:'友善店家管理'});
     await d.getByLabel('顯示狀態').selectOption(state);
     await d.locator('button[data-store-id="'+storeId+'"]').click();
     await d.getByRole('heading',{name:'個別照片公開授權'}).waitFor();
     return d;
    };
    const change=async d=>{
     await d.getByLabel('已入庫照片識別碼').selectOption(photoId);
     await d.getByLabel('照片授權或撤回依據').fill('Synthetic owner verified photo consent');
     await d.getByLabel('確認此照片的授權變更').check();
     await d.getByRole('button',{name:'儲存照片授權紀錄'}).click();
    };
    let d=await open('active');await change(d);
    await d.getByText('目前照片未授權；須先核對照片 ID 及權利人同意，店家暫停後才能新增授權。',{exact:true}).waitFor();
    await d.getByRole('button',{name:'查看私人照片（僅管理員）'}).click();
    const privateImg=d.getByRole('img',{name:'僅管理員可見的店家照片'});
    await privateImg.waitFor();assert.ok((await privateImg.getAttribute('src')).startsWith('data:image/webp;base64,'));
    await privateImg.evaluate(img=>img.decode());assert.equal(await privateImg.evaluate(img=>img.naturalWidth),12);
    await page.goto(origin+'/alliance/?shop=test-store');
    await page.getByRole('heading',{name,exact:true}).waitFor();
    await page.getByText('尚無店面照片',{exact:true}).waitFor();
    assert.equal(await page.locator('#cards article .photos img').count(),0);
    d=await open('active');await d.getByRole('button',{name:'暫停下架'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    await change(d);
    await d.getByText('目前照片已授權；儲存將撤回此照片公開授權。',{exact:true}).waitFor();
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    await page.goto(origin+'/alliance/?shop=test-store');
    await page.getByRole('heading',{name,exact:true}).waitFor();
    const img=page.locator('#cards article .photos img');await img.waitFor();
    assert.equal(await img.getAttribute('src'),coverUrl);
    await page.waitForFunction(()=>document.querySelector('#cards article .photos img')?.naturalWidth===12);
    await noPrivate();
   },
   async storeLifecycle({auth,checkPending,checkActive,checkPaused,checkImport,checkImportedPublic}){
    const name='Browser Store Lifecycle';let applicationUrl='https://example.invalid/browser-store-form';
    await page.goto(origin+'/alliance/');
    await page.getByRole('link',{name:'我是店家｜申請加入聯盟'}).click();
    await page.getByRole('button',{name:'完成測試驗證'}).waitFor();
    await page.getByLabel('店家名稱（必填）').fill(name);
    await page.getByLabel('所在縣市（必填）').selectOption('臺中市');
    await page.getByLabel('店面地址（必填）').fill('Browser Store Address');
    await page.getByLabel('店家類型',{exact:true}).fill('Fixture design shop');
    await page.getByLabel('營業時間',{exact:true}).fill('10:00–18:00');
    await page.getByLabel('店家官網或社群連結').fill('https://example.invalid/browser-shop');
    await page.getByLabel('店家簡介').fill('Fixture public introduction');
    await page.getByLabel('適合的商品類別（選填）').fill('紙品、生活用品');
    await page.getByLabel('合作條件或想補充的事（不公開）').fill('PRIVATE BROWSER TERMS');
    await page.getByLabel('聯絡人（必填）').fill('PRIVATE BROWSER OWNER');
    await page.getByLabel('電子郵件',{exact:true}).fill('browser-store@example.invalid');
    await page.getByLabel('商品寄賣').check();
    await page.getByLabel('格位出租').check();
    await page.getByLabel(/^店家自有的寄賣報名表連結/).fill(applicationUrl);
    await page.getByLabel('同意審核後刊登店家資訊').check();
    await page.getByRole('button',{name:'完成測試驗證'}).click();
    await page.getByRole('button',{name:'送出加入申請'}).click();
    await page.getByRole('heading',{name:'已收到店家加入申請'}).waitFor();
    await checkPending(name);
    async function openAdmin(){
     await page.goto(origin+'/alliance/ci-admin.html');
     await page.evaluate(async auth=>{
      const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
      await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
     },auth);
     return page.getByRole('dialog',{name:'友善店家管理'});
    }
    let d=await openAdmin();
    await d.getByRole('button',{name:name+'｜臺中市',exact:true}).click();
    await d.getByText('PRIVATE BROWSER OWNER｜browser-store@example.invalid',{exact:true}).waitFor();
    for(const value of ['收件來源：店家自行申請','店家類型：Fixture design shop','營業時間：10:00–18:00','店家簡介：Fixture public introduction'])
     await d.getByText(value,{exact:true}).waitFor();
    await d.getByText(/適合商品類別：.*紙品/).waitFor();
    await d.getByRole('heading',{name:'商品寄賣',exact:true}).waitFor();
    await d.getByRole('heading',{name:'格位出租',exact:true}).waitFor();
    assert.equal(await d.getByRole('link',{name:'開啟官網或社群核對'}).getAttribute('href'),'https://example.invalid/browser-shop');
    assert.equal(await d.getByText('合作條件（不公開）：PRIVATE BROWSER TERMS',{exact:true}).count(),2);
    assert.equal(await d.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),applicationUrl);
    await d.getByLabel('我已核對這個網址，可供品牌使用').check();
    await d.getByRole('button',{name:'記錄表單已核對'}).click();
    await d.getByText('寄賣表單已核對',{exact:true}).waitFor();
    await evidence('02-admin-intake',d.getByText('寄賣表單已核對',{exact:true}));
    // Simulate a second authorized reviewer using the same real HTTP/RPC
    // boundary, not a fake response or a direct database revision mutation.
    const storeId=await d.getByRole('button',{name:name+'｜臺中市',exact:true}).getAttribute('data-store-id');
    const external=await page.evaluate(async ({auth,storeId,api})=>{
      const call=async (action,payload)=>fetch(api+'/friendly-alliance/admin?tenant=tuibile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,email:auth.email,token:auth.token,payload})}).then(r=>r.json());
      const fresh=await call('readFriendlyStoreAdmin',{storeId});
      if(!fresh.ok)return fresh;
      return call('reviewFriendlyStore',{storeId,revision:fresh.store.revision,reviewAction:'public_consent',change:{consent:true,note:'Synthetic second reviewer confirmation'}});
    },{auth,storeId,api});
    assert.equal(external.ok,true);
    await d.getByLabel('定位緯度').fill('24.15');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText(/請重新讀取並核對最新店家資料/).waitFor();
    assert.equal(await d.getByRole('button',{name:'核准上地圖'}).isDisabled(),true);
    await checkPending(name);
    await d.getByRole('button',{name:'重新讀取店家（放棄未儲存修改）'}).click();
    await d.getByText('待審核｜已記錄公開同意',{exact:true}).waitFor();
    await d.getByLabel('定位緯度').fill('91');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('定位座標超出範圍，請重新核對。',{exact:true}).waitFor();
    await d.getByLabel('定位緯度').fill('24.15');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    assert.equal(await d.getByLabel('顯示狀態').inputValue(),'active');
    assert.equal(await d.getByLabel('定位緯度').getAttribute('readonly'),'');
    assert.equal(await d.getByRole('button',{name:name+'｜臺中市',exact:true}).getAttribute('aria-current'),'true');
    const slug=await checkActive(name,applicationUrl);
    await d.getByRole('button',{name:'預覽社群宣傳素材'}).click();
    const draft=d.getByLabel('社群宣傳文案預覽');
    await draft.waitFor();
    const content=await draft.inputValue();
    assert.match(content,/Browser Store Lifecycle/);
    assert.doesNotMatch(content,/PRIVATE BROWSER OWNER|browser-store@example|PRIVATE BROWSER TERMS|Synthetic browser consent withdrawal/);
    await d.getByRole('button',{name:'複製社群文案'}).click();
    await d.getByText('已複製文案，尚未發布。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),content);
    await d.getByRole('button',{name:'返回系統設定'}).click();
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE BROWSER OWNER|browser-store@example|PRIVATE BROWSER TERMS|Synthetic browser consent withdrawal/);
    await evidence('03-published-store-original-link',page.getByRole('link',{name:'商品寄賣申請'}));
    d=await openAdmin();
    await d.getByLabel('顯示狀態').selectOption('active');
    await d.getByRole('button',{name:name+'｜臺中市',exact:true}).click();
    await d.getByRole('button',{name:'暫停下架'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByRole('button',{name:'返回系統設定'}).click();
    await page.goto(origin+'/alliance/');
    await page.getByRole('heading',{name:'Test Store',exact:true}).waitFor();
    assert.equal(await page.getByRole('heading',{name,exact:true}).count(),0);
    await evidence('04-store-paused',page.getByRole('heading',{name:'Test Store',exact:true}));
    // Correct the original external link while private, then explicitly verify again.
    d=await openAdmin();
    await d.getByLabel('顯示狀態').selectOption('paused');
    await d.getByRole('button',{name:name+'｜臺中市',exact:true}).click();
    await d.getByText('更正寄賣報名網址',{exact:true}).click();
    const updatedUrl=applicationUrl+'-corrected';
    await d.getByLabel('新的寄賣報名網址').fill(updatedUrl);
    await d.getByLabel('同意來源或審核備註').fill('Synthetic correction note');
    await d.getByLabel('確認更正並取消原網址核對').check();
    await d.getByRole('button',{name:'儲存寄賣網址更正'}).click();
    await d.getByText('寄賣表單尚未核對',{exact:true}).waitFor();
    assert.equal(await d.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),updatedUrl);
    await checkPaused(name);
    await d.getByLabel('我已核對這個網址，可供品牌使用').check();
    await d.getByRole('button',{name:'記錄表單已核對'}).click();
    await d.getByText('寄賣表單已核對',{exact:true}).waitFor();
    applicationUrl=updatedUrl;
    // Correct address and hours on the same record. Require fresh consent and
    // coordinates before returning the corrected profile to the public map.
    await d.getByText('更正店家公開資料',{exact:true}).click();
    await d.getByLabel('更正店面地址').fill('Browser Store Corrected Address');
    await d.getByLabel('更正營業時間').fill('11:00–19:00');
    await d.getByLabel('同意來源或審核備註').fill('Synthetic corrected profile');
    await d.getByLabel('已核對更正內容並同意重新取得公開同意').check();
    await d.getByRole('button',{name:'儲存店家公開資料更正'}).click();
    await d.getByText('暫停｜未記錄公開同意',{exact:true}).waitFor();
    await d.getByText('營業時間：11:00–19:00',{exact:true}).waitFor();
    assert.equal(await d.getByLabel('定位緯度').inputValue(),'');
    assert.equal(await d.getByLabel('定位經度').inputValue(),'');
    await checkPaused(name);
    await d.getByLabel('同意來源或審核備註').fill('Synthetic corrected profile consent');
    await d.getByRole('button',{name:'記錄公開同意'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();

    await d.getByText('編輯各合作方式',{exact:true}).click();
    await d.getByLabel('編輯合作類型').selectOption('rental');
    await d.getByLabel('合作私人條件').fill('PRIVATE OFFER FIXTURE');
    await d.getByLabel('合作公開說明').fill('Synthetic public rental terms');
    await d.getByLabel('合作團友優惠').fill('Synthetic rental benefit');
    await d.getByLabel('同意來源或審核備註').fill('Synthetic offer review');
    await d.getByLabel('確認合作更正並重新取得公開同意').check();
    await d.getByRole('button',{name:'儲存合作方式更正'}).click();
    await d.getByText('合作條件（不公開）：PRIVATE OFFER FIXTURE',{exact:true}).waitFor();
    await d.getByText('團友優惠：Synthetic rental benefit',{exact:true}).waitFor();
    await d.getByText('暫停｜未記錄公開同意',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByLabel('同意來源或審核備註').fill('Synthetic renewed offer consent');
    await d.getByRole('button',{name:'記錄公開同意'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    // Restore, withdraw consent and re-approve through the actual UI and DB.
    await d.getByLabel('定位緯度').fill('24.15');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    assert.equal(await checkActive(name,applicationUrl),slug);
    await d.getByRole('button',{name:'返回系統設定'}).click();
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    await page.getByText(/Browser Store Corrected Address/).first().waitFor();
    await page.getByText(/11:00–19:00/).first().waitFor();
    await page.getByText('格位出租：Synthetic public rental terms',{exact:true}).waitFor();
    await page.getByText('格位出租團友優惠：Synthetic rental benefit',{exact:true}).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE OFFER FIXTURE|Synthetic offer review/);
    assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE BROWSER OWNER|browser-store@example|PRIVATE BROWSER TERMS|Synthetic browser consent withdrawal|Synthetic corrected profile/);
    d=await openAdmin();
    await d.getByLabel('顯示狀態').selectOption('active');
    await d.getByRole('button',{name:name+'｜臺中市',exact:true}).click();
    await d.getByLabel('同意來源或審核備註').fill('Synthetic browser consent withdrawal');
    await d.getByRole('button',{name:'記錄撤回公開同意'}).click();
    await d.getByText('暫停｜未記錄公開同意',{exact:true}).waitFor();
    await d.getByText('最近審核紀錄（僅管理員）',{exact:true}).click();
    await d.getByText('審核備註（不公開）：Synthetic browser consent withdrawal',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('尚未取得公開同意，請先記錄同意來源；店家不會上架。',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByLabel('同意來源或審核備註').fill('Synthetic browser renewed consent');
    await d.getByRole('button',{name:'記錄公開同意'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByLabel('定位緯度').fill('24.15');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    assert.equal(await checkActive(name,applicationUrl),slug);
    await d.getByRole('button',{name:'暫停下架'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByText('停止指定合作方式',{exact:true}).click();
    await d.getByLabel('要停止的合作方式').selectOption('rental');
    await d.getByLabel('同意來源或審核備註').fill('Synthetic retire rental');
    await d.getByLabel('確認停止所選合作方式並重新取得公開同意').check();
    await d.getByRole('button',{name:'儲存停止合作方式'}).click();
    await d.getByText('暫停｜未記錄公開同意',{exact:true}).waitFor();
    assert.equal(await d.getByRole('heading',{name:'格位出租',exact:true}).count(),0);
    await d.getByText('至少保留一種合作方式；可先新增替代方式再停止原方式。',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByLabel('同意來源或審核備註').fill('Synthetic consent after retirement');
    await d.getByRole('button',{name:'記錄公開同意'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    await d.getByLabel('定位緯度').fill('24.15');
    await d.getByLabel('定位經度').fill('120.68');
    await d.getByRole('button',{name:'核准上地圖'}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    assert.equal(await checkActive(name,applicationUrl),slug);
    await page.goto(origin+'/alliance/?shop='+encodeURIComponent(slug));
    await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),applicationUrl);
    assert.doesNotMatch(await page.locator('body').innerText(),/Synthetic public rental terms|Synthetic rental benefit|PRIVATE OFFER FIXTURE|Synthetic retire rental/);
    // Public navigation destroys the previous admin dialog; reopen and read the current record.
    d=await openAdmin();
    await d.getByLabel('顯示狀態').selectOption('active');
    await d.getByRole('button',{name:name+'｜臺中市',exact:true}).click();
    await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
    await d.getByRole('button',{name:'暫停下架'}).click();
    await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
    await checkPaused(name);
    await d.getByRole('button',{name:'返回系統設定'}).click();
    await page.goto(origin+'/alliance/');
    await page.getByRole('heading',{name:'Test Store',exact:true}).waitFor();
    assert.equal(await page.getByRole('heading',{name,exact:true}).count(),0);
    d=await openAdmin();
    for(const f of [
     {name:'名單.csv',mimeType:'text/csv',buffer:Buffer.from('店名,縣市,地址,電話,合作方式,寄賣報名連結,寄賣私人條件,寄賣公開說明,寄賣團友優惠,寄賣優惠開始日,寄賣優惠結束日,寄賣每品牌限一次,格位出租公開說明\nBrowser CSV Shop,台中市,CSV Fixture Address,0912345678,寄賣、格位出租,https://example.invalid/import-consignment,PRIVATE IMPORT OFFER,Public import terms,Imported discount,2020-01-01,2099-01-01,是,Public rental import\n缺地址,澎湖縣,,,,,,,,,,,\n'),shop:'Browser CSV Shop',phone:'0912345678',url:'https://example.invalid/import-consignment'},
     {name:'名單.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:xlsxFixture,shop:'Excel 紙品店',phone:'0910123456'},
     {name:'含各合作優惠.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fullOfferXlsx(),shop:'Browser Excel Offer Shop',phone:'0912345679',url:'https://example.invalid/excel-import-consignment'}
    ]){
     await d.locator('#store-file').setInputFiles({name:f.name,mimeType:f.mimeType,buffer:f.buffer});
     await d.getByText('可匯入 1 筆，需修正 1 筆。尚未儲存。').waitFor();
     if(f.url){
      await d.getByText('商品寄賣｜合作條件預覽',{exact:true}).click();
      await d.getByText('團友優惠：Imported discount',{exact:true}).waitFor();
     }
     await checkImport(f.shop,false);
     await d.getByRole('button',{name:'確認匯入'}).click();
     await d.getByRole('button',{name:f.shop+'｜臺中市',exact:true}).waitFor();
     await checkImport(f.shop,true);
     await d.getByText('匯入處理完畢。已新增 1 筆待審店家；已有店家 0 筆；已處理 0 筆；需修正 1 筆。',{exact:true}).waitFor();
     assert.equal(await d.locator('#import-preview li').count(),2);
     if(f.shop==='Browser CSV Shop'||f.shop==='Browser Excel Offer Shop')await evidence(f.shop==='Browser CSV Shop'?'05-csv-import':'06-excel-import',d.getByText('匯入處理完畢。已新增 1 筆待審店家；已有店家 0 筆；已處理 0 筆；需修正 1 筆。',{exact:true}));
     // A fresh selection of the same file must not duplicate or overwrite existing records.
     await d.locator('#store-file').setInputFiles({name:f.name,mimeType:f.mimeType,buffer:f.buffer});
     await d.getByText('可匯入 1 筆，需修正 1 筆。尚未儲存。').waitFor();
     await d.getByRole('button',{name:'確認匯入'}).click();
     await d.getByText('匯入處理完畢。已新增 0 筆待審店家；已有店家 1 筆；已處理 0 筆；需修正 1 筆。',{exact:true}).waitFor();
     await d.getByRole('button',{name:f.shop+'｜臺中市',exact:true}).click();
     await d.getByText(f.phone,{exact:true}).waitFor();
     if(f.url){
      await d.getByText('合作條件（不公開）：PRIVATE IMPORT OFFER',{exact:true}).waitFor();
      await d.getByText('團友優惠：Imported discount',{exact:true}).waitFor();
      await d.getByText('公開合作說明：Public rental import',{exact:true}).waitFor();
      await d.getByText('每品牌限一次（資格核銷尚未提供）',{exact:true}).waitFor();
     }
     await d.getByLabel('定位緯度').fill('24.15');
     await d.getByLabel('定位經度').fill('120.68');
     await d.getByRole('button',{name:'核准上地圖'}).click();
     await d.getByText('尚未取得公開同意，請先記錄同意來源；店家不會上架。',{exact:true}).waitFor();
     await checkImport(f.shop,true);
     if(f.url){
      assert.equal(await d.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),f.url);
      await d.getByLabel('我已核對這個網址，可供品牌使用').check();
      await d.getByRole('button',{name:'記錄表單已核對'}).click();
      await d.getByText('寄賣表單已核對',{exact:true}).waitFor();
     }
     await d.getByLabel('同意來源或審核備註').fill('Synthetic import consent');
     await d.getByRole('button',{name:'記錄公開同意'}).click();
     await d.getByText('待審核｜已記錄公開同意',{exact:true}).waitFor();
     await checkImport(f.shop,true);
     await d.getByLabel('定位緯度').fill('24.15');
     await d.getByLabel('定位經度').fill('120.68');
     await d.getByRole('button',{name:'核准上地圖'}).click();
     await d.getByText('合作中｜已記錄公開同意',{exact:true}).waitFor();
     const importedSlug=await checkImportedPublic(f.shop,f.phone,f.url);
     await d.getByRole('button',{name:'返回系統設定'}).click();
     await page.goto(origin+'/alliance/?shop='+encodeURIComponent(importedSlug));
     await page.getByRole('heading',{name:f.shop,exact:true}).waitFor();
     assert.ok(!(await page.locator('body').innerText()).includes(f.phone));
     if(f.url){
      assert.equal(await page.getByRole('link',{name:'商品寄賣申請'}).getAttribute('href'),f.url);
      await page.getByText(/Imported discount/).waitFor();
      await page.getByText(/Public rental import/).waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE IMPORT OFFER/);
     }
     d=await openAdmin();
     await d.getByLabel('顯示狀態').selectOption('active');
     await d.getByRole('button',{name:f.shop+'｜臺中市',exact:true}).click();
     await d.getByRole('button',{name:'暫停下架'}).click();
     await d.getByText('暫停｜已記錄公開同意',{exact:true}).waitFor();
     await checkPaused(f.shop);
     await d.getByRole('button',{name:'返回系統設定'}).click();
     d=await openAdmin();
    }
    assert.deepEqual(errors,[]);
    await d.getByRole('button',{name:'返回系統設定'}).click();
   },
   async socialSchedule({auth,scheduledAt,checkUntouched,checkScheduled}){
    await page.goto(origin+'/alliance/ci-admin.html');
    await page.evaluate(async auth=>{
     const {openStoreAdminDialog}=await import('/alliance/admin/admin-host.mjs');
     await openStoreAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
    },auth);
    const d=page.getByRole('dialog',{name:'友善店家管理'});
    await d.getByLabel('顯示狀態').selectOption('active');
    await d.getByRole('button',{name:/^Test Store｜/}).click();
    await d.getByRole('button',{name:'預覽社群宣傳素材'}).click();
    const body=d.getByLabel('社群宣傳文案預覽');
    await body.waitFor();
    assert.doesNotMatch(await body.inputValue(),/PRIVATE STORE NOTE/);
    await d.getByRole('button',{name:'儲存待審草稿（不排程）'}).click();
    await d.getByRole('button',{name:'開啟審核排程'}).click();
    const fb=d.getByLabel('Facebook 發布帳號');
    await fb.waitFor();assert.equal(await fb.inputValue(),'');
    await fb.selectOption('123');
    assert.equal(await d.getByLabel('Instagram 發布帳號').isDisabled(),true);
    await d.getByLabel('發布日期時間（台灣時間）').fill(new Date(Date.parse(scheduledAt)+8*3600000).toISOString().slice(0,16));
    const tags=d.getByLabel('Hashtag（空格分隔）');
    await tags.fill('#暫存');
    const preview=d.getByRole('button',{name:'預覽正式排程'});
    await preview.click();
    const confirm=d.getByRole('button',{name:'確認審核並建立排程'});
    await confirm.waitFor();assert.equal(await confirm.isDisabled(),true);
    await checkUntouched();
    await tags.fill('#友善店家');
    assert.equal(await confirm.count(),0);
    await preview.click();
    await d.getByText('請確認這張授權封面。',{exact:true}).waitFor();
    assert.equal(await d.getByLabel('正式排程文案').inputValue(),await body.inputValue());
    await d.getByLabel('我已核對文案、圖片、帳號及時間').check();
    assert.equal(await confirm.isEnabled(),true);
    await checkUntouched();
    await confirm.click();
    await d.getByText('已建立排程，尚未發布。請至原社群管理核對。',{exact:true}).waitFor();
    await checkScheduled();
    await evidence('07-social-reviewed-schedule',d.getByText('已建立排程，尚未發布。請至原社群管理核對。',{exact:true}));
    assert.equal(await confirm.count(),0);
    assert.deepEqual(errors,[]);
    await d.getByRole('button',{name:'返回系統設定'}).click();
   },
   async combined({from,to,marketName,marketUrl,ownId}){
    await page.goto(origin+'/alliance/?view=all');
    await page.getByRole('heading',{name:'Test Store',exact:true}).waitFor();
    await page.locator('#eventRange').selectOption('custom');
    await page.locator('#eventFrom').fill(from);
    await page.locator('#eventTo').fill(to);
    await page.locator('#eventGo').click();
    const event=page.locator('#eventCards article').filter({has:page.getByRole('heading',{name:marketName,exact:true})});
    await event.waitFor();
    assert.equal(await event.getByRole('link',{name:'原主辦報名網址'}).getAttribute('href'),marketUrl);
    const own=page.locator('#event-own-'+ownId);
    await own.waitFor();
    const ownHref=await own.getByRole('link',{name:'兔彼樂活動詳情'}).getAttribute('href');
    assert.equal(ownHref,origin+'/?tenant=tuibile&page=session&ses='+ownId);
    const ownEvidence=await evidence('11-own-original-link',own.getByRole('link',{name:'兔彼樂活動詳情'}),own);
    const externalEvidence=await evidence('12-external-original-link',event.getByRole('link',{name:'原主辦報名網址'}),event);
    if(evidenceDir)assert.notDeepEqual(ownEvidence,externalEvidence,'own and external card evidence must not be identical');
    await this.verifySharedSessionTenant(ownHref,ownId,{direct:true,expectedName:'自家測試場次',checkSettings:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await noPrivate();
    assert.deepEqual(errors,[]);
   },
   // Use the packaged admin host, real signed test authorization and actual
   // Worker RPCs. The fixture shell avoids unrelated legacy login traffic.
   async monthlyBatch({auth,source,events,existingMarketName,checkPending,checkActive,checkPaused,checkReceiptTransition,manualFallback=false}){
    async function openAdmin(expectEmpty=true){
     await page.goto(origin+'/alliance/ci-admin.html');
     await page.evaluate(async auth=>{
      const {openMarketAdminDialog}=await import('/alliance/market-intel/admin-host.mjs');
      await openMarketAdminDialog({getSession:()=>({tenantId:'tuibile',email:auth.email,token:auth.token})});
     },auth);
     const d=page.getByRole('dialog',{name:'全台市集情報管理'});
     if(expectEmpty)await d.getByText('目前沒有活動',{exact:true}).waitFor();
     else await d.getByRole('button',{name:events[0].name+'｜'+events[0].city+'｜'+events[0].start_date,exact:true}).waitFor();
     return d;
    }
    let d=await openAdmin();
    await d.getByLabel('串文月份').fill(events[0].start_date.slice(0,7));
    await d.getByLabel('Facebook 月串原始網址').fill(source);
    const longOriginal=Array.from({length:5},(_,i)=>String(i)+'字'.repeat(3000)).join('\n\n');
    await d.getByLabel('公開活動原文').fill(longOriginal);
    await d.getByRole('button',{name:'長月串分批整理'}).click();
    await d.getByText(/整月分批：第 1 \/ 2 批；尚待核對或送件/).waitFor();
    await checkPending(false);
    const monthDownload=page.waitForEvent('download');
    await d.getByRole('button',{name:'下載整月剩餘進度及草稿',exact:true}).click();
    const monthBackup=await (await monthDownload).path();assert.ok(monthBackup);
    d=await openAdmin();
    await d.getByLabel('匯入未送件草稿 JSON').setInputFiles(monthBackup);
    await d.getByText('已復原整月剩餘 2 批及 0 筆草稿；請重新核對，不會自動送件。').waitFor();
    await checkPending(false);
    await d.getByRole('button',{name:'結束分批並取回剩餘原文'}).click();
    assert.equal(await d.getByLabel('公開活動原文').inputValue(),longOriginal);
    await d.getByLabel('公開活動原文').fill(events.map(e=>e.evidence).join('\n\n'));
    await d.getByRole('button',{name:'整批貼上後分段',exact:true}).click();
    await d.getByText(/已分為 2 段，原文完整保留/).waitFor();
    assert.equal(await d.getByLabel('公開活動原文').inputValue(),events[0].evidence);
    assert.equal(await d.getByLabel('第 2 段文字（選填）').inputValue(),events[1].evidence);
    await checkPending(false);
    await d.getByRole('button',{name:'AI 整理',exact:true}).click();
    if(manualFallback){
     await d.getByText(/可依段落建立人工草稿，不需等待 AI/).waitFor();
     await checkPending(false);
     await d.getByRole('button',{name:'依段落建立人工草稿'}).click();
     await d.getByText(/已建立 2 筆草稿，其中 1 筆依明確欄名預填/).waitFor();
     for(let i=0;i<events.length;i++){
      const f=d.getByRole('group',{name:'活動 '+(i+1),exact:true}),e=events[i];
      assert.equal(await f.getByLabel('原文證據').inputValue(),e.evidence);
      assert.equal(await f.getByLabel('活動名稱').inputValue(),i===0?e.name:'');
      for(const [label,key] of [['活動名稱','name'],['主辦單位','organizer'],['縣市','city'],['地址','address'],['開始日期','start_date'],['結束日期','end_date'],['招募截止（選填）','deadline'],['原報名網址','application_url'],['費用（選填）','fee']]){
       if(i===0)assert.equal(await f.getByLabel(label,{exact:true}).inputValue(),e[key]);
       else await f.getByLabel(label,{exact:true}).fill(e[key]);
      }
      if(i===0)assert.equal(await f.getByLabel('類別（逗號分隔）').inputValue(),e.categories.join(', '));
      else await f.getByLabel('類別（逗號分隔）').fill(e.categories.join(', '));
     }
     await d.getByRole('button',{name:'依段落建立人工草稿'}).click();
     await d.getByText(/已有草稿，請先完成或移除草稿/).waitFor();
    }else await d.getByText(/已整理 2 筆/).waitFor();
    // Protect unsaved manual edits and AI previews from source changes or a second AI request.
    await d.getByText(/來源與 AI 重新整理已暫時鎖定/).waitFor();
    for(const label of ['串文月份','Facebook 月串原始網址','文字來源','公開活動原文','第 2 段文字（選填）'])assert.equal(await d.getByLabel(label,{exact:true}).isDisabled(),true);
    assert.equal(await d.getByRole('button',{name:'AI 整理',exact:true}).isDisabled(),true);
    await d.getByRole('button',{name:'人工新增一筆'}).click();
    await d.getByRole('group',{name:'活動 3',exact:true}).getByRole('button',{name:'移除這筆'}).click();
    assert.equal(await d.getByLabel('公開活動原文',{exact:true}).isDisabled(),true);
    for(let i=0;i<events.length;i++){
     const f=d.getByRole('group',{name:'活動 '+(i+1),exact:true});
     assert.equal(await f.getByLabel('活動名稱').inputValue(),events[i].name);
     assert.equal(await f.getByLabel('原報名網址').inputValue(),events[i].application_url);
    }
    await evidence(manualFallback?'09-monthly-manual-preview':'08-monthly-ai-preview',d.getByRole('group',{name:'活動 1',exact:true}).getByLabel('活動名稱'));
    // Explicit backup and page reload recovery: no DB write before review.
    if(manualFallback){
     const downloadPromise=page.waitForEvent('download');
     await d.getByRole('button',{name:'下載未送件草稿'}).click();
     const download=await downloadPromise,backupPath=await download.path();
     assert.ok(backupPath);
     d=await openAdmin();
     const file=d.getByLabel('匯入未送件草稿 JSON');
     await file.setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"version":2}')});
     await d.getByText('草稿檔格式、來源或大小無效，未匯入。').waitFor();
     assert.equal(await d.getByLabel('公開活動原文').inputValue(),'');
     await file.setInputFiles(backupPath);
     await d.getByText('已復原 2 筆未送件草稿；請重新核對，尚未送入待審。').waitFor();
     assert.equal(await file.isDisabled(),true);
     assert.equal(await d.getByLabel('公開活動原文').inputValue(),events[0].evidence);
     assert.equal(await d.getByLabel('第 2 段文字（選填）').inputValue(),events[1].evidence);
     for(let i=0;i<events.length;i++){
      const group=d.getByRole('group',{name:'活動 '+(i+1),exact:true});
      assert.equal(await group.getByLabel('活動名稱').inputValue(),events[i].name);
      assert.equal(await group.getByLabel('原報名網址').inputValue(),events[i].application_url);
      assert.equal(await group.getByLabel('原文證據').inputValue(),events[i].evidence);
     }
    }
    await checkPending(false);
    if(!manualFallback){
     const capture=[];marketStageCapture=capture;
     try{
      await d.getByRole('button',{name:'送入待審（不上架）'}).click();
      await d.getByText(/上次送件結果未確認/).waitFor();
      assert.equal(capture[0].status,200);assert.deepEqual(capture[0].body.rows.map(x=>x.outcome),['staged','staged']);
      await checkPending(true);
      const first=d.getByRole('group',{name:'活動 1',exact:true});
      assert.equal(await first.getByLabel('活動名稱').isDisabled(),true);
      assert.equal(await first.getByRole('button',{name:'移除這筆'}).isDisabled(),true);
      assert.equal(await d.getByRole('button',{name:'人工新增一筆'}).isDisabled(),true);
      const pendingDownload=page.waitForEvent('download');await d.getByRole('button',{name:'下載未送件草稿'}).click();
      const pendingPath=await (await pendingDownload).path();assert.ok(pendingPath);
      d=await openAdmin(false);await d.getByLabel('匯入未送件草稿 JSON').setInputFiles(pendingPath);
      await d.getByText('已復原結果未確認的送件；僅可重送原批，不會自動送件。').waitFor();
      assert.equal(await d.getByRole('group',{name:'活動 1',exact:true}).getByLabel('活動名稱').isDisabled(),true);
      await d.getByRole('button',{name:'送入待審（不上架）'}).click();
      await d.getByText(/已新增 0 筆待審；重複 2 筆不覆寫/).waitFor();
      assert.equal(capture.length,2);assert.deepEqual(capture[0].payload,capture[1].payload);
      assert.deepEqual(capture[1].body.rows.map(x=>x.id),capture[0].body.rows.map(x=>x.id));
      await evidence('10-monthly-pending',d.getByText(/已新增 0 筆待審；重複 2 筆不覆寫/));
     }finally{marketStageCapture=null;}
    }else{
     await d.getByRole('button',{name:'送入待審（不上架）'}).click();
     await d.getByText(/已新增 2 筆待審/).waitFor();
    }
    assert.equal(await d.getByLabel('公開活動原文',{exact:true}).isEnabled(),true);
    assert.equal(await d.getByRole('button',{name:'AI 整理',exact:true}).isEnabled(),true);
    await checkPending(true);
    for(const e of events){
     await d.getByLabel('審核狀態').selectOption('pending');
     await d.getByRole('button',{name:e.name+'｜'+e.city+'｜'+e.start_date,exact:true}).click();
     await d.getByLabel('確認可公開此活動資訊').check();
     await d.getByLabel('已核對原串文及報名網址').check();
     await d.getByLabel('緯度',{exact:true}).fill('24.1');
     await d.getByLabel('經度',{exact:true}).fill('120.6');
     await d.getByLabel('已核對日期、地址與地圖座標').check();
     await d.getByLabel('經度',{exact:true}).fill('120.7');
     assert.equal(await d.getByLabel('已核對日期、地址與地圖座標').isChecked(),false);
     await d.getByRole('button',{name:'核准上架'}).click();
     await d.getByText('請完成三項核對及有效座標',{exact:true}).waitFor();
     await d.getByLabel('經度',{exact:true}).fill('120.6');
     await d.getByLabel('已核對日期、地址與地圖座標').check();
     await d.getByLabel('招募狀態',{exact:true}).selectOption('open');
     await d.getByRole('button',{name:'核准上架'}).click();
     await d.getByText('審核已儲存，請查看最新狀態',{exact:true}).waitFor();
    }
    await checkActive();
    await d.getByRole('button',{name:'返回系統設定'}).click();
    await page.goto(origin+'/alliance/?view=all');
    await page.locator('#eventRange').selectOption('custom');
    await page.locator('#eventFrom').fill(events[0].start_date);
    await page.locator('#eventTo').fill(events[0].end_date);
    await page.locator('#eventGo').click();
    for(const e of events){
     const card=page.locator('#eventCards article').filter({has:page.getByRole('heading',{name:e.name,exact:true})});
     await card.waitFor();
     assert.equal(await card.getByRole('link',{name:'原主辦報名網址'}).getAttribute('href'),e.application_url);
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    d=await openAdmin();
    for(const e of events){
     await d.getByLabel('審核狀態').selectOption('active');
     await d.getByRole('button',{name:e.name+'｜'+e.city+'｜'+e.start_date,exact:true}).click();
     await d.getByLabel('確認立即下架').check();
     await d.getByRole('button',{name:'暫停下架'}).click();
     await d.getByText('審核已儲存，請查看最新狀態',{exact:true}).waitFor();
    }
    const pausedReceipts=await checkPaused();
    // Reject and explicitly reopen one original receipt, without restaging or publication.
    const reopenEvent=events[0], reopenLabel=reopenEvent.name+'｜'+reopenEvent.city+'｜'+reopenEvent.start_date;
    await d.getByLabel('審核狀態').selectOption('paused');
    await d.getByRole('button',{name:reopenLabel,exact:true}).click();
    await d.getByLabel('確認退回，不公開').check();
    // Real rejected transaction commits, but the browser loses its receipt.
    // No stale action or automatic write retry may survive the failure.
    const rejectFault={action:'reject',drop:'receipt',writes:[],dropped:0};
    marketReviewFault=rejectFault;
    try{
     await d.getByRole('button',{name:'退回',exact:true}).click();
     await d.getByText(/請重新整理後核對各狀態，不要重送舊審核/).waitFor();
     assert.equal(rejectFault.dropped,1);assert.equal(rejectFault.writes.length,1);
     assert.equal(rejectFault.writes[0].body.reviewStatus,'rejected');
     assert.equal(await d.getByRole('button',{name:'退回',exact:true}).count(),0);
     await checkReceiptTransition(pausedReceipts,reopenEvent.name,'rejected',1);
     await d.getByLabel('審核狀態').selectOption('rejected');
     await d.getByRole('button',{name:reopenLabel,exact:true}).waitFor();
     assert.equal(rejectFault.writes.length,1);
    }finally{marketReviewFault=null;}
    await d.getByRole('button',{name:reopenLabel,exact:true}).click();
    assert.equal(await d.getByRole('button',{name:'核准上架'}).count(),0);
    await d.getByLabel('確認恢復原收件為待審').check();
    // Acknowledged reopen with a lost list read must also invalidate stale
    // actions, while keeping the known committed status distinct.
    const reopenFault={action:'reopen',drop:'readback',writes:[],dropped:0};
    marketReviewFault=reopenFault;
    try{
     await d.getByRole('button',{name:'恢復待審'}).click();
     await d.getByText('審核已儲存，但清單未讀取成功；請重新整理核對',{exact:true}).waitFor();
     assert.equal(reopenFault.dropped,1);assert.equal(reopenFault.writes.length,1);
     assert.equal(reopenFault.writes[0].body.reviewStatus,'pending');
     assert.equal(await d.getByLabel('審核狀態').inputValue(),'pending');
     assert.equal(await d.getByRole('button',{name:'恢復待審'}).count(),0);
     await checkReceiptTransition(pausedReceipts,reopenEvent.name,'pending',2);
     await d.getByRole('button',{name:'重新整理',exact:true}).click();
     await d.getByRole('button',{name:reopenLabel,exact:true}).waitFor();
     assert.equal(reopenFault.writes.length,1);
    }finally{marketReviewFault=null;}
    // Restore only through a fresh explicit review; verify original links survive.
    for(const e of events){
     await d.getByLabel('審核狀態').selectOption(e===reopenEvent?'pending':'paused');
     await d.getByRole('button',{name:e.name+'｜'+e.city+'｜'+e.start_date,exact:true}).click();
     assert.equal(await d.getByRole('link',{name:'開啟原報名網址核對'}).getAttribute('href'),e.application_url);
     assert.equal(await d.getByLabel('確認可公開此活動資訊').isChecked(),false);
     assert.equal(await d.getByLabel('已核對日期、地址與地圖座標').isChecked(),false);
     await d.getByLabel('確認可公開此活動資訊').check();
     await d.getByLabel('已核對原串文及報名網址').check();
     await d.getByLabel('緯度',{exact:true}).fill('24.1');
     await d.getByLabel('經度',{exact:true}).fill('120.6');
     await d.getByLabel('已核對日期、地址與地圖座標').check();
     await d.getByLabel('招募狀態',{exact:true}).selectOption('open');
     await d.getByRole('button',{name:'核准上架'}).click();
     await d.getByText('審核已儲存，請查看最新狀態',{exact:true}).waitFor();
    }
    await checkActive();
    // Restore the same final paused state for subsequent independent checks.
    for(const e of events){
     await d.getByLabel('審核狀態').selectOption('active');
     await d.getByRole('button',{name:e.name+'｜'+e.city+'｜'+e.start_date,exact:true}).click();
     await d.getByLabel('確認立即下架').check();
     await d.getByRole('button',{name:'暫停下架'}).click();
     await d.getByText('審核已儲存，請查看最新狀態',{exact:true}).waitFor();
    }
    await checkPaused();
    await d.getByRole('button',{name:'返回系統設定'}).click();
    await page.goto(origin+'/alliance/?view=all');
    await page.locator('#eventRange').selectOption('custom');
    await page.locator('#eventFrom').fill(events[0].start_date);
    await page.locator('#eventTo').fill(events[0].end_date);
    await page.locator('#eventGo').click();
    await page.locator('#eventCards').getByRole('heading',{name:existingMarketName,exact:true}).waitFor();
    for(const e of events)assert.equal(await page.locator('#eventCards').getByRole('heading',{name:e.name,exact:true}).count(),0);
    await noPrivate();
    assert.deepEqual(errors,[]);
   },
   async manualReview({auth,platformAuth,source,events,ownSession,checkOwn,interactive=false,reviewStoreName,checkReviewFresh,checkImportFresh,photoSample}){
    manualOwnSession=ownSession;
    // A fresh manual CSV and a deliberately existing Excel record make the
    // preview/import/repeat workflow usable without preparing a real roster.
    const reviewCsv=Buffer.from('\uFEFF店名,縣市,地址,Email,合作方式,寄賣報名連結\r\n隔離驗收匯入甲,台中市,測試地址甲,review-import-a@example.invalid,寄賣,https://example.invalid/review-import-a\r\n隔離驗收匯入乙,高雄市,測試地址乙,review-import-b@example.invalid,格位出租,\r\n隔離驗收缺地址,澎湖縣,,,,\r\n');
    const samples=[
     {id:'download-csv',name:'2BL-review-fresh.csv',type:'text/csv',bytes:Array.from(reviewCsv),preview:'可匯入 2 筆，需修正 1 筆。尚未儲存。'},
     {id:'download-xlsx',name:'2BL-review-existing.xlsx',type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes:Array.from(xlsxFixture),preview:'可匯入 1 筆，需修正 1 筆。尚未儲存。'},
     {id:'download-offer-xlsx',name:'2BL-review-full-offers.xlsx',type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes:Array.from(fullOfferXlsx({manual:true})),preview:'可匯入 1 筆，需修正 1 筆。尚未儲存。'}
    ];
    await checkImportFresh();
    // The launcher provides the actual checked-out or packaged feature SHA.
    // A headless CI run uses the immutable checkout SHA. No identity is invented.
    const feature=interactive?process.env.POSTGREST_REVIEW_FEATURE:process.env.GITHUB_SHA;
    if(interactive||process.env.CI==='true')assert.match(feature??'',/^[a-f0-9]{40}$/);
    const reviewVersion={feature:feature??null,workerMain:'a891b462b60335f22b1699e5a1c9ffe6a2bdeb3c',staticMain:reviewedIntegratedMain};
    const reviewMinutes=45;
    await page.goto(origin+'/alliance/ci-admin.html');
    await page.evaluate(({auth,platformAuth,source,events,ownSession,reviewStoreName,samples,photoSample,reviewVersion,reviewMinutes})=>{
     document.title='2BL 隔離驗收｜非正式網站';
     document.body.innerHTML='<main style="padding:16px;font:16px system-ui;line-height:1.6"><h1>2BL 隔離驗收</h1><p>只操作一次性測試資料。網址僅在這個隔離瀏覽器內攔截，不是正式網站；驗證、AI、圖磚、登入及社群帳號使用測試替身，不會發文或付款。請勿輸入真實個資。</p><p><a href="/alliance/?view=all" target="_blank" rel="noopener">開啟共同地圖（新分頁）</a></p><p><a href="/alliance/apply.html" target="_blank" rel="noopener">開啟店家招募（新分頁）</a></p><p><button id="store">店家管理</button> <button id="market">月串市集管理</button></p><p><button id="social">社群素材與審核排程（測試總管）</button></p><h2>批次匯入驗收</h2><p>先下載測試名單，再由「店家管理」選擇檔案。CSV 有 2 筆新店及 1 筆缺地址，Excel 有 1 筆既有店及 1 筆需修正；重複匯入不應新增。未確認不會收件。</p><p><a id="download-csv">下載測試 CSV</a>　<a id="download-xlsx">下載測試 Excel</a></p><p><a id="download-offer-xlsx">下載完整合作優惠 Excel（1 筆新店、1 筆錯誤）</a></p><p>完整優惠範例：匯入「隔離驗收完整優惠店」，預覽展開核對寄賣與格位條件；確認收件後重匯不得新增。核對原寄賣網址 https://example.invalid/review-offer-original，填座標（24.1、120.6）、記錄公開同意並核准。地圖應顯示兩個月租金折抵100元及公開說明，不得顯示 PRIVATE REVIEW OFFER；再暫停下架。限一次為註記，沒有核銷。</p><h2>照片入庫與公開驗收</h2><p><a id="download-photo">下載合成 WebP 測試照片</a>（非真實店家照片）。先從招募表選取合成照片並送出虛構店家，至待審店家查看招募附檔，選用申請附檔入庫（或手動選檔），填備註及確認私人入庫、預覽、逐張授權、核對寄賣連結、填座標並核准；到地圖確認照片及原寄賣連結，再撤回照片授權確認照片消失但原連結保留，最後暫停下架。</p><h2>月串測試原文</h2><p>請使用下列原始網址與兩段範例；AI 測試替身僅識別這些原文，整理後可人工修改。</p><p><button id="copy-source">複製月串來源網址</button> <button id="copy-text">複製兩段測試原文</button> <button id="copy-first">複製第 1 段</button> <button id="copy-second">複製第 2 段</button></p><p id="copy-status" role="status"></p><pre id="sample" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre><h2>社群排程驗收</h2><p id="social-sample"></p><h2>自家場次定位範例</h2><p id="own-sample"></p><p id="err" role="status"></p><p>關閉此驗收分頁即結束，測試資料由啟動器清除。</p></main>';
     const versionLine=document.createElement('p');versionLine.id='review-version';versionLine.style.overflowWrap='anywhere';versionLine.textContent='驗收版本：'+(reviewVersion.feature??'未識別本機版本')+'｜前台基準：'+reviewVersion.staticMain;document.querySelector('main h1').after(versionLine);
     const timeLine=document.createElement('p');timeLine.id='review-time';timeLine.setAttribute('role','status');timeLine.textContent='前置檢查中；完成後提供 '+reviewMinutes+' 分鐘人工操作時間。';versionLine.after(timeLine);
     // Manual observations are never pre-checked by CI and never grant deployment.
     const checklist=document.createElement('details');
     checklist.id='review-checklist';
     const summary=document.createElement('summary');summary.textContent='人工驗收紀錄（逐項確認／下載）';checklist.append(summary);
     const explanation=document.createElement('p');explanation.textContent='實際操作後才選擇結果。此紀錄僅保存在本頁，不是 CI 證明，不含真實資料，不代表正式上線授權。';checklist.append(explanation);
     const checks=[
      ['intake','招募送件 → 待審收件及重送去重'],
      ['store','店家審核 → 地圖上架／暫停下架／原寄賣連結'],
      ['photo','招募附檔 → 私人入庫 → 授權 → 撤回'],
      ['import','CSV／Excel 預覽、錯列、確認及重匯去重'],
      ['own','自家場次定位與原報名連結'],
      ['market','整月貼上／AI 或人工草稿 → 待審 → 外部原網址與日期篩選'],
      ['social','社群素材複製、草稿、審核及隔離排程'],
      ['privacy','公開資料隔離及禁止真實外連']
     ];
     const status=document.createElement('p');status.id='review-check-status';status.setAttribute('role','status');
     const inputs=new Map();
     const update=()=>{status.textContent='人工確認 '+[...inputs.values()].filter(s=>s.value==='pass').length+'／'+checks.length+' 項；未確認不計入通過。';};
     for(const [id,title] of checks){
      const row=document.createElement('p'), label=document.createElement('label'), select=document.createElement('select');
      select.id='review-check-'+id;label.htmlFor=select.id;label.textContent=title+'： ';
      for(const [value,text] of [['pending','未操作'],['pass','人工確認通過'],['fail','發現問題']]){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}
      select.addEventListener('change',update);inputs.set(id,select);row.append(label,select);checklist.append(row);
     }
     checklist.append(status);update();
     const exportButton=document.createElement('button');exportButton.type='button';exportButton.textContent='下載人工驗收紀錄';
     exportButton.onclick=()=>{
      const report={schema:'2bl-manual-isolated-review-v2',environment:'synthetic-only-not-deployable',version:reviewVersion,recordedAt:new Date().toISOString(),observations:checks.map(([id,title])=>({id,title,result:inputs.get(id).value}))};
      const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='2BL-manual-isolated-review.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
     };
     checklist.append(exportButton);
     document.querySelector('main').insertBefore(checklist,document.querySelector('main h2'));
     const sampleText=events.map(e=>e.evidence).join('\n\n');
     document.querySelector('#sample').textContent=[source,sampleText].join('\n\n');
     document.querySelector('#social-sample').textContent='開啟社群素材與審核排程，選擇合作中店家「'+reviewStoreName+'」。此店家已有測試授權封面，尚未建立草稿，可實際複製文案、儲存、審核及建立隔離排程；不會發布。';
     const photoLink=document.querySelector('#download-photo');
     photoLink.download='2BL-review-photo.webp';
     photoLink.href=URL.createObjectURL(new Blob([new Uint8Array(photoSample)],{type:'image/webp'}));
     for(const sample of samples){
      const link=document.querySelector('#'+sample.id);
      link.download=sample.name;
      link.href=URL.createObjectURL(new Blob([new Uint8Array(sample.bytes)],{type:sample.type}));
     }
     for(const [id,value] of [['copy-source',source],['copy-text',sampleText],['copy-first',events[0].evidence],['copy-second',events[1].evidence]]){
      document.querySelector('#'+id).onclick=async()=>{
       try{await navigator.clipboard.writeText(value);document.querySelector('#copy-status').textContent='已複製。';}
       catch{document.querySelector('#copy-status').textContent='無法自動複製，請手動選取下方原文。';}
      };
     }
     document.querySelector('#own-sample').textContent=ownSession.name+'｜'+ownSession.id+'｜'+ownSession.from+' 至 '+ownSession.to+'。測試縣市：台中市；地址：隔離驗收地址；座標 24.1、120.6。只修改地圖定位。地圖的兔彼樂活動詳情可在此隔離瀏覽器中實際開啟並查看；僅限這筆合成場次，不可登入、報名或付款。外部報名網址僅核對，不外連。';
     const session=a=>()=>({tenantId:'tuibile',email:a.email,token:a.token});
     const store=async a=>(await import('/alliance/admin/admin-host.mjs')).openStoreAdminDialog({getSession:session(a)});
     const market=async()=>(await import('/alliance/market-intel/admin-host.mjs')).openMarketAdminDialog({getSession:session(auth),getSessions:async()=>[{id:ownSession.id,name:ownSession.name}]});
     for(const [id,action] of [['store',()=>store(auth)],['market',market],['social',()=>store(platformAuth)]]){
      document.querySelector('#'+id).onclick=()=>Promise.resolve().then(action).catch(()=>{document.querySelector('#err').textContent='無法開啟驗收模組，請重新啟動隔離環境。';});
     }
    },{auth,platformAuth,source,events,ownSession,reviewStoreName,samples,photoSample:Array.from(photoSample),reviewVersion,reviewMinutes});
    await page.getByRole('heading',{name:'2BL 隔離驗收'}).waitFor();
    await page.locator('#review-checklist summary').click();
    const reviewSelect=page.locator('#review-checklist select');
    assert.equal(await reviewSelect.count(),8);
    assert.deepEqual(await reviewSelect.evaluateAll(nodes=>nodes.map(n=>n.value)),Array(8).fill('pending'));
    await page.locator('#review-check-intake').selectOption('pass');
    await page.locator('#review-check-photo').selectOption('fail');
    await page.getByText('人工確認 1／8 項；未確認不計入通過。',{exact:true}).waitFor();
    const recordDownload=page.waitForEvent('download');
    await page.getByRole('button',{name:'下載人工驗收紀錄'}).click();
    const recordFile=await recordDownload;
    assert.equal(recordFile.suggestedFilename(),'2BL-manual-isolated-review.json');
    const record=JSON.parse(await readFile(await recordFile.path(),'utf8'));
    assert.deepEqual(Object.keys(record).sort(),['environment','observations','recordedAt','schema','version']);
    assert.equal(record.schema,'2bl-manual-isolated-review-v2');
    assert.deepEqual(record.version,reviewVersion);
    assert.ok((await page.locator('#review-version').innerText()).includes(reviewVersion.feature??'未識別本機版本'));
    assert.equal(record.environment,'synthetic-only-not-deployable');
    assert.equal(record.observations.length,8);
    assert.equal(record.observations.find(x=>x.id==='intake').result,'pass');
    assert.equal(record.observations.find(x=>x.id==='photo').result,'fail');
    assert.equal(record.observations.filter(x=>x.result==='pending').length,6);
    // Leave the actual user with a fresh, unassessed checklist.
    await page.locator('#review-check-intake').selectOption('pending');
    await page.locator('#review-check-photo').selectOption('pending');
    await page.getByText('人工確認 0／8 項；未確認不計入通過。',{exact:true}).waitFor();
    await page.locator('#review-checklist summary').click();
    await page.getByRole('button',{name:'複製月串來源網址'}).click();
    await page.getByText('已複製。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),source);
    await page.getByRole('button',{name:'複製兩段測試原文'}).click();
    await page.waitForFunction(async expected=>await navigator.clipboard.readText()===expected,events.map(e=>e.evidence).join('\n\n'));
    for(const [i,label] of ['複製第 1 段','複製第 2 段'].entries()){
     await page.getByRole('button',{name:label,exact:true}).click();
     await page.waitForFunction(async expected=>await navigator.clipboard.readText()===expected,events[i].evidence);
    }
    // Download the exact files offered to the user, then preview them through
    // the real importer. Do not confirm: preserve both fresh CSV rows for manual review.
    const photoDownload=page.waitForEvent('download');
    await page.locator('#download-photo').click();
    const downloadedPhoto=await photoDownload;
    assert.equal(downloadedPhoto.suggestedFilename(),'2BL-review-photo.webp');
    assert.deepEqual(await readFile(await downloadedPhoto.path()),Buffer.from(photoSample));
    await downloadedPhoto.delete();
    const downloaded=[];
    for(const sample of samples){
     const pending=page.waitForEvent('download');
     await page.locator('#'+sample.id).click();
     const download=await pending;
     assert.equal(download.suggestedFilename(),sample.name);
     const bytes=await readFile(await download.path());
     assert.deepEqual(bytes,Buffer.from(sample.bytes));
     downloaded.push({...sample,bytes});
     await download.delete();
    }
    // Smoke-test the same manual launcher in regular CI, including popup interception.
    await page.getByRole('button',{name:'店家管理',exact:true}).click();
    const importDialog=page.getByRole('dialog',{name:'友善店家管理'});
    await importDialog.waitFor();
    const expectedNames=['隔離驗收匯入甲','Excel 紙品店','隔離驗收完整優惠店'];
    for(const [i,sample] of downloaded.entries()){
     await importDialog.locator('#store-file').setInputFiles({name:sample.name,mimeType:sample.type,buffer:sample.bytes});
     // Two XLSX files have identical counts. Wait for the new file's unique
     // preview row, not the previous file's unchanged status text.
     await importDialog.locator('#import-preview').getByText(expectedNames[i],{exact:false}).waitFor();
     await importDialog.getByText(sample.preview,{exact:true}).waitFor();
     assert.equal(await importDialog.getByRole('button',{name:'確認匯入'}).isEnabled(),true,sample.name);
     if(i===2){
      await importDialog.locator('#import-preview').getByText('商品寄賣｜合作條件預覽',{exact:true}).click();
      await importDialog.locator('#import-preview').getByText('團友優惠：兩個月租金折抵100元',{exact:true}).waitFor();
     }
     await checkImportFresh();
    }
    // Exercise expanded manual intake against the real owner RPC and read
    // the actual pending detail. This fixture is distinct from user CSV samples.
    const manual=importDialog.locator('#manual-form');
    await manual.locator('[name=name]').fill('隔離驗收手動完整店家');
    await manual.locator('[name=city]').selectOption('臺中市');
    await manual.locator('[name=address]').fill('隔離手動測試地址');
    await manual.getByText('補充店家資料與合作方式（選填）',{exact:true}).click();
    await manual.locator('[name=hours]').fill('10:00–18:00');
    await manual.locator('[name=store_type]').fill('選物店');
    await manual.locator('[name=description]').fill('合成公開店家介紹');
    await manual.locator('[name=website]').fill('https://example.invalid/manual-site');
    await manual.locator('[name=venue_photo_url]').fill('https://example.invalid/private-manual-venue-photo');
    await manual.locator('[name=owner_name]').fill('合成負責人');
    await manual.locator('[name=email]').fill('manual@example.invalid');
    await manual.locator('[name=phone]').fill('0900000000');
    await manual.locator('[name=line_id]').fill('fixture-manual-line');
    await manual.locator('[name=categories]').fill('紙品、手作');
    await manual.locator('[name=private_terms]').fill('PRIVATE MANUAL TERMS');
    await manual.locator('[name=kinds][value=popup]').check();
    await manual.locator('[name=consignment_url]').fill('https://example.invalid/manual-form');
    let releaseLoss;
    const loss={gate:new Promise(resolve=>{releaseLoss=resolve;}),first:null};
    manualResponseLoss=loss;
    try{
     await manual.getByRole('button',{name:'新增為待審店家'}).click();
     await manual.getByText('正在儲存店家資料…',{exact:true}).waitFor();
     assert.equal(await manual.locator('[name=name]').isDisabled(),true);
     assert.equal(await manual.locator('[name=private_terms]').isDisabled(),true);
     assert.equal(await manual.locator('[name=kinds][value=popup]').isDisabled(),true);
     assert.equal(await manual.locator('[name=city]').isDisabled(),true);
    }finally{releaseLoss();}
    await manual.getByText('連線未完成，請再試一次',{exact:true}).waitFor();
    assert.equal(loss.first?.status,200);
    assert.deepEqual(loss.first?.body?.rows,[{row:1,outcome:'added'}]);
    assert.equal(await manual.locator('[name=name]').inputValue(),'隔離驗收手動完整店家');
    assert.equal(await manual.locator('[name=private_terms]').inputValue(),'PRIVATE MANUAL TERMS');
    assert.equal(await manual.locator('[name=kinds][value=popup]').isChecked(),true);
    assert.equal(await manual.locator('[name=name]').isEnabled(),true);
    const retry=page.waitForRequest(req=>req.method()==='POST'&&new URL(req.url()).pathname==='/friendly-alliance/admin'&&req.postDataJSON()?.action==='addFriendlyStoreRows');
    await manual.getByRole('button',{name:'新增為待審店家'}).click();
    assert.equal((await retry).postDataJSON().payload.rows[0].request_id,loss.first.requestId);
    await manual.getByText('已處理。',{exact:true}).waitFor();
    const manualRow=importDialog.getByRole('button',{name:'隔離驗收手動完整店家｜臺中市',exact:true});
    await manualRow.waitFor();
    assert.equal(await manualRow.count(),1);
    await manualRow.click();
    const manualDetail=importDialog.locator('#store-detail');
    await manualDetail.getByText('店家類型：選物店',{exact:true}).waitFor();
    // PostgreSQL intake normalizes and sorts categories. Assert the exact
    // membership of the displayed field, independent of database collation.
    const categoryText=await manualDetail.getByText(/^適合商品類別：/).innerText();
    assert.deepEqual(categoryText.slice('適合商品類別：'.length).split('、').sort(),['紙品','手作'].sort());
    assert.equal(await manualDetail.getByRole('link',{name:'開啟官網或社群核對'}).getAttribute('href'),'https://example.invalid/manual-site');
    assert.equal(await manualDetail.getByRole('link',{name:'開啟店家提供的場地照片'}).getAttribute('href'),'https://example.invalid/private-manual-venue-photo');
    assert.equal(await manualDetail.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),'https://example.invalid/manual-form');
    for(const value of ['10:00–18:00','合成公開店家介紹','合成負責人','0900000000','manual@example.invalid','fixture-manual-line','PRIVATE MANUAL TERMS','商品寄賣','快閃活動']){
     assert.ok((await manualDetail.innerText()).includes(value),'missing manual intake field '+value);
    }
    await manualDetail.getByText('待審核｜未記錄公開同意',{exact:true}).waitFor();
    await manualDetail.getByText('更正私人聯絡資料',{exact:true}).click();
    await manualDetail.getByLabel('更正私人電話').fill('0911111111');
    await manualDetail.getByLabel('更正私人電子郵件').fill('corrected-manual@example.invalid');
    await manualDetail.getByLabel('更正私人場地照片連結').fill('https://example.invalid/revised-private-venue');
    await manualDetail.getByLabel('同意來源或審核備註').fill('Synthetic private correction');
    await manualDetail.getByLabel('確認私人聯絡資料更正').check();
    await manualDetail.getByRole('button',{name:'儲存私人聯絡資料更正'}).click();
    await manualDetail.getByText(/0911111111.*corrected-manual@example.invalid/).waitFor();
    assert.equal(await manualDetail.getByRole('link',{name:'開啟店家提供的場地照片'}).getAttribute('href'),'https://example.invalid/revised-private-venue');
    assert.equal(await manualDetail.getByRole('link',{name:'開啟店家自有表單核對'}).getAttribute('href'),'https://example.invalid/manual-form');
    assert.ok((await manualDetail.innerText()).includes('PRIVATE MANUAL TERMS'));
    await manualDetail.getByText('待審核｜未記錄公開同意',{exact:true}).waitFor();
    // A populated unsupported column must not be silently discarded or submitted.
    await importDialog.locator('#store-file').setInputFiles({name:'unsupported.csv',mimeType:'text/csv',buffer:Buffer.from('店名,縣市,地址,團友優惠\n隔離驗收不支援欄位,臺中市,測試地址,首月優惠\n')});
    await importDialog.getByText('可匯入 0 筆，需修正 1 筆。尚未儲存。',{exact:true}).waitFor();
    await importDialog.getByText(/不支援的欄位：團友優惠/).waitFor();
    assert.equal(await importDialog.getByRole('button',{name:'確認匯入'}).isEnabled(),false);
    // Distinct CSV fixture tests real persistence without consuming the user's sample rows.
    await importDialog.locator('#store-file').setInputFiles({name:'private-photo.csv',mimeType:'text/csv',buffer:Buffer.from('店名,縣市,地址,場地照片連結\n隔離驗收照片匯入店,臺中市,照片測試地址,https://example.invalid/private-csv-venue-photo\n隔離驗收錯誤照片店,臺中市,錯誤照片地址,http://example.invalid/invalid-photo\n')});
    await importDialog.getByText('可匯入 1 筆，需修正 1 筆。尚未儲存。',{exact:true}).waitFor();
    await importDialog.getByRole('button',{name:'確認匯入'}).click();
    await importDialog.getByRole('button',{name:'隔離驗收照片匯入店｜臺中市',exact:true}).click();
    const importedPhoto=importDialog.locator('#store-detail');
    await importedPhoto.getByText('待審核｜未記錄公開同意',{exact:true}).waitFor();
    assert.equal(await importedPhoto.getByRole('link',{name:'開啟店家提供的場地照片'}).getAttribute('href'),'https://example.invalid/private-csv-venue-photo');
    assert.equal(await importDialog.getByRole('button',{name:'隔離驗收錯誤照片店｜臺中市',exact:true}).count(),0);
    await checkImportFresh();
    await page.getByRole('button',{name:'返回系統設定'}).click();
    await page.getByRole('button',{name:'月串市集管理'}).click();
    const openOwn=async()=>{
     const d=page.getByRole('dialog',{name:'全台市集情報管理'});
     await d.waitFor();
     await d.getByRole('button',{name:'載入自家場次清單'}).click();
     await d.getByRole('option',{name:ownSession.name+'｜'+ownSession.id,exact:true}).waitFor({state:'attached'});
     await d.getByLabel('自家場次清單').selectOption(ownSession.id);
     await d.getByRole('button',{name:'讀取自家場次定位'}).click();
     await d.getByText('已讀取場次最新定位',{exact:true}).waitFor();
     return d;
    };
    let own=await openOwn();
    await own.getByText('尚未設定定位',{exact:true}).waitFor();
    await own.getByLabel('自家場次縣市').selectOption('台中市');
    await own.getByLabel('自家場次公開地址').fill('隔離驗收地址');
    await own.getByLabel('自家場次緯度').fill('24.1');
    await own.getByLabel('自家場次經度').fill('120.6');
    await own.getByLabel('已核對原場地及地址座標，同意公開').check();
    await own.getByRole('button',{name:'核對並啟用定位'}).click();
    await own.getByText('定位已啟用（實際顯示仍依日期篩選）',{exact:true}).waitFor();
    await checkOwn(true);
    await own.getByRole('button',{name:'返回系統設定'}).click();
    async function checkMap(visible){
     const opened=page.context().waitForEvent('page');
     await page.getByRole('link',{name:'開啟共同地圖（新分頁）'}).click();
     const map=await opened;
     try{
      await map.getByRole('heading',{name:'Test Store',exact:true}).waitFor();
      await map.locator('#eventRange').selectOption('custom');
      await map.locator('#eventFrom').fill(ownSession.from);
      await map.locator('#eventTo').fill(ownSession.to);
      const response=map.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/market-intel/own-public'&&u.searchParams.get('kind')==='custom'&&u.searchParams.get('from')===ownSession.from&&u.searchParams.get('to')===ownSession.to;});
      await map.locator('#eventGo').click();
      assert.equal((await response).status(),200);
      await map.locator('#eventMessage').filter({hasText:/^顯示 \d+ 場市集|^此日期區間目前沒有公開市集/}).waitFor();
      const card=map.locator('#event-own-'+ownSession.id);
      if(visible){
       await card.waitFor();
       const originalLink=card.getByRole('link',{name:'兔彼樂活動詳情'});
       assert.equal(await originalLink.getAttribute('href'),origin+'/?tenant=tuibile&page=session&ses='+ownSession.id);
       // Exercise the actual manual-review browser routing, not the separate
       // page-specific automated detail test. The map link must be clickable.
       const detailResponse=map.waitForResponse(r=>{const u=new URL(r.url());return u.origin===api&&u.pathname==='/'&&u.searchParams.get('action')==='getSession'&&u.searchParams.get('id')===ownSession.id;});
       await originalLink.click();
       const detail=await detailResponse;
       assert.equal(detail.status(),200);
       const body=await detail.json();
       assert.equal(body.id,ownSession.id);
       assert.equal(body.name,ownSession.name);
       assert.doesNotMatch(JSON.stringify(body),/PRIVATE REVIEW OWN NOTE/);
       await map.waitForFunction(name=>document.getElementById('formBackTitle')?.textContent===name,ownSession.name);
       await map.locator('#startSessionRegistrationBtn').waitFor();
       assert.equal(await map.evaluate(()=>TENANT_ID),'tuibile');
       await checkOwn(true);
      }else assert.equal(await card.count(),0);
      assert.doesNotMatch(await map.locator('body').innerText(),/PRIVATE REVIEW OWN NOTE/);
     }finally{await map.close();}
    }
    await checkMap(true);
    await page.getByRole('button',{name:'月串市集管理'}).click();
    own=await openOwn();
    await own.getByText('定位已啟用（實際顯示仍依日期篩選）',{exact:true}).waitFor();
    await own.getByLabel('確認暫停自家活動地圖定位').check();
    await own.getByRole('button',{name:'暫停自家活動定位'}).click();
    await own.getByText('定位已停用，須重新核對',{exact:true}).waitFor();
    await checkOwn(false);
    await own.getByRole('button',{name:'返回系統設定'}).click();
    await checkMap(false);
    await page.getByRole('button',{name:'社群素材與審核排程（測試總管）'}).click();
    const social=page.getByRole('dialog',{name:'友善店家管理'});
    await social.waitFor();
    await social.getByLabel('顯示狀態').selectOption('active');
    await social.getByRole('button',{name:new RegExp('^'+reviewStoreName+'｜')}).click();
    await social.getByRole('button',{name:'預覽社群宣傳素材'}).click();
    await social.getByLabel('社群宣傳文案預覽').waitFor();
    await social.getByRole('button',{name:'儲存待審草稿（不排程）'}).waitFor();
    // The store admin mounts inside an open shadow root: document.images
    // cannot see this image. Decode the actual scoped element (no route bypass).
    const reviewCover=social.getByAltText('已授權封面預覽');
    await reviewCover.waitFor();
    assert.equal(await reviewCover.getAttribute('src'),api+'/friendly-alliance/photo/'+coverIds[1]);
    const decoded=await reviewCover.evaluate(async img=>{await img.decode();return {width:img.naturalWidth,height:img.naturalHeight,complete:img.complete};});
    assert.equal(decoded.width,12,'review cover must decode the real gateway WebP');
    assert.ok(decoded.height>0&&decoded.complete,'review cover must be fully loaded');
    await social.getByRole('button',{name:'複製社群文案'}).click();
    await social.getByText('已複製文案，尚未發布。',{exact:true}).waitFor();
    await checkReviewFresh();
    await social.getByRole('button',{name:'返回系統設定'}).click();
    const blocked=await page.context().newPage();
    try{
     await assert.rejects(blocked.goto('https://example.invalid/blocked-review-link'));
     await assert.rejects(blocked.goto(origin+'/?tenant=tuibile&page=session&ses=unknown-session'));
    }finally{await blocked.close();}
    const opened=page.context().waitForEvent('page');
    await page.getByRole('link',{name:'開啟共同地圖（新分頁）'}).click();
    const mapPage=await opened;
    try{await mapPage.getByRole('heading',{name:'Test Store',exact:true}).waitFor();}finally{await mapPage.close();}
    assert.deepEqual(errors,[]);
    const deadline=Date.now()+reviewMinutes*60*1000;
    await page.evaluate(({deadline})=>{
     const line=document.querySelector('#review-time');
     const tick=()=>{const remaining=Math.max(0,Math.ceil((deadline-Date.now())/1000));line.textContent='前置檢查完成｜剩餘 '+Math.floor(remaining/60)+' 分 '+String(remaining%60).padStart(2,'0')+' 秒。請在到期前下載驗收紀錄；到期將清除測試環境。';};tick();setInterval(tick,1000);
    },{deadline});
    await page.getByText(/前置檢查完成｜剩餘/).waitFor();
     if(interactive&&process.env.POSTGREST_REVIEW_SMOKE==='1'){
      // Run the actual headed launcher to completion in a disposable CI display.
      const screenshot=process.env.POSTGREST_REVIEW_SCREENSHOT;
      if(screenshot)await page.screenshot({path:screenshot,fullPage:true});
      await page.close();
      assert.ok(page.isClosed());
      console.log('2BL headed local review smoke: menu and new-tab checks passed; review tab closed.');
      return;
     }
     if(interactive){
      console.log('2BL local review open: use the isolated browser only; close the review tab to finish ('+reviewMinutes+'-minute limit).');
     try{await page.waitForEvent('close',{timeout:Math.max(1,deadline-Date.now())});}catch(error){if(error.name!=='TimeoutError')throw error;}
    }
   },
   async close(){try{await browser.close();}finally{await rm(dir,{recursive:true,force:true});}}
  };
 }catch(error){try{await browser?.close();}finally{await rm(dir,{recursive:true,force:true});}throw error;}
}
