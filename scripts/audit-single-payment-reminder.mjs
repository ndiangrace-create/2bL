// Read-only compatibility check for #145. Never uploads the live source, candidate, or credentials.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { getVerifiedSource } from './read-active-2bl.mjs';
import { stageSingleReminder,verifyProviderFixture } from './single-reminder-protected-stage.mjs';
const {GITHUB_ACTIONS,GITHUB_REPOSITORY,GITHUB_EVENT_NAME,GITHUB_HEAD_REF,CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN}=process.env;
const mode=process.env.REMINDER_PROTECTED_MODE||'audit';
const protectedRun=process.env.GITHUB_REF==='refs/heads/main'&&(GITHUB_EVENT_NAME==='workflow_dispatch'||(GITHUB_EVENT_NAME==='push'&&mode==='audit'&&process.env.REMINDER_PROTECTED_AUDIT==='true'));
const pullAudit=GITHUB_EVENT_NAME==='pull_request'&&GITHUB_HEAD_REF==='work/single-payment-reminder'&&mode==='audit';
if(GITHUB_ACTIONS!=='true'||GITHUB_REPOSITORY!=='ndiangrace-create/2bL'||(!protectedRun&&!pullAudit)||
   !['audit','test-and-stage'].includes(mode)||!CLOUDFLARE_API_TOKEN) throw Error('Scoped workflow required');
if(protectedRun){
  const pin=process.env.REMINDER_CANDIDATE_COMMIT;
  const local=spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8',timeout:5000}).stdout?.trim();
  if(!/^[a-f0-9]{40}$/.test(pin??'')||pin!==local)throw Error('Wrong protected candidate checkout');
}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const expectedVersion='6aac7efa-5f51-4e86-96bc-c9c8c48dfeb6',expectedDigest='ce031cfee5d15bb861a8a7209ef000e7fbe8d1008d8e9c0d1b6900813b95f11c';
const get=async route=>{
  if(!route.startsWith('/accounts/'+CLOUDFLARE_ACCOUNT_ID+'/workers/')) throw Error('Unexpected Cloudflare URL');
  const r=await fetch('https://api.cloudflare.com/client/v4'+route,{method:'GET',headers:{Authorization:'Bearer '+CLOUDFLARE_API_TOKEN},redirect:'error',signal:AbortSignal.timeout(25000)});
  if(!r.ok){const e=Error('Cloudflare read-only request failed with HTTP '+r.status);e.status=r.status;throw e;}
  const p=await r.json();if(!p.success||!p.result)throw Error('Missing audit result');return p.result;
};
const {bytes,publicReport}=await getVerifiedSource({get,account:CLOUDFLARE_ACCOUNT_ID,expectedVersion,expectedDigest});
const {parse}=await import(process.env.REMINDER_ACORN_PATH);
const {readFile}=await import('node:fs/promises');
const source=bytes.toString('utf8'), patchSource=await readFile('worker.js','utf8');
const opt={ecmaVersion:'latest',sourceType:'module'};
const live=parse(source,opt), patch=parse(patchSource,opt);
const top=(ast,name)=>ast.body.filter(x=>x.type==='FunctionDeclaration'&&x.id?.name===name);
function one(ast,name){const f=top(ast,name);if(f.length!==1) throw Error('Required native function not unique: '+name);return f[0];}
const trim=(s,n)=>s.slice(n.start,n.end);
const required=['authorizeAdminAction','verifyStaff','dbGet','dbUpdate','getSessionName','getSessionType','getTenantCtx','getEmailTemplateOrDefault','emailDateText','emailMoneyText','safeJson','getDisplayName','safeNum','equipSummaryFromJson','applyEmailVars','emailWrap','renderEmailTemplateBody','logEmailDelivery','nowTaipeiText','sha256Hex','_reviewStatus','_payStatus','_transferStatus','isCapacityInactiveTransferStatus'];
for(const name of required)one(live,name);
const mail=one(live,'sendEmail'), mailCode=trim(source,mail), mailHunks=[];
if(mail.params.length!==6||!/Idempotency-Key/i.test(mailCode)||!source.includes('previewSinglePaymentReminder'))throw Error('Wrong baseline reminder contract');
const getRegs=one(live,'hGetMyRegs');
const getSource=trim(source,getRegs);
const fieldAnchor='      officialGroup,\n';
const compactGet=getSource.replace(/\s+/g,'');
const diagnostics={officialGroupAnchors:getSource.split(fieldAnchor).length-1,payLast5Anchor:getSource.includes('payLast5:'),ownershipFilter:/phoneMatches\([^)]*\.phone,phone\)/.test(compactGet),verifiedMemberSession:getSource.includes('verifyMemberSessionToken'),originalCopyField:getSource.includes('paymentLineCardText'),directGroupResolver:getSource.includes('officialGroupForMemberRegistration'),hasTenantCtx:/\btenantCtx\b/.test(getSource),hasSession:/\bconst\s+s\s*=/.test(getSource)};
console.log(JSON.stringify({memberCopyAnchors:diagnostics}));
const sessionVars=getRegs.body.body.filter(n=>n.type==='VariableDeclaration').flatMap(n=>n.declarations).filter(n=>n.id?.type==='Identifier'&&n.init&&trim(source,n.init).includes('verifyMemberSessionToken(')).map(n=>n.id.name);
const input=getRegs.params[1]?.type==='Identifier'?getRegs.params[1].name:'';
if(!diagnostics.verifiedMemberSession||!diagnostics.hasTenantCtx||!diagnostics.hasSession||diagnostics.originalCopyField||sessionVars.length!==1||!input)throw Error('Cannot pin verified identity and member card return');
const [sessionVar]=sessionVars;
const ownEmail='('+sessionVar+' ? '+sessionVar+'.email : '+input+'?.memberToken ? "" : '+input+'?.email)';
const ownPhone='('+sessionVar+' ? '+sessionVar+'.phone : '+input+'?.memberToken ? "" : '+input+'?.phone)';
const recordObjects=[];
const keyName=p=>p?.type==='Property'&&!p.computed?(p.key.name??p.key.value):null;
(function collect(n){
  if(!n||typeof n.type!=='string')return;
  if(n.type==='ObjectExpression'){
    const keys=n.properties.map(keyName);
    if(keys.includes('id')&&keys.includes('sessionId')&&keys.includes('payStatus')&&keys.includes('payLast5'))recordObjects.push(n);
  }
  for(const v of Object.values(n))if(Array.isArray(v))v.forEach(collect);else if(v&&typeof v==='object')collect(v);
})(getRegs);
if(recordObjects.length!==1)throw Error('No unique authenticated member record object: '+recordObjects.length);
const memberOut=recordObjects[0], idValue=memberOut.properties.find(p=>keyName(p)==='id')?.value;
if(idValue?.type!=='MemberExpression'||idValue.object?.type!=='Identifier'||idValue.property?.name!=='id')throw Error('Unknown member record row shape');
const memberRowName=idValue.object.name, at=memberOut.properties.find(p=>keyName(p)==='payLast5').start;
const paymentHelper=trim(patchSource,one(patch,'memberReportedPaymentCardText'));
const memberNext=paymentHelper+'\n'+source.slice(getRegs.start,at)+'paymentLineCardText:memberReportedPaymentCardText('+memberRowName+',s,tenantCtx,'+ownEmail+','+ownPhone+'), '+source.slice(at,getRegs.end);
const h=one(live,'hSendPaymentReminder');
const hunks=[[getRegs.start,getRegs.end,memberNext],[h.start,h.end,trim(patchSource,one(patch,'hSendPaymentReminder'))]].sort((a,b)=>b[0]-a[0]);
let candidate=source;
for(const [a,b,v] of hunks)candidate=candidate.slice(0,a)+v+candidate.slice(b);
const parsed=parse(candidate,opt);
if(trim(candidate,one(parsed,'sendEmail'))!==mailCode)throw Error('Mail transport is not part of this change');
const copyCard=new Function('_reviewStatus','_payStatus','_transferStatus','isCapacityInactiveTransferStatus','buildPaymentLineCardText','normEmail','phoneMatches',paymentHelper+'\nreturn memberReportedPaymentCardText;')(r=>r.review_status,r=>r.payment_status,r=>r.transfer_status,t=>/退費/.test(t||''),(r,s,m,n)=>[s,m,n].join('|'),x=>String(x).toLowerCase(),(x,y)=>x===y);
const reportCardRow={email:'member@example.invalid',phone:'0900000000',review_status:'已錄取',payment_status:'待確認',payment_report_amount:700,payment_method:'轉帳',payment_line_card_text:'已存的原卡片'};
const fakeTenant={slug:'tuibile'}, cardSession={name:'測試場'};
const forOwner=(r,t=fakeTenant)=>copyCard(r,cardSession,t,'member@example.invalid','0900000000');
if(forOwner(reportCardRow)!=='已存的原卡片'||forOwner({...reportCardRow,payment_line_card_text:''})!=='測試場|轉帳|700'||forOwner({...reportCardRow,payment_status:'已繳費'})||forOwner(reportCardRow,{slug:'unrelated'})||forOwner({...reportCardRow,transfer_status:'退費中'})||forOwner({...reportCardRow,payment_line_card_text:'',payment_group_id:'group'})||forOwner({...reportCardRow,email:'other@example.invalid'})||forOwner({...reportCardRow,phone:'0911000000'}))throw Error('Member payment-card scope or source check failed');
const syntax=spawnSync(process.execPath,['--input-type=module','--check'],{input:candidate,stdio:['pipe','ignore','ignore']});
if(syntax.status!==0)throw Error('Candidate syntax failed');
// Test production action-list behavior in isolation; no real member data and no provider requests.
const names=['_adminRegAvailableActions','paymentReminderOriginalAvailableActions','paymentReminderIneligible'];
const listSource=names.map(x=>trim(candidate,one(parsed,x))).join('\n');
const actionQA=new Function('_reviewStatus','_payStatus','_checkinStatus','_transferStatus','isPaidStatus','isCapacityInactiveTransferStatus',listSource+'\nreturn _adminRegAvailableActions;')(
  r=>r.review_status,r=>r.payment_status,r=>r.checkin_status,r=>r.transfer_status,x=>['已繳費','已付款'].includes(x),x=>/退費/.test(x||''));
const base={review_status:'已錄取',payment_status:'未繳費',email:'test@example.invalid',total_amount:800,paid_amount:100};
if(!actionQA(base).includes('remindPayment'))throw Error('Existing unpaid action was removed');
for(const payment_status of ['待確認','付款待確認']){
  const row={...base,payment_status};
  if(!actionQA(row).includes('remindPaymentPending')||actionQA(row).includes('remindPayment')||!actionQA(row).includes('markUnpaid')||!actionQA(row).includes('confirmPayment'))throw Error('Pending card action criteria failed');
  if(actionQA({...row,payment_group_id:'group'}).includes('remindPaymentPending')||actionQA({...row,paid_amount:800}).includes('remindPaymentPending'))throw Error('Pending card exposed invalid action');
}
for(const status of ['已繳費','免費'])if(actionQA({...base,payment_status:status}).some(a=>a.startsWith('remindPayment')))throw Error('Paid or free row exposed reminder');
for(const row of [{...base,bundle_group_id:'fixture'},{...base,payment_group_id:'fixture'},{...base,paid_amount:800},{...base,email:''},{...base,seat_choice_intent:'paid',seat_choice_status:'pending'}]){
  const actual=actionQA(row),original=actionQA(base);
  if(actual.includes('remindPayment')||JSON.stringify(actual)!==JSON.stringify(original.filter(a=>a!=='remindPayment')))throw Error('Reminder availability changed another action or accepted an ineligible row');
}
// Simulate the assembled entrypoint with no network, production rows or mail.
const assert=(ok,label)=>{if(!ok)throw Error('Reminder fixture failed: '+label);};
const baseReg={id:'REG_TEST',session_id:'SES_TEST',email:'recipient@example.invalid',review_status:'已錄取',payment_status:'未繳費',total_amount:800,paid_amount:100,admin_note:'保留原備註'};
let row={...baseReg},sends=0,writes=0,deny=false,rejectTransport=false;
// Run the candidate's real mail adapter, with only the final provider boundary replaced.
const providerBoundary=async(url,init)=>{
  assert(url==='https://api.resend.com/emails'&&init.method==='POST','native provider endpoint');
  const h=new Headers(init.headers), p=JSON.parse(init.body);
  assert(h.get('Authorization')==='Bearer fixture-no-secret'&&h.get('Idempotency-Key')?.startsWith('payment-reminder/'),'native headers');
  assert(p.to?.length===1&&p.to[0]===baseReg.email&&p.subject==='測試信'&&p.html==='應繳700','exact recipient, subject and HTML');
  sends++;return new Response(JSON.stringify(rejectTransport?{message:'fixture rejection'}:{id:'fixture-delivered'}),{status:rejectTransport?422:200});
};
const nativeMail=new Function('fetch','logError','FALLBACK_EMAIL_FROM','FALLBACK_EMAIL_REPLY','console',trim(candidate,one(parsed,'sendEmail'))+'\nreturn sendEmail;')(
  providerBoundary,()=>{},'fixture@example.invalid','fixture@example.invalid',{error:()=>{}}
);
const deps={
  verifyStaff:async(_e,_m,_t,_tenant,role,sid)=>!deny&&role==='review'&&sid==='SES_TEST',
  dbGet:async(_e,_table,filter)=>filter.includes('tenant_id=eq.TEST&session_id=eq.SES_TEST&id=eq.REG_TEST')?[{...row}]:[],
  jsonErr:error=>({error}),jsonOk:data=>data,
  _reviewStatus:r=>r.review_status,_payStatus:r=>r.payment_status,_transferStatus:r=>r.transfer_status,
  isCapacityInactiveTransferStatus:x=>/退費/.test(x||''),
  getSessionName:async()=> '測試場',getSessionType:async()=>'',getTenantCtx:async()=>({name:'測試'}),
  getEmailTemplateOrDefault:async()=>({subject:'測試信',body:'應繳',is_active:true}),
  emailDateText:()=>'',safeJson:()=>[],emailMoneyText:String,getDisplayName:()=>'',safeNum:Number,equipSummaryFromJson:()=>'無',
  applyEmailVars:x=>x,emailWrap:x=>x,renderEmailTemplateBody:(x,y)=>x+y.應繳金額,
  sha256Hex:async x=>sha(x),logEmailDelivery:async()=>{},nowTaipeiText:()=> '測試時間',
  sendEmail:nativeMail,
  dbUpdate:async(_e,_t,_f,p)=>{writes++;row={...row,...p};}
};
const reminderSource=['paymentReminderIneligible','hSendPaymentReminder'].map(x=>trim(candidate,one(parsed,x))).join('\n');
const reminder=new Function(...Object.keys(deps),reminderSource+'\nreturn hSendPaymentReminder;')(...Object.values(deps));
const run=extra=>reminder({RESEND_KEY:'fixture-no-secret'}, {_tenantId:'TEST',sessionId:'SES_TEST',regId:'REG_TEST',...extra});
const preview=await run({preview:true});
assert(preview.amountText==='700'&&sends===0&&writes===0,'read-only preview and balance');
assert((await run({})).error&&sends===0,'confirmation required');
deny=true;assert((await run({preview:true})).error,'access denied');deny=false;
for(const payment_status of ['已繳費','免費']){
  row={...baseReg,payment_status};assert((await run({previewKey:preview.previewKey})).error&&sends===0,'skip '+payment_status);
}
row={...baseReg,payment_group_id:'fixture'};assert((await run({previewKey:preview.previewKey})).error&&sends===0,'grouped payment must not send');
row={...baseReg,total_amount:999};assert((await run({previewKey:preview.previewKey})).error&&sends===0,'reject stale preview');
row={...baseReg,payment_status:'待確認'};
const pending=await run({preview:true});
assert(pending.amountText==='700'&&pending.html.includes('請勿重複付款')&&sends===0&&writes===0,'reported payment preview is read-only and warns against duplicate payment');
assert((await run({previewKey:preview.previewKey})).error&&sends===0,'unpaid preview not accepted after payment report');
row={...baseReg,payment_status:'已繳費'};
assert((await run({previewKey:pending.previewKey})).error&&sends===0,'confirmed payment rejected after pending preview');
row={...baseReg};rejectTransport=true;
assert((await run({previewKey:preview.previewKey})).error&&sends===1&&writes===0,'provider rejection does not save sent history');
rejectTransport=false;
assert((await run({previewKey:preview.previewKey})).historySaved&&sends===2&&writes===1&&row.admin_note.includes('保留原備註'),'provider success saves history');
assert((await run({previewKey:preview.previewKey})).alreadySent&&sends===2,'same-day deduplication');
row={...row,payment_status:'付款待確認'};
const secondPending=await run({preview:true});
assert((await run({previewKey:secondPending.previewKey})).alreadySent&&sends===2&&writes===1&&row.payment_status==='付款待確認','no repeated mail or state change across payment-report transition');
console.log(JSON.stringify({worker:publicReport.worker,activeVersion:expectedVersion,activeDigest:expectedDigest,candidateDigest:sha(candidate),typedOverlayRanges:hunks.length,nativeMailTransportReused:true,optionalReminderKeyAdded:mailHunks.length>0,actionFixturesPassed:true,isolatedReminderFlowPassed:true,nativeProviderBoundaryPassed:true,syntaxValid:true,writes:0}));

// Check this exact candidate, not the older worker.js in the repository. Nothing
// from the private runner workspace is included in artifacts or emitted in logs.
const { cp, mkdir, mkdtemp, rm, writeFile } = await import('node:fs/promises');
const { join } = await import('node:path');
const { tmpdir } = await import('node:os');
const scratch = await mkdtemp(join(tmpdir(), '2bl-reminder-package-'));
const isolatedEnv = Object.fromEntries(
  ['PATH','HOME','LANG','CI','GITHUB_ACTIONS','SYSTEMROOT'].flatMap(
    n => process.env[n] === undefined ? [] : [[n,process.env[n]]]
  )
);
try {
  const cwd = process.cwd();
  await mkdir(join(scratch,'.automation'));
  for (const file of ['index.html','admin.html','onsite.html','social.html','wrangler.jsonc','.automation/supabase-schema-audit.json']) {
    await cp(join(cwd,file),join(scratch,file));
  }
  await cp(join(cwd,'supabase'),join(scratch,'supabase'),{recursive:true});
  await writeFile(join(scratch,'worker.js'),source,{mode:0o600});
  const baselineCheck = spawnSync(process.execPath,[join(cwd,'scripts/verify-data-contract.mjs'),'--strict'],{
    cwd:scratch,env:{...isolatedEnv,DATA_CONTRACT_ROOT:scratch},stdio:'ignore',timeout:30000
  });
  const baseline = await readFile(join(scratch,'.automation','data-contract-report.json'),'utf8').then(JSON.parse,()=>null);
  await rm(join(scratch,'.automation','data-contract-report.json'),{force:true});
  // Refresh just the six known stale entries, based on the live 2BL PostgreSQL
  // catalog read-back on 2026-12-29 and exact-Worker preflight 52476350211.
  // This is private, candidate-scoped evidence; the committed shared snapshot stays unchanged.
  const contractFile = join(scratch,'.automation','supabase-schema-audit.json');
  const snapshot = JSON.parse(await readFile(contractFile,'utf8'));
  if(snapshot.project?.id!=='douhmxipedgpfbvfynbq'||snapshot.project?.name!=='2bl') throw Error('Unexpected schema snapshot');
  const verified = {
    tables:['admin_retired_member_emails'],
    routines:['admin_correct_member_email','admin_relink_one_registration','coser_confirm_native_transfer','coser_open_solo_door_profile','coser_review_open_photo']
  };
  for(const [list,reportKey] of [['tables','unknown_tables'],['routines','unknown_routines']]){
    if(JSON.stringify([...(baseline?.[reportKey]??[])].sort())!==JSON.stringify([...verified[list]].sort()))
      throw Error('Baseline dependencies changed; review fresh read-back before continuing');
    snapshot.inventory[list]=[...new Set([...snapshot.inventory[list],...verified[list]])].sort();
  }
  await writeFile(contractFile,JSON.stringify(snapshot),{mode:0o600});
  await writeFile(join(scratch,'worker.js'),candidate,{mode:0o600});
  const contract = spawnSync(process.execPath,[join(cwd,'scripts/verify-data-contract.mjs'),'--strict'],{
    cwd:scratch,env:{...isolatedEnv,DATA_CONTRACT_ROOT:scratch},stdio:'ignore',timeout:30000
  });
  const packageCheck = spawnSync('npx',['--yes','wrangler@4.102.0','deploy','--config','wrangler.jsonc','--dry-run','--strict','--outdir','build'],{
    cwd:scratch,env:{...isolatedEnv,WRANGLER_SEND_METRICS:'false'},stdio:'ignore',timeout:120000
  });
  const report = await readFile(join(scratch,'.automation','data-contract-report.json'),'utf8').then(JSON.parse,()=>null);
  const added = key => baseline && report
    ? (report[key]??[]).filter(x=>!(baseline[key]??[]).some(y=>JSON.stringify(x)===JSON.stringify(y))).length
    : null;
  // Report identifiers only when they're already published in this repository.
  // Names present only in the live Worker and all live schema contents stay private.
  const publicRefs = spawnSync('git',['for-each-ref','--format=%(refname)','refs/remotes/origin'],{
    cwd,env:isolatedEnv,encoding:'utf8',timeout:3000
  }).stdout?.split('\n').filter(r=>r.startsWith('refs/remotes/origin/')&&r!=='refs/remotes/origin/HEAD')??[];
  const isPublished = name => /^[a-z][a-z0-9_]*$/.test(name) && publicRefs.length>0 &&
    spawnSync('git',['grep','-q','-w','-F','-e',name,...publicRefs,'--','*.js','*.mjs','*.sql','*.json','*.patch'],{
      cwd,env:isolatedEnv,stdio:'ignore',timeout:3000
    }).status===0;
  const publicReferences = key => (report?.[key]??[]).filter(isPublished);
  console.log(JSON.stringify({
    publicUnknownTables:publicReferences('unknown_tables'),
    publicUnknownRoutines:publicReferences('unknown_routines'),
    baselineStrictPassed:baselineCheck.status===0,
    baselineUnknownTableCount:baseline?.unknown_tables?.length??null,
    baselineUnknownRoutineCount:baseline?.unknown_routines?.length??null,
    candidateAddedUnknownTables:added('unknown_tables'),
    candidateAddedUnknownRoutines:added('unknown_routines'),
    candidateAddedBlockers:added('blockers'),
    candidateDigest:sha(candidate),
    strictDataContractPassed:contract.status===0,
    dataContractBlockerCount:report?.blockers?.length??null,
    unknownTableCount:report?.unknown_tables?.length??null,
    unknownRoutineCount:report?.unknown_routines?.length??null,
    dryRunBundlePassed:packageCheck.status===0,
    writesToProduction:0
  }));
  if(contract.status!==0||packageCheck.status!==0) throw Error('Exact candidate did not clear all offline checks');
  if(protectedRun){
    const expect=process.env.REMINDER_EXPECTED_WORKER_SHA256;
    const expectedAdmin=process.env.REMINDER_EXPECTED_ADMIN_SHA256;
    const exactAdmin=sha(await readFile('index.html'));
    console.log(JSON.stringify({pendingReminderCandidateSha:sha(candidate),paymentCardSiteSha:exactAdmin}));
    if(mode==='test-and-stage'&&(sha(candidate)!==expect||exactAdmin!==expectedAdmin))throw Error('Protected Worker or frontend differs from the reviewed build');
    if(mode==='test-and-stage'){
      const mailProof=await verifyProviderFixture({
        nativeMailSource:trim(candidate,one(parsed,'sendEmail')),handlerSource:reminderSource,deps,baseReg:{...baseReg,payment_status:'待確認'},env:process.env,ownerCopy:true
      });
      console.log(JSON.stringify(mailProof));
      const create=async(path,data)=>{
        const prefix='/accounts/'+CLOUDFLARE_ACCOUNT_ID+'/workers/workers/';
        if(!path.startsWith(prefix)||!/^[-_A-Za-z0-9]{1,90}\/versions$/.test(path.slice(prefix.length))||data?.deploy!==false)
          throw Error('Unauthorized write path');
        const response=await fetch('https://api.cloudflare.com/client/v4'+path,{
          method:'POST',headers:{Authorization:'Bearer '+CLOUDFLARE_API_TOKEN,'Content-Type':'application/json'},
          body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(30_000)
        });
        if(!response.ok)throw Error('Inactive version request failed with HTTP '+response.status+'; inspect before retry');
        const p=await response.json();
        if(!p.success||!p.result)throw Error('Inactive version response not confirmed; inspect before retry');
        return p.result;
      };
      console.log(JSON.stringify(await stageSingleReminder({
        get,create,account:CLOUDFLARE_ACCOUNT_ID,commit:process.env.REMINDER_CANDIDATE_COMMIT,
        expectedVersion,liveDigest:expectedDigest,candidateDigest:expect,candidate:Buffer.from(candidate),mailProof
      })));
    }
  }
} finally {
  await rm(scratch,{recursive:true,force:true});
}
