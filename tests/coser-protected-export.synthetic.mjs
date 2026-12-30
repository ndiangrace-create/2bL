import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),sid='SES_46f5567c897d42a181d6',receipt='11111111-2222-3333-4444-555555555555';
const contact={name:'合成聯絡人',phone:'0000000000',email:'fixture@example.invalid'},p1={name:'合成選手一',mobile:'0000000001',email:'p1@example.invalid'},p2={name:'合成選手二',mobile:'0000000002',email:'p2@example.invalid'};
const entries=['solo','duo','debut','talent','photographer'].map((kind,i)=>({kind,receipt,status:'accepted',contact,availability:kind==='duo'||kind==='photographer'?['2027-03-13','2027-03-14']:['2027-03-14'],assignedDate:kind==='photographer'?null:'2027-03-14',dataState:'complete',data:{players:kind==='solo'?[p1]:kind==='duo'?[p1,p2]:[]}}));
entries.push({kind:'duo',receipt:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',status:'accepted',contact:{},dataState:'legacy_partial',missing:['players'],data:{}});
const browser=await chromium.launch({channel:'chrome'});
try{for(const width of [390,1280]){
 const p=await browser.newPage({viewport:{width,height:850},acceptDownloads:true}),calls=[];
 let release=null,hold=false,forcePartial=false;
 await p.route('**/*',async r=>{
 const u=new URL(r.request().url());if(u.pathname==='/admin.html')return r.fulfill({body:html,contentType:'text/html'});
 if(['/coser-staff-ui.mjs','/coser-export.mjs'].includes(u.pathname))return r.fulfill({body:fs.readFileSync(u.pathname.slice(1),'utf8'),contentType:'text/javascript'});
 if(u.pathname!=='/s/api')return r.abort();
 const x=r.request().method()==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams),action=x.action||u.searchParams.get('action');
 if(action==='coserFullExport'){calls.push({body:x,url:u.href});if(hold)await new Promise(resolve=>release=resolve);return r.fulfill({json:{ok:true,complete:!forcePartial,total:entries.length,entries}});}
 return r.fulfill({json:{ok:true,entries:[]}});
 });
 await p.goto('https://2b-love.com/admin.html');
 const mount=role=>p.evaluate(({sid,role})=>{AdminState.tenantId='tuibile';AdminState.email='owner@example.invalid';AdminState.token='fixture.fixture.fixture';AdminState.role=role;AdminState.authorization={role,allowedSessionIds:[sid],capabilities:{canManageRegistrations:true}};const root=document.createElement('div');root.id='fixture-export';document.getElementById(root.id)?.remove();root.innerHTML='<button id="common">報名／帳務 CSV</button>'+coserFullExportButtonHtml(sid);document.body.append(root);},{sid,role});
 await mount('organizer_admin');assert.equal(await p.locator('#fixture-export').getByRole('button',{name:'下載完整報名 Excel'}).count(),0);assert.equal(calls.length,0);
 await mount('organizer_owner');
 const btn=p.locator('#fixture-export').getByRole('button',{name:'下載完整報名 Excel'});
 const dl=p.waitForEvent('download');await btn.click();const d=await dl;await d.saveAs('/tmp/protected-'+width+'.xlsx');
 assert.match(d.suggestedFilename(),/完整報名資料/);await p.getByText(/1 筆舊件缺漏已標示/).waitFor();
 assert.equal(calls.length,1);assert.deepEqual(calls[0].body,{action:'coserFullExport',tenant:'tuibile',sessionId:sid,email:'owner@example.invalid',token:'fixture.fixture.fixture',kind:'all'});
 assert.ok(!calls[0].url.includes('email=')&&!calls[0].url.includes('token='));
 forcePartial=true;await btn.click();await p.getByText(/完整報名資料未下載/).waitFor();
 forcePartial=false;hold=true;await btn.click();await p.waitForFunction(()=>document.querySelector('#fixture-export button[onclick]')?.disabled);
 for(let i=0;i<50&&release===null;i++)await new Promise(r=>setTimeout(r,10));
 assert.ok(release);await p.evaluate(()=>{AdminState.authorization={...AdminState.authorization,capabilities:{canManageRegistrations:false}};});release();
 await p.getByText(/權限已變更，未下載/).waitFor();await p.close();
 console.log(width+'px protected workbook owner/scope, POST, partial marker, fresh auth and fail-closed PASS');
}}finally{await browser.close();}
