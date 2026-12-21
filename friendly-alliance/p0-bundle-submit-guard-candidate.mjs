import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// Separate candidate; do not release without real RPC contract and full UI acceptance.
const guardSource="// BUNDLE_SUBMIT_UNCERTAIN_CANDIDATE_V1: same-tab reload guard, no identity storage.\n// This is a UI guard, not a database idempotency guarantee.\nconst bundleSubmitPending=new Map();\nconst bundleSubmitStoragePrefix='2bl-p0-bundle-uncertain:';\nfunction bundleResponseComplete(res){\n  if(!res||res.error||res.success!==true||typeof res.bundleGroupId!=='string'||!res.bundleGroupId.trim())return false;\n  if(!Array.isArray(res.registrations)||!Array.isArray(res.merged))return false;\n  const rows=[...res.registrations,...res.merged];\n  if(!Number.isSafeInteger(res.count)||res.count<1||rows.length!==res.count||res.mergedCount!==res.merged.length)return false;\n  const ids=new Set(),sessions=new Set();\n  for(const row of rows){\n    if(!row||typeof row.id!=='string'||!row.id.trim()||typeof row.sessionId!=='string'||!row.sessionId.trim())return false;\n    ids.add(row.id.trim());sessions.add(row.sessionId.trim());\n  }\n  return ids.size===rows.length&&sessions.size===rows.length;\n}\nfunction bundlePreflightRejection(res){\n  if(!res||typeof res.error!=='string'||res.success===true)return false;\n  // Only reviewed, explicitly pre-RPC messages. Never trust legacy rollback claims.\n  return ['請填寫 Email 與手機','找不到套組','套組沒有綁定場次','套組沒有任何場次可處理',\n    '無法確認套組設定，請聯繫主辦。','套組場次設定異常，請聯繫主辦。',\n    '套組費用設定異常，請聯繫主辦。','無法確認既有報名，請稍後再試或聯繫主辦。',\n    '無法驗證既有報名身分，請聯繫主辦。'].includes(res.error);\n}\nfunction bundleUncertainMessage(res){\n  const ref=typeof res?.error==='string'?res.error.match(/查詢編號：([A-Za-z0-9_-]{1,100})$/)?.[1]:'';\n  return '無法確認套組報名結果，請先至我的紀錄查看，或聯繫主辦核對。勿重複報名或付款。'+(ref?'查詢編號：'+ref:'');\n}\nfunction expectedBundleSessionIds(bundles,bundleId,primaryId){\n  if(!Array.isArray(bundles)||typeof bundleId!=='string'||!bundleId.trim())return null;\n  const matches=bundles.filter(b=>b&&String(b.id)===bundleId);\n  if(matches.length!==1||!Array.isArray(matches[0].sessions))return null;\n  const ids=matches[0].sessions.map(s=>typeof s?.id==='string'?s.id.trim():'');\n  return validExpectedBundleIds(ids,primaryId)?ids:null;\n}\nfunction validExpectedBundleIds(ids,primaryId){\n  return Array.isArray(ids)&&ids.length>0&&ids.every(id=>typeof id==='string'&&!!id&&id.trim()===id)&&new Set(ids).size===ids.length&&ids.includes(String(primaryId||''));\n}\nfunction bundleResponseMatchesExpected(res,ids){\n  return bundleResponseComplete(res)&&res.count===ids.length&&[...res.registrations,...res.merged].every(row=>ids.includes(row.sessionId.trim()));\n}\nasync function submitBundleWithUncertaintyGuard(body,post,expectedSessionIds){\n  const key=JSON.stringify([String(TENANT_ID),String(body.bundleId||'')]);\n  const storageKey=bundleSubmitStoragePrefix+key;\n  if(bundleSubmitPending.has(key))return {error:bundleSubmitPending.get(key)};\n  if(!validExpectedBundleIds(expectedSessionIds,body.sessionId))return {error:'無法確認套組場次，請重新開啟報名表或聯繫主辦。'};\n  const expected=expectedSessionIds.slice();\n  // Persist only an opaque fixed marker keyed by public tenant and bundle IDs.\n  // If storage is unavailable, fail before sending rather than silently losing reload protection.\n  try{\n    if(sessionStorage.getItem(storageKey)!==null)return {error:bundleUncertainMessage(null)};\n    sessionStorage.setItem(storageKey,'pending');\n    if(sessionStorage.getItem(storageKey)!=='pending')throw Error('storage unavailable');\n  }catch(_){return {error:'此瀏覽器無法保留套組送件安全紀錄，尚未送出報名，請聯繫主辦。'};}\n  bundleSubmitPending.set(key,bundleUncertainMessage(null));\n  let res;\n  try{res=await post(body);}catch(_){res=null;}\n  if(bundleResponseMatchesExpected(res,expected)||bundlePreflightRejection(res)){\n    // Clear only after a complete matching success or explicit pre-RPC rejection.\n    // A failed clear is conservative: the persisted marker will keep blocking retries.\n    try{sessionStorage.removeItem(storageKey);}catch(_){}\n    bundleSubmitPending.delete(key);\n    return res;\n  }\n  const error=bundleUncertainMessage(res);\n  bundleSubmitPending.set(key,error);\n  return {error};\n}\n";
function once(s,from,to){
  assert.equal(s.split(from).length,2,'Missing or ambiguous reviewed front anchor: '+from);
  return s.replace(from,()=>to);
}
export function buildBundleSubmitGuardCandidate(front){
  let patched=once(front,'function isConfirmedRegistrationResponse(res, action){',guardSource+'\nfunction isConfirmedRegistrationResponse(res, action){');
  patched=once(patched,"    const rows=[...(Array.isArray(res.registrations)?res.registrations:[]),...(Array.isArray(res.merged)?res.merged:[])];\n    return !!res.bundleGroupId && rows.length>0 && rows.every(r=>r&&String(r.id||'').trim());","    return bundleResponseComplete(res);");
  patched=once(patched,"    if(ST.bundleAddon){ body.action='registerBundle'; body.bundleId=ST.bundleAddon; }","    const expectedBundleSessions=ST.bundleAddon?expectedBundleSessionIds(ST.bundles,String(ST.bundleAddon),s.id):null;\n    if(ST.bundleAddon){ body.action='registerBundle'; body.bundleId=ST.bundleAddon; }");
  patched=once(patched,'    let res=await apiPost(body);',"    let res=body.action==='registerBundle'?await submitBundleWithUncertaintyGuard(body,apiPost,expectedBundleSessions):await apiPost(body);");
  patched=once(patched,'    if(res.error && isAmbiguousRegisterTransportError(res.error)){',"    if(body.action!=='registerBundle' && res.error && isAmbiguousRegisterTransportError(res.error)){");
  patched=once(patched,"    if(res.error){ toast('❌ '+res.error, 8000); showFormError(res.error); restoreBtn(); return false; }","    if(res.error){ toast('❌ '+res.error, 8000); showFormError(body.action==='registerBundle'?escHtml(String(res.error)):res.error); restoreBtn(); return false; }");
  return patched;
}
export async function verifyBundleSubmitGuard(front){
  const patched=buildBundleSubmitGuardCandidate(front);
  const start=patched.indexOf('// BUNDLE_SUBMIT_UNCERTAIN_CANDIDATE_V1');
  const end=patched.indexOf('async function submitReg(ev){',start);
  assert.ok(start>=0&&end>start);
  const makeStorage=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),data};};
  const buildFactory=new Function('TENANT_ID','sessionStorage',patched.slice(start,end)+'\nreturn {submitBundleWithUncertaintyGuard:(body,post)=>submitBundleWithUncertaintyGuard(body,post,["S1","S2"]),raw:submitBundleWithUncertaintyGuard,expectedBundleSessionIds,isConfirmedRegistrationResponse};');
  const factory=(tenant,storage=makeStorage())=>buildFactory(tenant,storage);
  const body={action:'registerBundle',bundleId:'B1',sessionId:'S1'};
  const good={success:true,bundleGroupId:'G1',count:2,mergedCount:1,registrations:[{id:'R1',sessionId:'S1'}],merged:[{id:'R2',sessionId:'S2'}]};
  const cases=[
    null,{}, {error:'網路錯誤，請稍後再試'}, {error:'送出逾時'}, {error:'套組報名失敗，未建立任何報名：PRIVATE'},
    {error:'無法確認套組報名結果，勿重複報名或付款。查詢編號：BGRP-123'},
    {error:'查詢編號：<script>'}, {...good,count:3}, {...good,mergedCount:0}, {...good,bundleGroupId:' '},
    {...good,merged:[{id:'R1',sessionId:'S2'}]}, {...good,merged:[{id:'R2',sessionId:'S1'}]},
    {...good,merged:[{id:'R2'}]}, {...good,success:'true'}, {...good,registrations:null},
    {...good,count:1,mergedCount:0,merged:[]}, {...good,merged:[{id:'R2',sessionId:'S3'}]},
    {...good,count:3,registrations:[...good.registrations,{id:'R3',sessionId:'S3'}]}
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
  const {raw,expectedBundleSessionIds:expected}=factory('test');
  const bundles=[{id:'B1',sessions:[{id:'S1'},{id:'S2'}]}];
  assert.deepEqual(expected(bundles,'B1','S1'),['S1','S2']);
  for(const invalid of [null,[],[bundles[0],bundles[0]], [{id:'B1',sessions:[{id:'S1'},{id:'S1'}]}],[{id:'B1',sessions:[{id:'S2'}]}],[{id:'B1',sessions:[{id:'S1'},{}]}]]){
    assert.equal(expected(invalid,'B1','S1'),null);
  }
  let invalidPosts=0;
  for(const ids of [null,[],['S1','S1'],['S2'],['S1',''],['S1',' S2']]){
    assert.match((await raw(body,async()=>{invalidPosts++;return good;},ids)).error,/無法確認套組場次/);
  }
  assert.equal(invalidPosts,0);
  const snapshot=['S1','S2'];
  assert.deepEqual(await raw(body,async()=>{snapshot[1]='S3';return good;},snapshot),good);
  assert.deepEqual(await raw(body,async()=>({...good,registrations:good.merged,merged:good.registrations}),['S2','S1']),{...good,registrations:good.merged,merged:good.registrations});
  assert.ok(patched.includes("submitBundleWithUncertaintyGuard(body,apiPost,expectedBundleSessions)"));
  const persisted=makeStorage();
  const firstPage=factory('test',persisted);
  assert.match((await firstPage.raw(body,async()=>null,['S1','S2'])).error,/勿重複/);
  assert.deepEqual([...persisted.data], [['2bl-p0-bundle-uncertain:'+JSON.stringify(['test','B1']),'pending']]);
  const reloaded=factory('test',persisted);let reloadPosts=0;
  assert.match((await reloaded.raw(body,async()=>{reloadPosts++;return good;},['S1','S2'])).error,/勿重複/);
  assert.equal(reloadPosts,0);
  assert.deepEqual(await reloaded.raw({...body,bundleId:'B2'},async()=>good,['S1','S2']),good);
  assert.equal(persisted.data.size,1);
  assert.deepEqual(await factory('other',persisted).raw(body,async()=>good,['S1','S2']),good);
  assert.equal(persisted.data.size,1);
  const rejected=makeStorage();
  assert.deepEqual(await factory('test',rejected).raw(body,async()=>({error:'找不到套組'}),['S1','S2']),{error:'找不到套組'});
  assert.equal(rejected.data.size,0);
  assert.deepEqual(await factory('test',rejected).raw(body,async()=>good,['S1','S2']),good);
  assert.equal(rejected.data.size,0);
  for(const storage of [{getItem(){throw Error('disabled');}},{getItem:()=>null,setItem(){throw Error('quota');}},{getItem:()=>null,setItem(){}}]){
    assert.match((await factory('test',storage).raw(body,async()=>{reloadPosts++;return good;},['S1','S2'])).error,/尚未送出報名/);
  }
  assert.equal(reloadPosts,0);
  return cases.length+4+15+8;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log(await verifyBundleSubmitGuard(await readFile(process.argv[2],'utf8')),'bundle front guard cases passed; no production release');
}
