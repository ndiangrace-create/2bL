// Source-excerpt test harness, NOT an active Worker replacement.
// hRegister and hRegisterBundle from tracked worker.js blob 8e7d23a56a3a33f51d929d5e09b7bb236ca551a3,
// with four source-pinned native signing hook replacements from patch-tracked-native.mjs.
// All dependency functions supplied by isolated fixture.
import {stageNativeHook,afterNativeHook} from './native-integration.mjs';
import {signingDisclosure} from './privacy-canonical.mjs';
export function makeTrackedNativeRegistrationHandlers(deps){
const {normEmail,normPhone,dbGet,findActiveRegForSession,getSessionRow,calcEquipTotal,safeJson,safeNum,genId,prepareRegistration,dbRpc,verifyMemberSessionToken,hGetSessionAgreement,finalizeRegistrationSafely,jsonOk,jsonErr,logError,dbInsert}=deps;
async function hRegisterBundle(env, b, ctx) {
  const T = b._tenantId;
  b.email = normEmail(b.email);
  b.phone = normPhone(b.phone);
  if (!b.email || !b.phone) return jsonErr('請填寫 Email 與手機');

  const bundleId = String(b.bundleId || '');
  const rows = await dbGet(env, 'session_bundles', `tenant_id=eq.${T}&id=eq.${encodeURIComponent(bundleId)}&active=eq.true&select=*`);
  if (!rows.length) return jsonErr('找不到套組');
  const bundle = rows[0];
  const sids = String(bundle.session_ids || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!sids.length) return jsonErr('套組沒有綁定場次');
  const groupId = genId('BGRP');

  // 套組場地費分攤：每一場的「應收」都是同一個數字，主辦拆帳才對得起來。
  const _btot = Number(bundle.bundle_price) || 0;
  const _bper = Math.floor(_btot / sids.length);
  const _brem = _btot - _bper * sids.length;
  const shareOf = i => _bper + (i === 0 ? _brem : 0);

  // 1) 全部先算好，此階段一個字都不寫資料庫。任一場不過就整組退回。
  //    已經單場報過的場次 → 併入（不重報、不退費，避免手續費）。
  const preps = [];   // 要新建的
  const merges = [];  // 要併入的既有報名
  for (let i = 0; i < sids.length; i++) {
    const sid = sids[i];
    const existing = await findActiveRegForSession(env, T, sid, b.email);

    if (existing) {
      if (String(existing.bundle_group_id || '').trim()) {
        return jsonErr('您在「' + sid + '」的報名已屬於其他套組，請聯繫主辦協助處理。');
      }
      const ses = await getSessionRow(env, sid, T);
      if (!ses) return jsonErr('找不到場次 ' + sid);
      // 應收重寫 = 套組分攤價 + 這筆自己的押金／設備／加購（設備費用同一套公式重算，不另寫一份）
      const equipTotal = calcEquipTotal(safeJson(existing.equipment_json, {}), ses.equip_json,
                                        safeNum(existing.stall_count) || 1, ses.basic_equip || '');
      const newTotal = shareOf(i) + safeNum(existing.deposit) + equipTotal + safeNum(existing.addon_amount);
      const paid = safeNum(existing.paid_amount);
      // 實收 >= 新應收 → 仍是已繳費；否則退回未繳費，差額（應收−已繳）由攤友補繳。
      // paid_amount 完全不碰：他付過的錢不可以被改寫。
      const payStatus = newTotal <= 0 ? '免費' : (paid >= newTotal ? '已繳費' : '未繳費');
      merges.push({
        id: existing.id, bundle_id: bundleId, bundle_group_id: groupId,
        amount: newTotal, total_amount: newTotal, payment_status: payStatus,
        _sessionId: sid, _paid: paid, _due: Math.max(0, newTotal - paid),
      });
      continue;
    }

    const bb = Object.assign({}, b, { sessionId: sid, bundleId, bundleGroupId: groupId, bundleFee: shareOf(i) });
    // BUNDLE_DATES_FIX_20260726：組合的「非主場」不可沿用主場 b.selectedDates（那是別場的日期，
    // 會導致第二場日期/費用算錯、顯示只剩一天）。改用該場自己 dates_json 的全部日期。
    if (String(sid) !== String(b.sessionId)) {
      try {
        const _ses = await getSessionRow(env, sid, T);
        bb.selectedDates = safeJson(_ses && _ses.dates_json, []).map(function(d){ return d && (d.date||d.day); }).filter(Boolean);
      } catch(_e){ bb.selectedDates = []; }
    }
    const prep = await prepareRegistration(env, bb);
    if (prep.error) return jsonErr('套組報名失敗：' + prep.error);
    preps.push({ bb, prep });
  }

  if (!preps.length && !merges.length) return jsonErr('套組沒有任何場次可處理');

  for(const x of preps){
    const version=x.bb.sessionId===b.sessionId?b.agreementVersion:b.agreementVersions?.[x.bb.sessionId];
    x.signingPending=await stageNativeHook(env,{...x.bb,agreementVersion:version},x.prep,{dbRpc,verifyMemberSessionToken,hGetSessionAgreement,disclosure:signingDisclosure});
    if(x.signingPending.error)return jsonErr('套組合約已更新或無法確認，請重新讀取後再報名');
  }
  // 2) 單一資料庫交易：鎖場次 → 驗名額 → 更新 current_count → 改寫舊筆 → 插入新筆。
  //    任一步失敗，PostgreSQL 自動 rollback：不會半套報名、不會半套名額、不會改到一半的金額。
  let res;
  try {
    res = await dbRpc(env, 'create_bundle_registrations_atomic', {
      p_tenant_id: T,
      p_bundle_group_id: groupId,
      p_rows: preps.map(x => x.prep.row),
      p_merges: merges.map(m => ({
        id: m.id, bundle_id: m.bundle_id, bundle_group_id: m.bundle_group_id,
        amount: m.amount, total_amount: m.total_amount, payment_status: m.payment_status,
      })),
    });
  } catch(e) {
    console.error('bundle atomic RPC failed:', e && e.message); logError(env, {source:'hRegisterBundle', message:'bundle atomic RPC failed:', error:e && e.message});
    return jsonErr('套組報名失敗，未建立任何報名：' + ((e && e.message) || '資料庫交易失敗'));
  }
  if (!res || res.ok === false) {
    return jsonErr('套組報名失敗，未建立任何報名：' + ((res && res.error) || '名額不足'));
  }

  // 3) 交易成功後，才做非交易性的後續（財務明細、會員、攤位、寄信）。
  //    絕不可提早，否則失敗時信已經寄出去了。
  for (const { bb, prep } of preps) {
    await finalizeRegistrationSafely(env, T, bb, prep.ses, prep.id, prep.meta, ctx);
  }

  const dueTotal = merges.reduce((n, m) => n + m._due, 0)
                 + preps.reduce((n, x) => n + x.prep.meta.total, 0);
  return jsonOk({
    success: true, bundleGroupId: groupId, count: sids.length,
    mergedCount: merges.length,
    dueTotal,
    registrations: await Promise.all(preps.map(async x => ({ id: x.prep.id, sessionId: x.bb.sessionId, status: x.prep.meta.status, total: x.prep.meta.total,...await afterNativeHook(env,x.signingPending,dbRpc) }))),
    merged: merges.map(m => ({ id: m.id, sessionId: m._sessionId, total: m.total_amount, paid: m._paid, due: m._due })),
  });
}

async function hRegister(env, b, ctx) {
  const TENANT = (b && b._tenantId) ;  // M-02：tenant 已由路由層驗證（見 routeGet/routePost）
  const prep = await prepareRegistration(env, b);
  if (prep.error) return jsonErr(prep.error);
  const { ses, id, row, meta } = prep;
  const signingPending=await stageNativeHook(env,b,prep,{dbRpc,verifyMemberSessionToken,hGetSessionAgreement,disclosure:signingDisclosure});
  if(signingPending.error)return jsonErr('合約已更新或無法確認，請重新讀取後再報名');

  // M-01：insert 之前原子鎖定名額。
  // B-05：舊寫法 if (!b.bundleGroupId && claim 失敗) 會讓套組情境略過這道檢查。claim 失敗永遠要擋。
  const claimResult = await dbRpc(env, 'claim_session_slot', {
    p_tenant_id: TENANT, p_session_id: b.sessionId, p_stall_count: meta.stallCount
  });
  if (!claimResult || claimResult.ok === false) {
    return jsonErr(claimResult ? (claimResult.error || '名額不足') : '名額鎖定失敗，請稍後再試');
  }

  try {
    await dbInsert(env, 'registrations', row);
  } catch(e) {
    console.error('DB INSERT registrations failed:', e && e.message ? e.message : e); logError(env, {source:'hRegister', message:'DB INSERT registrations failed:', error:e && e.message ? e.message : e});
    // FIX-02：registrations 寫入失敗，把名額還回去
    try {
      await dbRpc(env, 'release_session_slot', {
        p_tenant_id: TENANT, p_session_id: b.sessionId, p_stall_count: meta.stallCount
      });
    } catch(re) { console.error('release_session_slot failed after register error', re&&re.message); logError(env, {source:'hRegister', message:'release_session_slot failed after register error', error:re&&re.message}); }
    return jsonErr('報名建立失敗，請稍後再試（名額已釋放）');
  }

  await finalizeRegistrationSafely(env, TENANT, b, ses, id, meta, ctx);
  return jsonOk({success:true, ok:true, id, status:meta.status, total:meta.total,...await afterNativeHook(env,signingPending,dbRpc)});
}



return {hRegister,hRegisterBundle};
}
