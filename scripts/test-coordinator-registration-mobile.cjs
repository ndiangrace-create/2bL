// Optional browser QA: use the existing playwright and an installed Chromium.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const{chromium}=require('playwright');
const html=fs.readFileSync(path.join(__dirname,'../admin.html'),'utf8');
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return html.slice(i,j)};
const script=[
 cut('function safe(', '\nfunction ',),
 cut('function attr(', '\nfunction '),
 cut('function registrationFormJson(', '\nfunction '),
 cut('function registrationAnswers(reg)', '\nfunction '),
 cut('function syncPanelNav(', '\nfunction isRefundLikeText('),
 cut('async function renderSessionCoordinator(', 'function openAddStaffForm('),
].join('\n');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined,headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const css=Array.from(html.matchAll(/<style[^>]*>([^]*?)<\/style>/g),m=>m[0]).join('');
 await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">'+css+'<main id="adminPage"></main><div id="panel" class="panel"><div id="panelTitle"></div><div id="panelSub"></div><div id="panelBody"></div><div class="panel-bottom"><button onclick="panelBack()">返回</button></div></div>');
 await page.addScriptTag({content:`
 const $=id=>document.getElementById(id);
 const AdminState={panelStack:[]};
 const saveAdminPageState=()=>{},logout=()=>{},toast=()=>{},sessionName=s=>s.name,adminSessionDays=()=>[];
 let canReview=true,detailSupported=true,status='待審核';const requests=[];
 const session={id:'IDOL',name:'IDOL 測試場',location:'站前廣場',checkinEnabled:true};
 const api=async b=>b.action==='sessionCoordinatorSessions'?{sessions:[session],canReview,canReadRegistrationDetail:detailSupported,presentationSessionId:'IDOL'}:{session,rows:[{id:'R1',brand:'測試品牌',name:'測試姓名',products:'測試商品',category:'文創',status,days:[{date:'2027-03-06'}]}]};
 const apiPost=async b=>{requests.push(b);if(b.probe)return {supported:detailSupported};if(b.action==='sessionCoordinatorReview'){status=b.status;return {success:true}}if(b.action==='sessionCoordinatorRegistrationPhoto')return {link:'https://example.invalid/a'};return {detail:{id:'R1',brand:'測試品牌',name:'測試姓名',products:'測試商品',email:'vendor@example.invalid',phone:'0900000000',selectedDates:['2027-03-06'],equipmentText:'桌子 ×2',reviewStatus:status,paymentStatus:'未繳費',customFields:[{label:'攤位寬度',value:'2 公尺'},{key:'stallDisplayPhoto',kind:'stall_display_photo_v1',label:'陳列照',value:'照片'},{key:'registrationProductPhoto',kind:'registration_product_photo_v1',label:'商品照',value:'javascript:alert(1)'}]}}};
 `+script});
 await page.evaluate(()=>renderSessionCoordinator());
 assert.equal(await page.getByText('vendor@example.invalid').count(),0);
 await page.getByRole('button',{name:'查看完整報名'}).click();
 await page.getByText('vendor@example.invalid').waitFor();
 for (const text of ['0900000000','測試商品','2027-03-06','桌子 ×2','2 公尺'])assert.ok(await page.locator('#panelBody').getByText(text,{exact:true}).isVisible(),text);
 assert.equal(await page.locator('#panelBody a[href^="javascript:"]').count(),0);
 await page.locator('#panelBody').getByRole('button',{name:'查看照片',exact:true}).click();
 await page.getByRole('link',{name:'開啟攤商提供的照片／相簿'}).waitFor();
 await page.locator('#panelBody').getByRole('button',{name:'返回本場名單',exact:true}).click();
 assert.equal(await page.locator('#panelBody').textContent(),'');
 assert.ok(await page.getByRole('button',{name:'查看完整報名'}).isVisible());
 await page.getByRole('button',{name:'查看完整報名'}).click();
 await page.locator('#panelBody').getByRole('button',{name:'錄取',exact:true}).click();
 await page.getByRole('button',{name:'2027-03-06 報到'}).waitFor();
 assert.ok(await page.getByRole('button',{name:'編輯這場公開文案'}).isVisible());
 await page.getByRole('button',{name:'查看完整報名'}).click();
 await page.locator('#panelBody').getByText('已錄取',{exact:true}).waitFor();
 await page.goBack();
 assert.equal(await page.locator('#panelBody').textContent(),'');
 await page.evaluate(()=>{canReview=false;return renderSessionCoordinator()});
 assert.equal(await page.getByRole('button',{name:'查看完整報名'}).count(),0);
 assert.ok(await page.getByRole('button',{name:'2027-03-06 報到'}).isVisible());
 await page.evaluate(()=>{canReview=true;detailSupported=false;return renderSessionCoordinator()});
 assert.equal(await page.getByRole('button',{name:'查看完整報名'}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS 390px mobile roster → details → photo → back → same-card review → fresh readback; retains check-in and public-text access.');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
