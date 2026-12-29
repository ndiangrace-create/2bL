import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {metadataEqual,versionInput} from './promote-coordinator-registration-details.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const footer='單筆繳費提醒候選';
const ordered=value=>Array.isArray(value)?value.map(ordered):
  value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,ordered(value[k])])):value;
const stable=x=>JSON.stringify(ordered(x));

export async function verifyProviderFixture({nativeMailSource,handlerSource,deps,baseReg,env,ownerCopy=false,fetcher=fetch}){
  const key=env.REMINDER_QA_RESEND_KEY,from=env.REMINDER_QA_FROM;
  assert.ok(key&&/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(from??''),'Protected isolated Resend credential and sender not configured');
  const to=ownerCopy?'delivered+2bl-payment-card-tenant@resend.dev':baseReg.payment_status==='待確認'?'delivered+2bl-payment-pending-reminder@resend.dev':'delivered+2bl-payment-reminder@resend.dev';
  let sends=0,saves=0,notes=0,accepted=false,row={...baseReg,email:to};
  const checkedFetch=async(url,init)=>{
    const body=JSON.parse(init.body),h=new Headers(init.headers);
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal(init.method,'POST');
    assert.deepEqual(body.to,[to]);
    assert.equal(body.from,from);
    assert.equal(body.reply_to,from);
    assert.equal(body.subject,ownerCopy?"請補傳付款資料，以便對帳與劃位":'[2BL 隔離驗收] 單筆繳費提醒');
    assert.equal(body.html,ownerCopy?"<p>您好，目前尚未收到您回傳的付款卡片與轉帳截圖，因此這筆報名尚未完成對帳與劃位。</p><p>若您已完成轉帳，請盡速登入 <a href=\"https://2b-love.com\">2b-love.com</a>，到「我的紀錄」找到這筆報名，點「複製付款卡片」，將複製的內容和轉帳截圖一起傳到該場次的官方 LINE，方便我們核對款項並安排攤位。</p><p>若您尚未繳費，請盡速完成繳款<br>依照流程回傳，謝謝！<br>兔彼樂共創活動</p>":baseReg.payment_status==='待確認'?'<p>若您已付款，請勿重複付款。主辦方可能仍在對帳，請忽略本提醒。</p>測試應繳700':'測試應繳700');
    assert.match(h.get('Idempotency-Key')??'',/^payment-reminder\/[a-f0-9]{64}$/);
    assert.ok(h.get('Authorization')==='Bearer '+key);
    assert.equal(++sends,1,'No retries allowed');
    const response=await fetcher(url,{...init,redirect:'error'});
    const result=await response.clone().json().catch(()=>null);
    accepted=response.ok&&typeof result?.id==='string'&&result.id.length>0;
    if(!accepted)console.log(JSON.stringify({isolatedProviderStatus:response.status}));
    return response;
  };
  const mail=new Function('fetch','logError','FALLBACK_EMAIL_FROM','FALLBACK_EMAIL_REPLY','console',nativeMailSource+'\nreturn sendEmail;')(
    checkedFetch,()=>{},from,from,{error:()=>{}}
  );
  const f={
    ...deps, sendEmail:mail,
    dbGet:async(_e,t,q)=>{
      assert.equal(t,'registrations');
      assert.ok(q.includes('tenant_id=eq.TEST&session_id=eq.SES_TEST&id=eq.REG_TEST'));
      return [{...row}];
    },
    dbUpdate:async(_e,t,q,p)=>{
      assert.equal(t,'registrations');
      assert.ok(q.includes('tenant_id=eq.TEST&session_id=eq.SES_TEST&id=eq.REG_TEST'));
      row={...row,...p};notes++;
    },
    logEmailDelivery:async(_e,t,kind,recipient,delivery)=>{
      assert.equal(t,'TEST');assert.equal(kind,'payment_reminder');assert.equal(recipient,to);
      if(delivery.ok)saves++;
    },
    getTenantCtx:async()=>({name:'隔離測試',id:ownerCopy?'tuibile':'fixture-tenant',slug:'profile-alias',emailFrom:from,emailReplyTo:from}),
    getEmailTemplateOrDefault:async()=>({subject:'[2BL 隔離驗收] 單筆繳費提醒',body:'測試應繳',is_active:true}),
  };
  const handler=new Function(...Object.keys(f),handlerSource+'\nreturn hSendPaymentReminder;')(...Object.values(f));
  const run=b=>handler({RESEND_KEY:key},{_tenantId:'TEST',sessionId:'SES_TEST',regId:'REG_TEST',...b});
  const preview=await run({preview:true});
  assert.equal(preview.to,to);assert.equal(preview.amountText,'700');
  assert.equal(sends+notes+saves,0,'Preview must be side-effect free');
  const send=await run({previewKey:preview.previewKey});
  assert.ok(accepted&&send.success&&send.historySaved&&notes===1&&saves===1,'Official test transport + isolated readback failed');
  assert.ok(row.admin_note.includes('保留原備註')&&(await run({previewKey:preview.previewKey})).alreadySent&&sends===1);
  return {providerAcceptedSyntheticTest:true,realRecipient:false,isolatedAuditAndNote:true,deduplicated:true};
}

export async function stageSingleReminder({get,create,account,commit,expectedVersion,liveDigest,candidateDigest,candidate,mailProof}){
  assert.match(account,/^[a-f0-9]{32}$/);assert.match(commit,/^[a-f0-9]{40}$/);assert.match(expectedVersion,uuid);
  assert.ok(mailProof?.providerAcceptedSyntheticTest===true&&mailProof.realRecipient===false&&mailProof.isolatedAuditAndNote===true,'No isolated mail proof');
  assert.equal(hash(candidate),candidateDigest,'Candidate differs from reviewed SHA-256');
  const base='/accounts/'+account+'/workers',worker='2bl-v7',site=base+'/scripts/'+worker;
  const traffic=async()=>{
    const d=(await get(site+'/deployments')).deployments?.[0];
    assert.match(d?.id??'',uuid);
    assert.equal(d.versions?.length,1);assert.equal(Number(d.versions[0].percentage),100);
    assert.equal(d.versions[0].version_id,expectedVersion,'Official baseline changed');
    return d.id;
  };
  const snapshot=async()=>{
    const [sub,crons,settings]=await Promise.all(['subdomain','schedules','settings'].map(k=>get(site+'/'+k)));
    return stable([sub.enabled,sub.previews_enabled,
      (crons.schedules??crons).map(x=>x.cron).sort(),
      ['logpush','observability','tail_consumers','has_assets','placement','limits','compatibility_date','compatibility_flags','usage_model'].map(k=>settings[k]??null)]);
  };
  const first=await traffic();
  const service=await get(base+'/workers/'+worker);
  assert.ok(service.name===worker&&/^[A-Za-z0-9_-]{1,90}$/.test(service.id||'')&&service.has_assets!==true);
  const endpoint=base+'/workers/'+encodeURIComponent(service.id)+'/versions';
  const getVersion=id=>get(endpoint+'/'+id+'?include=modules,sourcemaps');
  const original=await getVersion(expectedVersion),mod=original.modules?.find(m=>m.name===original.main_module);
  assert.equal(original.id,expectedVersion);assert.equal(hash(Buffer.from(mod.content_base64,'base64')),liveDigest);
  const unchanged=await snapshot();
  const data=versionInput(original,candidate,commit);
  data.annotations={'workers/message':footer+' '+commit.slice(0,12)};
  assert.equal(data.deploy,false);
  assert.equal(await traffic(),first);
  const uploaded=await create(endpoint,data); // Only this inactive-version endpoint.
  assert.match(uploaded?.id??'',uuid);assert.notEqual(uploaded.id,expectedVersion);
  let staged;
  for(let retry=0;retry<5;retry++){
    try{staged=await getVersion(uploaded.id);break;}
    catch(e){if(e.status!==404||retry===4)throw e;await new Promise(r=>setTimeout(r,1400))}
  }
  assert.equal(staged.id,uploaded.id);
  metadataEqual(original,staged);
  const manifest=v=>v.modules.map(m=>[m.name,m.content_type,hash(Buffer.from(m.content_base64,'base64'))]).sort();
  const expected=manifest(original).map(m=>m[0]===mod.name?[m[0],m[1],candidateDigest]:m);
  assert.deepEqual(manifest(staged),expected);
  assert.equal(await traffic(),first);assert.equal(await snapshot(),unchanged);
  return {previousVersion:expectedVersion,stagedVersion:uploaded.id,candidateDigest,activeTrafficChanged:false,bindingsPreserved:true};
}
