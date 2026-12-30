const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path');
const dir=__dirname;
const rows=[1,2,3].map(n=>({slot_no:n,label:n===2?'幻日祭':'原版'+n,title:'標題'+n,version:'V'+n,content:'原始正文'+n,persisted:true,dynamicTemplates:true}));
const original=structuredClone(rows);
(async()=>{
 const context={Map,Number,String,Object,Array,verifyStaff:async(e,email)=>email==='admin',dbGet:async()=>rows,dbRpc:async(e,f,data)=>{if(rows.some(r=>r.version===data.p_version))throw Error('conflict');const slot=rows.length+1;rows.push({slot_no:slot,label:data.p_label,title:data.p_title,version:data.p_version,content:data.p_content,persisted:true,dynamicTemplates:true});return {ok:true,slot_no:slot}},genId:()=> 'synthetic-id',jsonOk:x=>x,jsonErr:(error,status)=>({error,status})};
 vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(dir,'handlers.js'),'utf8'),context);
 assert.equal((await context.hCreateAgreementTemplate({AGREEMENT_TEMPLATE_V2_ENABLED:'true'},{email:'visitor'})).status,403);
 assert.equal((await context.hCreateAgreementTemplate({},{email:'admin'})).status,503);
 for(let i=4;i<=24;i++){const x=await context.hCreateAgreementTemplate({AGREEMENT_TEMPLATE_V2_ENABLED:'true'},{email:'admin',_tenantId:'mock',label:'新增'+i,title:'標題'+i,version:'V'+i,content:'新正文'+i});assert.equal(x.slot_no,i);}
 assert.deepEqual(rows.slice(0,3),original);
 assert.equal((await context.hCreateAgreementTemplate({AGREEMENT_TEMPLATE_V2_ENABLED:'true'},{email:'admin',label:'衝突',title:'新標題',version:'V2',content:'不應寫入'})).status,409);
 assert.equal((await context.hGetAgreementTemplate({AGREEMENT_TEMPLATE_V2_ENABLED:'true'},{_tenantId:'mock'})).error,'無權限');
 const got=await context.hGetAgreementTemplate({AGREEMENT_TEMPLATE_V2_ENABLED:'true'},{_tenantId:'mock',email:'admin'});
 assert.equal(got.length,24);assert.equal(got[1].content,original[1].content);assert.equal(got[23].slot_no,24);
 console.log('PASS handler: 24 independent slots, original 1–3 unchanged, role/flag and duplicate guards');
 const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),bin=require(process.env.CHROMIUM_MODULE||'@sparticuz/chromium');
 const b=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true});
 const page=await b.newPage({viewport:{width:390,height:844},hasTouch:true});
 await page.route('https://fixture.invalid/**',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><dialog open id="panel" class="show"><h2 id="panelTitle"></h2><div id="panelBody"></div></dialog>'}));
 await page.goto('https://fixture.invalid/');
 await page.evaluate((seed)=>{window.$=id=>document.getElementById(id);window.rows=seed;window.openPanel=(t,sub,h)=>{$('panelTitle').textContent=t;$('panelBody').innerHTML=h};window.api=async()=>structuredClone(rows);window.apiPost=async x=>{if(x.action!=='createAgreementTemplate')throw Error('unexpected write');rows.push({slot_no:rows.length+1,...x,dynamicTemplates:true,persisted:true});return {ok:true,slot_no:rows.length};};window.safe=x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');window.attr=window.safe;},original);
 await page.addScriptTag({content:fs.readFileSync(path.join(dir,'admin-ui.js'),'utf8')+'\nwindow.run=openAgreementSettings;'});
 await page.evaluate(()=>run());await page.getByRole('heading',{name:'現有合約'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'編輯為新版本'}).count(),3);
 await page.getByRole('button',{name:'編輯為新版本'}).nth(1).click();
 assert.equal(await page.getByRole('textbox',{name:'完整合約正文'}).inputValue(),'原始正文2');
 await page.getByRole('textbox',{name:'唯一版本'}).fill('V2.1');await page.getByRole('button',{name:'儲存為新合約'}).click();
 await page.getByText(/新增成功/).waitFor();assert.equal(await page.getByRole('button',{name:'編輯為新版本'}).count(),4);
 await page.getByRole('button',{name:'＋ 新增合約'}).click();assert.equal(await page.getByRole('textbox',{name:'完整合約正文'}).inputValue(),'');
 await page.addScriptTag({content:fs.readFileSync(path.join(dir,'selector.js'),'utf8')+'\nwindow.options=agreementTemplateOptionsHtml;'});
 assert.equal(await page.evaluate(()=>{const sel=document.createElement('select');sel.innerHTML=options(rows,{agreementVersion:'V2'});return [sel.value,[...sel.options].map(o=>o.dataset.version)].join('|')}),'current|V2,V1,V2,V3,V2.1');
 console.log('PASS mobile UI: existing template 2 copied to new version, fourth reusable template, original selection preserved and blank creation');
 await b.close();
})().catch(e=>{console.error(e);process.exit(1)});

