// Independent candidate composition against fingerprint-checked current main.
// Not imported by the production Worker, not a migration, not a deployable bundle.
// Only NEW single and two-leg registrations; historical merges and manual/paid paths excluded.
import {buildNewRegistrationCandidate,buildBundlePricingBoundaryCandidate,buildBundleOwnershipCandidate} from './p0-new-registration-candidate.mjs';

function section(source,start,end){
 const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
 if(a<0||b<a)throw Error('Missing reviewed anchor '+start);
 return source.slice(a,b);
}
function once(source,from,to){
 if(source.split(from).length!==2)throw Error('Ambiguous reviewed anchor '+from);
 return source.replace(from,()=>to);
}
const unknown='無法確認報名結果，請先至我的報名查看紀錄或聯繫主辦，勿重複報名或付款。查詢編號：';
const rejectionCodes=['identity-required','row-identity-invalid','new-row-finance-invalid','new-row-lifecycle-invalid','event-binding-changed','session-closed','capacity-exceeded','day-config-invalid','day-selection-invalid','day-capacity-exceeded','duplicate-registration','transaction-rejected','merge-review-required','rows-required','two-new-rows-required','duplicate-input','bundle-group-already-used','bundle-inactive','bundle-session-changed'];

export function buildAtomicRouteCandidate(input){
 let {front,worker}=buildNewRegistrationCandidate(input);
 worker=buildBundlePricingBoundaryCandidate(worker);
 worker=buildBundleOwnershipCandidate(worker);
 // Independent fail-closed read boundary. Do not interpret member or tenant
 // read failures as an absent row, and use the same verified member for fast-pass.
 // This is a read-time guard, NOT an in-transaction member/settings lock.
 const prep=section(worker,'async function prepareRegistration(','// 交易成功之後才跑。');
 const oldIdentity=section(prep,'  // H-02：','  // 重複報名檢查：');
 const identity=[
  "  try {",
  "    const tsRows=await dbGet(env,'tenant_settings','tenant_id=eq.'+encodeURIComponent(TENANT)+'&select=tenant_id,module_flags_json&limit=2');",
  "    if(!Array.isArray(tsRows)||tsRows.length>1||tsRows.some(r=>!r||r.tenant_id!==TENANT))throw Error('tenant settings ambiguous');",
  "    const raw=tsRows[0]?.module_flags_json;",
  "    const mf=raw==null?{}:typeof raw==='string'?JSON.parse(raw):raw;",
  "    if(!mf||typeof mf!=='object'||Array.isArray(mf))throw Error('tenant settings invalid');",
  "    if(mf.requireSocialLinks===true&&TENANT!=='tuibile'){",
  "      const hasSocial=String(b.fb||b.fb_url||'').trim()||String(b.ig||b.ig_url||'').trim()||String(b.collabUrl||b.collab_url||b.website||b.web||'').trim();",
  "      if(!hasSocial)return {error:'FB、IG 或官網至少需要填寫一項'};",
  "    }",
  "  } catch(_) { return {error:'暫時無法核對報名設定，本次未送出，請稍後再試。'}; }",
  "  let verifiedMember=null;",
  "  try {",
  "    const rows=await dbGet(env,'members','tenant_id=eq.'+encodeURIComponent(TENANT)+'&email=ilike.'+encodeURIComponent(b.email)+'&select=tenant_id,email,phone,fast_pass&limit=2');",
  "    if(!Array.isArray(rows)||rows.length>1||rows.some(r=>!r||r.tenant_id!==TENANT||normEmail(r.email)!==b.email))throw Error('member lookup ambiguous');",
  "    verifiedMember=rows[0]||null;",
  "    if(verifiedMember&&(!String(verifiedMember.phone||'').trim()||!phoneMatches(verifiedMember.phone,b.phone)))return {error:'此 Email 已有會員資料，但手機不一致。請使用原報名手機登入，或聯繫主辦協助。'};",
  "  } catch(_) { return {error:'暫時無法核對會員資料，本次未送出，請稍後再試。'}; }",
  ""
 ].join('\n');
 const oldFastPass=section(prep,'  let fastPass = false;','  const status =');
 const checkedPrep=once(once(prep,oldIdentity,identity+'\n'),oldFastPass,
  "  const fastPass=!!(needReview&&verifiedMember&&(verifiedMember.fast_pass===true||verifiedMember.fast_pass==='true'));\n");
 worker=once(worker,prep,checkedPrep);
 const single=section(worker,'async function hRegister(env, b, ctx) {','async function createRegistrationFinanceRecords(');
 const txn=section(single,'  // M-01：insert 之前原子鎖定名額。','  await finalizeRegistrationSafely(');
 const replacement=[
  "  let result;",
  "  try { result=await dbRpc(env,'create_registration_finance_guard_candidate',{p_tenant_id:TENANT,p_row:row,p_session_snapshot:ses,p_finance:{fee:meta.fee,equipment:meta.equipTotal}}); }",
  "  catch (_) { logError(env,{tenantId:TENANT,source:'hRegister',message:'Single RPC outcome unknown',detail:{registrationId:id}}); return jsonErr("+JSON.stringify(unknown)+"+id); }",
  "  if(result?.ok===false && ['quote-config-changed','quote-snapshot-invalid'].includes(result.code)) return jsonErr('場次設定已更新，本次未成立，請重新確認報名費用與條件。');",
  "  if(result?.ok===false && result.code==='registration-window-closed') return jsonErr('報名時段已關閉或暫停，本次未成立，請重新確認開放時間。');",
  "  if(result && !Array.isArray(result) && result.ok===false && "+JSON.stringify(rejectionCodes)+".includes(result.code)) return jsonErr('本次報名未成立，請確認場次、日期、名額及既有報名後再試。');",
  "  if(!result||Array.isArray(result)||result.ok!==true||result.created!==1||result.id!==id||result.financeCommitted!==true){ logError(env,{tenantId:TENANT,source:'hRegister',message:'Single RPC success not confirmed',detail:{registrationId:id}}); return jsonErr("+JSON.stringify(unknown)+"+id); }",
  ""
 ].join('\n');
 worker=once(worker,single,once(once(single,txn,replacement),'await finalizeRegistrationSafely(env, TENANT, b, ses, id, meta, ctx);','await finalizeRegistrationSafely(env, TENANT, b, ses, id, {...meta,financeCommitted:true}, ctx);'));
 let bundle=section(worker,'async function hRegisterBundle(env, b, ctx) {','async function hRegister(env, b, ctx) {');
 const original=bundle;
 bundle=once(bundle,"if (!sids.length||new Set(sids).size!==sids.length)","if (sids.length!==2||new Set(sids).size!==2||!sids.includes(String(b.sessionId)))");
 const legacy=section(bundle,'    if (existing) {','    const bb =');
 bundle=once(bundle,legacy,"    if (existing) return jsonErr('此套組包含既有報名，請聯繫主辦人工核對；不會改寫原報名或付款。');\n\n");
 bundle=once(bundle,"dbRpc(env, 'create_bundle_registrations_atomic', {","dbRpc(env, 'create_bundle_finance_guard_candidate', {");
 bundle=once(bundle,"      p_rows: preps.map(x => x.prep.row),","      p_rows: preps.map(x => x.prep.row),\n      p_session_snapshots: Object.fromEntries(preps.map(x=>[x.prep.row.session_id,x.prep.ses])),\n      p_bundle_snapshot: bundle,\n      p_finance: Object.fromEntries(preps.map(x=>[x.prep.id,{fee:x.prep.meta.fee,equipment:x.prep.meta.equipTotal}])),");
 bundle=once(bundle,"    preps.push({ bb, prep });","    if(String(sid)!==String(b.sessionId) && JSON.stringify(bb.selectedDates)!==JSON.stringify(safeJson(prep.ses.dates_json,[]).map(d=>d&&(d.date||d.day)).filter(Boolean))) return jsonErr('場次日期已更新，本次未成立，請重新確認報名條件。');\n    preps.push({ bb, prep });");
 const guard="  if (!res || Array.isArray(res) || res.ok !== true) {";
 bundle=once(bundle,guard,
  "  if(res?.ok===false && ['quote-config-changed','quote-snapshot-invalid'].includes(res.code)) return jsonErr('場次或套組設定已更新，本次未成立，請重新確認報名費用與條件。');\n"+
  "  if(res?.ok===false && res.code==='registration-window-closed') return jsonErr('套組場次報名時段已關閉或暫停，本次未成立，請重新確認開放時間。');\n"+
  "  if(res && !Array.isArray(res) && res.ok===false && "+JSON.stringify(rejectionCodes)+".includes(res.code)) return jsonErr('本次套組報名未成立，請確認場次、日期、名額及既有報名後再試。');\n"+
  "  if (!res || Array.isArray(res) || res.ok !== true || res.created!==2 || res.financeCommitted!==true || res.bundleGroupId!==groupId || !Array.isArray(res.ids) || res.ids.length!==2 || JSON.stringify([...res.ids].sort())!==JSON.stringify(preps.map(x=>x.prep.id).sort())) {");
 bundle=once(bundle,'await finalizeRegistrationSafely(env, T, bb, prep.ses, prep.id, prep.meta, ctx);','await finalizeRegistrationSafely(env, T, bb, prep.ses, prep.id, {...prep.meta,financeCommitted:true}, ctx);');
 worker=once(worker,original,bundle);
 // Only the two confirmed candidate paths set this internal meta flag.
 const finalize=section(worker,'async function finalizeRegistration(','async function finalizeRegistrationSafely(');
 worker=once(worker,finalize,once(finalize,'await createRegistrationFinanceRecords(','if(meta.financeCommitted!==true) await createRegistrationFinanceRecords('));
 return {front,worker};
}

// Execute extracted real main handler bodies plus the candidate composition in CI.
// The caller supplies an explicitly loopback-only DB adapter and a side-effect spy.
// This does NOT exercise routePost, authentication middleware, mail, member synchronization or seat holds.
export function makeAtomicRouteHarness(input,deps){
 const {worker}=buildAtomicRouteCandidate(input);
 const source=[
  section(worker,'function safeNum(','// M-01：adjustSessionCurrentCount'),
  section(worker,'function safeJson(','function getDisplayName('),
  section(worker,'function cleanEventId(','// ── SECTION 3:'),
  section(worker,'function normEmail(','// PROFILE_COMPLETE_FIX_20260726'),
  section(worker,'function calcFee(','// ── SECTION 9:'),
  section(worker,'function moduleAllows(','// 交易成功之後才跑。'),
  section(worker,'async function findActiveRegForBundleCandidate(','async function createRegistrationFinanceRecords(')
 ].join('\n');
 return new Function('deps',
  'const {getSessionRow,dbGet,dbRpc,genId,nowIso,finalizeRegistrationSafely,jsonErr,jsonOk,logError,console}=deps;\n'+source+'\nreturn {hRegister,hRegisterBundle};'
 )(deps);
}
