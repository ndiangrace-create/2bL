import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
// Called only from exact Worker synthetic sandbox. Every browser request is intercepted.
export async function runExactAdminHeldFixture({worker,env,admin,staff,tenant='tuibile',sessionId,registrationId,expect={},adminPath,staffPath,modulePath,exportPath,width=390,waits=[]}){
 const actor={email:staff.email,token:admin,role:'organizer_owner',authorization:{role:'organizer_owner',tenantId:tenant,allowedSessionIds:null,capabilities:{canManageRegistrations:true,canManageOnsite:true,canManageTenantSettings:true}}};
 const fixtures={'/admin.html':await fs.readFile(adminPath,'utf8'),'/coser-staff-ui.mjs':await fs.readFile(staffPath,'utf8'),'/submission-review-ui.mjs':await fs.readFile(modulePath,'utf8'),'/coser-export.mjs':await fs.readFile(exportPath||path.join(path.dirname(staffPath),'coser-export.mjs'),'utf8')};
 const traces=[];let actualCalls=0;const allowed=new Set(['getSessionDashboard','getSessionRegistrations','getTodos','coserAdminRoster','coserOrganizerSettings','agreementSigningAdminAvailability','agreementSigningSubmissionAdminStatus','agreementSigningVerifySubmissionPaper','opsDashboard','getEvents','getSettings','getSession','getSessions','getAdminSettings']);
 async function invoke(action,payload={},method='POST'){
  const x={...payload,action,tenant,email:actor.email,token:actor.token};const url=new URL('https://fixture.invalid/');url.searchParams.set('action',action);
  if(method==='GET')for(const [k,v] of Object.entries(x))if(v!==undefined&&v!==null)url.searchParams.set(k,String(v));
  const req=new Request(url,{method,headers:{origin:'https://2b-love.com','content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(x)}:{})});
  const result=await worker.fetch(req,env,{waitUntil:p=>waits.push(Promise.resolve(p))});actualCalls++;const text=await result.text();let json;try{json=JSON.parse(text);}catch{throw Error('Worker did not return JSON for '+action+' ('+result.status+')');}
  return {status:result.status,body:json,raw:text};
 }
 const unwrap=j=>Array.isArray(j)?j:j?.data!==undefined?j.data:j;
 const rowsOut=async()=>unwrap((await invoke('getSessionRegistrations',{sessionId,filter:'all'},'GET')).body);
 const dashboard=async()=>unwrap((await invoke('getSessionDashboard',{sessionId},'GET')).body);
 const getId=r=>String(r.id||r.regId||r.registrationId||r.registration_id||'');
 const held=r=>r?.final_submission_pending===true||r?.agreementSigningPending===true||['awaiting-signatures','awaiting-paper-review'].includes(r?.submissionState);
 const initialRows=await rowsOut(),initial=initialRows.find(r=>getId(r)===registrationId);assert.ok(initial&&held(initial),'target is exact held native row');
 for(const a of ['approveReg','confirmPayment','markPaymentScreenshot','checkin']){
  const result=await invoke(a,{sessionId,regId:registrationId,approved:true});assert.ok(result.status>=400||result.body?.error||result.body?.success===false||result.body?.ok===false,'held direct '+a+' denied');
 }
 if(expect.kind==='coser'){const receipt=registrationId.match(/^REG-COSER-([0-9a-f]{32})-/i)?.[1];assert.ok(receipt);const key=[receipt.slice(0,8),receipt.slice(8,12),receipt.slice(12,16),receipt.slice(16,20),receipt.slice(20)].join('-');const result=await invoke('coserReview',{sessionId,receipt:key,kind:registrationId.split('-').pop(),expectedStatus:'pending',status:'accepted',note:''});assert.ok(result.status>=400||result.body?.error||result.body?.ok===false,'held Coser direct review denied');}
 assert.ok((await rowsOut()).some(r=>getId(r)===registrationId&&held(r)),'unchanged held row after bypass attempts');
 const stats=await dashboard();const actualSession=(Array.isArray(stats)?stats:[stats]).find(s=>String(s.id||s.sessionId||s.session_id)===sessionId);
 assert.ok(actualSession,'exact session dashboard');if(expect.kind==='ordinary')assert.ok(Number.isSafeInteger(actualSession.stats?.signingPending??actualSession.signingPending)&&(actualSession.stats?.signingPending??actualSession.signingPending)>0,'ordinary authoritative held count present');
 const todo=unwrap((await invoke('getTodos',{},'GET')).body);assert.ok(Array.isArray(todo),'actual todo list');if(expect.kind==='ordinary'){const row=todo.find(r=>getId(r)===registrationId);assert.ok(row&&held(row)&&row.kind==='signaturePending','actual ordinary todo held status');}
 const browser=await chromium.launch({headless:true,channel:'chrome'});const page=await browser.newPage({viewport:{width,height:900}});
 try{
  await page.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.hostname==='fixture.invalid'&&Object.hasOwn(fixtures,u.pathname))return r.fulfill({contentType:u.pathname.endsWith('.html')?'text/html':'text/javascript',body:fixtures[u.pathname]});
   const method=r.request().method(),headers={'access-control-allow-origin':'https://fixture.invalid','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(method==='OPTIONS'&&u.hostname.endsWith('.workers.dev'))return r.fulfill({headers,body:''});
   if(!u.hostname.endsWith('.workers.dev')&&u.hostname!=='fixture.invalid')return r.abort();
   let data;try{data=method==='POST'?r.request().postDataJSON():Object.fromEntries(u.searchParams);}catch{return r.abort();}
   const action=data.action||u.searchParams.get('action');if(!allowed.has(action))return r.abort();
   // Browser requests may never change actor or tenant outside the synthetic fixture.
   if(data.token!==admin||data.email!==staff.email||data.tenant!==tenant)return r.fulfill({headers,status:403,json:{ok:false,error:'synthetic fixture authorization required'}});
   traces.push({action,sessionId:data.sessionId,registrationId:data.registrationId,role:data.role,filter:data.filter});const x=await invoke(action,data,method);
   return r.fulfill({headers,status:x.status,contentType:'application/json',body:x.raw});
  });
  await page.goto('https://fixture.invalid/admin.html',{waitUntil:'domcontentloaded'});
  await page.evaluate(({actor,actualSession,sessionId})=>{AdminState.tenantId=actor.authorization.tenantId;AdminState.email=actor.email;AdminState.token=actor.token;AdminState.role=actor.role;AdminState.authorization=actor.authorization;AdminState.sessions=[actualSession];document.getElementById('loginPage').classList.add('hidden');document.getElementById('adminPage').classList.remove('hidden');const host=document.createElement('div');host.id='admin-held-exact';host.innerHTML=renderSessionCard({...actualSession,id:sessionId});document.body.append(host);},{actor,actualSession,sessionId});
  const host=page.locator('#admin-held-exact');
  if(expect.kind==='ordinary'){
   await host.getByRole('button',{name:/待完成簽署/}).click();
   await page.locator('#panelCards').getByRole('button',{name:'查看簽署進度／核對紙本'}).first().waitFor({timeout:12000});
   assert.ok(traces.some(x=>x.action==='getSessionRegistrations'&&x.sessionId===sessionId&&x.filter==='all'));
   const heldCard=page.locator('#panelCards article').filter({has:page.locator('[data-submission-registration="'+registrationId+'"]')});assert.equal(await heldCard.count(),1);
   assert.equal(await heldCard.getByRole('button',{name:/^錄取$|^確認付款$|^報到$|^寄繳費提醒$/}).count(),0);
   await heldCard.getByRole('button',{name:'查看簽署進度／核對紙本'}).click();
  }else{
   await page.evaluate(()=>openCoserAdmin());
   const key=registrationId.match(/^REG-COSER-([0-9a-f]{32})-/i)[1],receipt=[key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20)].join('-');
   const heldCard=page.locator('#coser-staff-dialog article').filter({hasText:receipt});
   await heldCard.getByText(/待紙本合約核對|待完成簽署/).first().waitFor({timeout:12000});assert.equal(await heldCard.getByRole('button',{name:'儲存此項審核'}).count(),0);
   await heldCard.getByRole('button',{name:'查看簽署進度／核對紙本'}).click();
  }
  const dialog=page.getByRole('dialog',{name:'簽署進度與紙本合約核對'});await dialog.getByText(/整組已確認/).waitFor({timeout:12000});
  assert.ok(traces.some(x=>x.action==='agreementSigningSubmissionAdminStatus'&&x.registrationId===registrationId&&x.sessionId===sessionId),'actual exact scoped status call');
  if(expect.paper){
   const target=dialog.locator('fieldset').filter({hasText:expect.role==='solo'?'單人組':expect.role==='duo-2'?'雙人組選手 2':'報名本人'});
   const verify=target.getByRole('button',{name:'確認這一位的紙本文件'});await verify.waitFor();assert.equal(await verify.isEnabled(),false);
   await target.getByRole('checkbox').check();assert.equal(await verify.isEnabled(),true);await verify.click();
   await target.getByText('主辦已確認紙本證據（非電子簽署）').waitFor({timeout:12000});
   assert.equal(traces.filter(x=>x.action==='agreementSigningVerifySubmissionPaper'&&x.registrationId===registrationId&&x.sessionId===sessionId&&x.role===expect.role).length,1);
  }else assert.equal(await dialog.getByRole('button',{name:'確認這一位的紙本文件'}).count(),0,'unsigned adult cannot be administratively signed');
  await dialog.getByRole('button',{name:'關閉'}).click();
  console.log('exact-admin-held-'+expect.kind+'-'+width+' PASS: actual dashboard/list/todo/protected scoped status; direct review/payment/check-in blocked; physical='+String(!!expect.paper)+'; no egress');
  return {ok:true,actualCalls,scopedPaperVerified:!!expect.paper};
 }finally{await browser.close();}
}
