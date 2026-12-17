import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// Separate candidate; do not release without real RPC contract and full UI acceptance.
const guardSource="// BUNDLE_SUBMIT_UNCERTAIN_CANDIDATE_V1: in-memory only, no identity storage.\n// This is a UI guard, not a database idempotency guarantee.\nconst bundleSubmitPending=new Map();\nfunction bundleResponseComplete(res){\n  if(!res||res.error||res.success!==true||typeof res.bundleGroupId!=='string'||!res.bundleGroupId.trim())return false;\n  if(!Array.isArray(res.registrations)||!Array.isArray(res.merged))return false;\n  const rows=[...res.registrations,...res.merged];\n  if(!Number.isSafeInteger(res.count)||res.count<1||rows.length!==res.count||res.mergedCount!==res.merged.length)return false;\n  const ids=new Set(),sessions=new Set();\n  for(const row of rows){\n    if(!row||typeof row.id!=='string'||!row.id.trim()||typeof row.sessionId!=='string'||!row.sessionId.trim())return false;\n    ids.add(row.id.trim());sessions.add(row.sessionId.trim());\n  }\n  return ids.size===rows.length&&sessions.size===rows.length;\n}\nfunction bundlePreflightRejection(res){\n  if(!res||typeof res.error!=='string'||res.success===true)return false;\n  // Only reviewed, explicitly pre-RPC messages. Never trust legacy rollback claims.\n  return ['請填寫 Email 與手機','找不到套組','套組沒有綁定場次','套組沒有任何場次可處理',\n    '無法確認套組設定，請聯繫主辦。','套組場次設定異常，請聯繫主辦。',\n    '套組費用設定異常，請聯繫主辦。','無法確認既有報名，請稍後再試或聯繫主辦。',\n    '無法驗證既有報名身分，請聯繫主辦。'].includes(res.error);\n}\nfunction bundleUncertainMessage(res){\n  const ref=typeof res?.error==='string'?res.error.match(/查詢編號：([A-Za-z0-9_-]{1,100})$/)?.[1]:'';\n  return '無法確認套組報名結果，請先至我的紀錄查看，或聯繫主辦核對。勿重複報名或付款。'+(ref?'查詢編號：'+ref:'');\n}\nasync function submitBundleWithUncertaintyGuard(body,post){\n  const key=JSON.stringify([String(TENANT_ID),String(body.bundleId||'')]);\n  if(bundleSubmitPending.has(key))return {error:bundleSubmitPending.get(key)};\n  bundleSubmitPending.set(key,bundleUncertainMessage(null));\n  let res;\n  try{res=await post(body);}catch(_){res=null;}\n  if(bundleResponseComplete(res)||bundlePreflightRejection(res)){\n    bundleSubmitPending.delete(key);\n    return res;\n  }\n  const error=bundleUncertainMessage(res);\n  bundleSubmitPending.set(key,error);\n  return {error};\n}\n";
function once(s,from,to){
  assert.equal(s.split(from).length,2,'Missing or ambiguous reviewed front anchor: '+from);
  return s.replace(from,()=>to);
}
export function buildBundleSubmitGuardCandidate(front){
  let patched=once(front,'function isConfirmedRegistrationResponse(res, action){',guardSource+'\nfunction isConfirmedRegistrationResponse(res, action){');
  patched=once(patched,"    const rows=[...(Array.isArray(res.registrations)?res.registrations:[]),...(Array.isArray(res.merged)?res.merged:[])];\n    return !!res.bundleGroupId && rows.length>0 && rows.every(r=>r&&String(r.id||'').trim());","    return bundleResponseComplete(res);");
  patched=once(patched,'    let res=await apiPost(body);',"    let res=body.action==='registerBundle'?await submitBundleWithUncertaintyGuard(body,apiPost):await apiPost(body);");
  patched=once(patched,'    if(res.error && isAmbiguousRegisterTransportError(res.error)){',"    if(body.action!=='registerBundle' && res.error && isAmbiguousRegisterTransportError(res.error)){");
  patched=once(patched,"    if(res.error){ toast('❌ '+res.error, 8000); showFormError(res.error); restoreBtn(); return false; }","    if(res.error){ toast('❌ '+res.error, 8000); showFormError(body.action==='registerBundle'?escHtml(String(res.error)):res.error); restoreBtn(); return false; }");
  return patched;
}
export async function verifyBundleSubmitGuard(front){
  const patched=buildBundleSubmitGuardCandidate(front);
  const start=patched.indexOf('// BUNDLE_SUBMIT_UNCERTAIN_CANDIDATE_V1');
  const end=patched.indexOf('async function submitReg(ev){',start);
  assert.ok(start>=0&&end>start);
  const factory=new Function('TENANT_ID',patched.slice(start,end)+'\nreturn {submitBundleWithUncertaintyGuard,isConfirmedRegistrationResponse};');
  const body={action:'registerBundle',bundleId:'B1'};
  const good={success:true,bundleGroupId:'G1',count:2,mergedCount:1,registrations:[{id:'R1',sessionId:'S1'}],merged:[{id:'R2',sessionId:'S2'}]};
  const cases=[
    null,{}, {error:'網路錯誤，請稍後再試'}, {error:'送出逾時'}, {error:'套組報名失敗，未建立任何報名：PRIVATE'},
    {error:'無法確認套組報名結果，勿重複報名或付款。查詢編號：BGRP-123'},
    {error:'查詢編號：<script>'}, {...good,count:3}, {...good,mergedCount:0}, {...good,bundleGroupId:' '},
    {...good,merged:[{id:'R1',sessionId:'S2'}]}, {...good,merged:[{id:'R2',sessionId:'S1'}]},
    {...good,merged:[{id:'R2'}]}, {...good,success:'true'}, {...good,registrations:null}
  ];
  for(const response of cases){
    const {submitBundleWithUncertaintyGuard:run,isConfirmedRegistrationResponse:confirmed}=factory('test');
    let calls=0;
    const first=await run(body,async()=>{calls++;return response;});
    assert.match(first.error,/勿重複報名或付款/);
    assert.doesNotMatch(first.error,/PRIVATE|<script>|未建立任何報名/);
    if(response?.error?.endsWith('BGRP-123'))assert.match(first.error,/BGRP-123/);
    assert.deepEqual(await run(body,async()=>{calls++;return good;}),first);
    assert.equal(calls,1);
    assert.equal(confirmed(first,'registerBundle'),false);
    assert.deepEqual(await run({...body,bundleId:'B2'},async()=>good),good);
  }
  const {submitBundleWithUncertaintyGuard:run,isConfirmedRegistrationResponse:confirmed}=factory('test');
  assert.equal(confirmed(good,'registerBundle'),true);
  assert.equal(confirmed({success:true,id:'single'},'register'),true);
  assert.equal(confirmed({success:true,id:'single'},'registerBundle'),false);
  assert.deepEqual(await run(body,async()=>({error:'請填寫 Email 與手機'})),{error:'請填寫 Email 與手機'});
  assert.deepEqual(await run(body,async()=>good),good);
  let resolve,calls=0;
  const pending=run(body,()=>{calls++;return new Promise(r=>resolve=r);});
  assert.match((await run(body,async()=>{calls++;return good;})).error,/勿重複/);
  resolve(good);assert.deepEqual(await pending,good);assert.equal(calls,1);
  assert.match((await run(body,async()=>{throw Error('PRIVATE')})).error,/勿重複/);
  assert.match((await run(body,async()=>good)).error,/勿重複/);
  assert.ok(patched.includes("if(body.action!=='registerBundle' && res.error && isAmbiguousRegisterTransportError(res.error))"));
  return cases.length+4;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log(await verifyBundleSubmitGuard(await readFile(process.argv[2],'utf8')),'bundle front guard cases passed; no production release');
}
