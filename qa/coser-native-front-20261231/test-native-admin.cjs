const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('/opt/codex/cua_node/lib/node_modules/playwright');
const admin=fs.readFileSync(__dirname+'/admin.native-candidate.html','utf8'),staffUI=fs.readFileSync(__dirname+'/coser-staff-ui.native-candidate.mjs','utf8'),exp=fs.readFileSync(__dirname+'/coser-export.pinned.mjs','utf8');
const SID='SES_46f5567c897d42a181d6',rid='00000000-0000-4000-8000-000000000001',rid2='00000000-0000-4000-8000-000000000002';
const id=(r,k)=>'REG-COSER-'+r.replaceAll('-','')+'-'+k;
const kinds=['solo','duo','talent','debut','photographer'];
const auth={role:'organizer_owner',scopeType:'all',allowedSessionIds:null,capabilities:{canManageRegistrations:true,canManageTenantSettings:true,canManageOnsite:true,canManageFinance:true}};
const session={id:SID,name:'合成幻日祭',type:'活動報名',venue:'合成地點',status:'報名中',limit:20,dates:[{date:'2027-03-13',start:'10:00',end:'18:00'}],fee:0,deposit:0,modules:{coserTeamOnce:true}};
let rows=kinds.map(k=>({id:id(rid,k),sessionId:SID,sessionName:'合成幻日祭',brandName:'合成 '+k,name:'測試帳戶',phone:'0900000000',email:'fixture@example.invalid',selectedDatesText:'2027-03-13',reviewStatus:'待審核',kind:'pending'}));
rows.push({id:id(rid2,'solo'),sessionId:SID,sessionName:'合成已錄取待對帳',brandName:'合成對帳',name:'測試帳戶',phone:'0900000000',email:'fixture@example.invalid',selectedDatesText:'2027-03-13',reviewStatus:'已錄取',paymentStatus:'待確認',kind:'paymentPending',availableActions:['confirmPayment'],amount:150,totalAmount:150});
rows.push({id:'ORDINARY',sessionId:'OTHER',sessionName:'普通場次',brandName:'合成普通',reviewStatus:'待審核',kind:'pending'});
let details=kinds.map(k=>({receipt:rid,kind:k,status:'pending',summary:'合成 '+k,contestFeeTwd:k==='solo'?150:k==='duo'?300:0}));
(async()=>{
 const width=Number(process.env.WIDTH||390),b=await chromium.launch({executablePath:'/tmp/chromium',args:['--no-sandbox'],headless:true}),ctx=await b.newContext({viewport:{width,height:900}});
 await ctx.addInitScript(()=>{if(location.hostname==='fixture.invalid')localStorage.setItem('tb_v3',JSON.stringify({email:'fixture@example.invalid',token:'synthetic.test.token',role:'organizer_owner',tenantId:'tuibile'}))});
 const p=await ctx.newPage(),calls=[],errors=[];let failSpecial=false;
 p.on('pageerror',e=>errors.push(String(e)));
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url());if(req.resourceType()==='document'&&u.hostname==='fixture.invalid')return r.fulfill({body:admin,contentType:'text/html'});
  if(u.pathname.endsWith('/coser-staff-ui.mjs'))return r.fulfill({body:staffUI,contentType:'application/javascript'});
  if(u.pathname.endsWith('/coser-export.mjs'))return r.fulfill({body:exp,contentType:'application/javascript'});
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(req.method()==='OPTIONS')return r.fulfill({headers,body:''});
  let data={};try{data=req.postDataJSON()||{};}catch{}
  const action=data.action||u.searchParams.get('action');calls.push({action,body:data});
  let out={getSessionDashboard:[session],getTodos:rows,getEventsAdmin:[],getSession:session,coserAdminRoster:failSpecial?{ok:false,error:'fixture unavailable'}:{ok:true,entries:details}}[action]||{};
  if(u.pathname.endsWith('/admin/me'))out={email:'fixture@example.invalid',display_name:'測試帳戶',normalized_role:'organizer_owner',tenant_id:'tuibile',authorization:auth};
  if(action==='coserReview'){assert.equal(data.kind,'solo');assert.equal(data.receipt,rid);assert.equal(data.status,'accepted');details=details.map(x=>x.kind==='solo'?{...x,status:'accepted'}:x);rows=rows.map(x=>x.id===id(rid,'solo')?{...x,reviewStatus:'已錄取',kind:'unpaid',paymentStatus:'未繳費'}:x);out={ok:true,notification:{status:'pending'}};}
  return r.fulfill({body:JSON.stringify(out),headers,contentType:'application/json'});
 });
 await p.goto('https://fixture.invalid/admin.html?tenant=tuibile');
 await p.locator('#tab-todos').click();
 await p.getByText('合成 solo',{exact:true}).waitFor();
 assert.equal(await p.locator('#todoList').getByText('合成 solo',{exact:true}).count(),1);
 assert.equal(await p.locator('#todoList').getByText(/原系統報名編號/).count(),5);
 const solo=p.locator('#todoList article').filter({has:p.getByText('合成 solo',{exact:true})});
 await solo.getByRole('button',{name:'錄取',exact:true}).click();
 // Custom confirmation from current admin uiConfirm.
 await p.getByRole('button',{name:/^(確定|確認|是)$/}).last().click();
 await p.getByText(/通知待寄送/).waitFor();
 assert.equal(calls.filter(c=>c.action==='coserReview').length,1);
 assert.ok(calls.some(c=>c.action==='coserReview'&&c.body.expectedStatus==='pending'));
 const merged=await p.evaluate(({rows,details})=>mergeCanonicalCoserTodos(rows,details),{rows,details:details.filter(x=>x.status==='pending').map(x=>({...x,id:'coser:'+x.receipt+':'+x.kind,todoSource:'coser',coserKind:x.kind,sessionId:SID,kind:'pending'}))});
 assert.ok(merged.rows.some(x=>x.id===id(rid2,'solo')&&x.kind==='paymentPending'));assert.ok(merged.rows.some(x=>x.id==='ORDINARY'));
 assert.ok(merged.rows.some(x=>x.id===id(rid,'solo')&&x.kind==='unpaid'));
 failSpecial=true;await p.evaluate(()=>loadTodos());
 await p.getByText(/幻日祭待審資料暫時無法讀取/).waitFor();
 assert.equal(await p.locator('#todoList').getByText('合成 duo',{exact:true}).count(),0);
 assert.equal(errors.length,0,errors.join(';'));
 console.log('PASS canonical native admin pending dedupe / actual original review module / exactly one coserReview / notification pending truthful / finance and ordinary rows retained / fail-closed unavailable detailed queue',width);
 await b.close();
})().catch(e=>{console.error(e);process.exit(1)});
