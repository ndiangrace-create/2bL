// Isolated composition for NEW registrations only. Never deploy or generate release output.
// The existing bundle merge, manual backfill and historical calculator are deliberately unchanged.
// Run against the reviewed main pair; both imported builders enforce Git blob hashes.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {buildModuleGateCandidate} from './p0-module-gate-candidate.mjs';
import {buildFeeFlagCandidate} from './p0-fee-flag-candidate.mjs';

function section(s,a,b){
  const i=s.indexOf(a),j=s.indexOf(b,i+a.length);
  if(i<0||j<=i)throw Error('Missing reviewed anchor: '+a);
  return s.slice(i,j);
}
function replaceOnce(s,a,b){
  if(s.split(a).length!==2)throw Error('Ambiguous reviewed anchor: '+a);
  return s.replace(a,()=>b);
}
export function buildNewRegistrationCandidate(input){
  const gate=buildModuleGateCandidate(input);
  const fee=buildFeeFlagCandidate(input);
  let front=gate.front;
  for(const [a,b] of [
    ["if(v&&v.open){\n      const inclTotal=frontEquipFreeTotal","if(v&&publicSessionOpenFlag(v.open)){\n      const inclTotal=frontEquipFreeTotal"],
    ["if(a && a.open===true) addonTotal+=","if(a && publicSessionOpenFlag(a.open)) addonTotal+="],
    ["if(!v||!v.open) return;\n    const _stalls=","if(!v||!publicSessionOpenFlag(v.open)) return;\n    const _stalls="]
  ])front=replaceOnce(front,a,b);
  // Do not change the shared legacy calculator: it is also used to reprice existing bundle rows.
  const newCalc=section(fee.worker,'function calcEquipTotal(','// ── SECTION 9:')
    .replace('function calcEquipTotal(','function calcNewRegistrationEquipTotal(');
  const oldPrep=section(gate.worker,'async function prepareRegistration(','// 交易成功之後才跑。');
  let prep=replaceOnce(oldPrep,'const equipTotal = calcEquipTotal(','const equipTotal = calcNewRegistrationEquipTotal(');
  prep=replaceOnce(prep,"if(a&&a.open===true) addonTotal+=","if(a&&(a.open===true||a.open==='true')) addonTotal+=");
  const worker=replaceOnce(gate.worker,oldPrep,newCalc+prep);
  for(const [a,b] of [
    ['function effectiveEquipIncl(','// ── SECTION 9:'],
    ['async function _adminManualPreview(','async function hMemberNotifications('],
    ['async function hRegisterBundle(','async function hRegister(']
  ])assert.equal(section(worker,a,b),section(input.worker,a,b),'Legacy boundary '+a);
  return {front,worker};
}

export async function verifyNewRegistrationCandidate(input){
  const built=buildNewRegistrationCandidate(input);
  const helpers=section(built.front,'function moduleAllows(','function renderDynFormFull(');
  const predicate=section(built.front,'function publicSessionOpenFlag(value)','\n');
  const quote=section(built.front,'  let equipTotal=0;\n  Object.entries(visibleEquip(s))','  let _bfee=');
  const quoteFn=new Function('s','ST','frontEquipFreeTotal','stalls',helpers+'\n'+predicate+'\n'+quote+'\nreturn [equipTotal,addonTotal];');
  const workerHelpers=section(built.worker,'function moduleAllows(','// 交易成功之後才跑。');
  const legacy=section(built.worker,'function effectiveEquipIncl(','// ── SECTION 9:');
  const prepareFactory=new Function('getSessionRow','dbGet','normEmail','normPhone','registrationAvailability','agreementRequiredOn','safeJson','safeNum','calcFee','genId','cleanEventId','nowIso',legacy+'\n'+workerHelpers+'\nreturn prepareRegistration;');
  let count=0;
  for(const flag of [true,'true',false,'false',undefined,null,0,1,'TRUE']){
    for(const modules of [{equipment:true,addons:true},{equipment:false,addons:true},{equipment:true,addons:false},{equipment:'false',addons:'false'}]){
      for(const json of [false,true]){
        const equip={desk:{open:flag,incl:1,price:50}},addons=[{open:flag,price:20}];
        const s={type:'市集場次',deposit:500,modules_json:json?JSON.stringify(modules):modules,equip_json:json?JSON.stringify(equip):equip,addons_json:json?JSON.stringify(addons):addons};
        const eqOff=modules.equipment===false||modules.equipment==='false';
        const adOff=modules.addons===false||modules.addons==='false';
        const enabled=flag===true||flag==='true';
        const ST={equipQty:{desk:eqOff?0:3},addonQty:{0:adOff?0:2}};
        const expected=[enabled&&!eqOff?50:0,enabled&&!adOff?40:0];
        const read=async()=>[];
        const prepare=prepareFactory(async()=>s,read,v=>v,v=>v,()=>({open:true}),()=>false,(v,d)=>v==null?d:typeof v==='string'?JSON.parse(v):v,v=>Number(v)||0,()=>750,()=> 'TEST',()=>null,()=> '2027-01-01');
        const payload={_tenantId:'test',sessionId:'test',email:'test@example.invalid',phone:'000',stallCount:2,equip:ST.equipQty,addonQty:ST.addonQty};
        const front=quoteFn({modules:s.modules_json,equip,addons},ST,(_k,d,_s,n)=>d.incl*n,2);
        assert.deepEqual(front,expected);
        for(const bundle of [false,true]){
          const result=await prepare({}, {...payload,...(bundle?{bundleGroupId:'test',bundleFee:650}:{})});
          assert.equal(result.error,undefined);
          assert.deepEqual([result.meta.equipTotal,result.meta.addonTotal],expected);
          assert.equal(result.row.amount,(bundle?650:750)+500+expected[0]+expected[1]);
          count++;
        }
        if(eqOff)assert.ok((await prepare({}, {...payload,equip:{desk:3}})).error);
        if(adOff)assert.ok((await prepare({}, {...payload,addonQty:{0:2}})).error);
      }
    }
  }
  return count;
}

export async function verifyBundleHandlerCandidate(input){
  const built=buildNewRegistrationCandidate(input);
  const legacy=section(built.worker,'function effectiveEquipIncl(','// ── SECTION 9:');
  const helpers=section(built.worker,'function moduleAllows(','// 交易成功之後才跑。');
  const handler=section(built.worker,'async function hRegisterBundle(','async function hRegister(');
  const factory=new Function('deps','const {getSessionRow,dbGet,normEmail,normPhone,registrationAvailability,agreementRequiredOn,safeJson,safeNum,calcFee,genId,cleanEventId,nowIso,findActiveRegForSession,dbRpc,finalizeRegistrationSafely,jsonErr,jsonOk,logError,console}=deps;\n'+legacy+'\n'+helpers+'\n'+handler+'\nreturn hRegisterBundle;');
  const scenarios=['all-new','mixed','closed-second','already-bundled','rpc-rejected','rpc-throws','all-existing'];
  for(const scenario of scenarios){
    const events=[],calls=[],finals=[];
    const sessions={
      A:{type:'市集場次',deposit:500,dates_json:[{date:'2027-01-16'}],modules_json:{equipment:true,addons:true},equip_json:{desk:{open:'false',price:50,incl:1}},addons_json:[{open:'true',price:20}]},
      B:{type:'市集場次',deposit:300,dates_json:[{date:'2027-02-13'},{date:'2027-02-14'}],modules_json:{equipment:scenario!=='closed-second',addons:true},equip_json:{desk:{open:'true',price:80,incl:1}},addons_json:[{open:true,price:30}]}
    };
    const old={id:'OLD-A',deposit:500,equipment_json:{desk:2},stall_count:1,addon_amount:70,paid_amount:1300,bundle_group_id:scenario==='already-bundled'?'OTHER':''};
    const oldB={id:'OLD-B',deposit:300,equipment_json:{desk:1},stall_count:1,addon_amount:0,paid_amount:100,bundle_group_id:''};
    const oldSnapshot=JSON.stringify([old,oldB]);
    let seq=0;
    const run=factory({
      getSessionRow:async(_e,id,t)=>{assert.equal(t,'tenant-test');return sessions[id]},
      dbGet:async(_e,table)=>table==='session_bundles'?[{session_ids:'A,B',bundle_price:1301}]:[],
      normEmail:v=>v,normPhone:v=>v,registrationAvailability:()=>({open:true}),agreementRequiredOn:()=>false,
      safeJson:(v,d)=>v==null?d:typeof v==='string'?JSON.parse(v):v,safeNum:v=>Number(v)||0,
      calcFee:()=>{throw Error('bundle must use allocated fee')},genId:prefix=>prefix+'-'+(++seq),cleanEventId:()=>null,nowIso:()=> '2027-01-01',
      findActiveRegForSession:async(_e,t,id)=>{assert.equal(t,'tenant-test');return id==='A'&&['mixed','already-bundled','all-existing'].includes(scenario)?old:id==='B'&&scenario==='all-existing'?oldB:null},
      dbRpc:async(_e,name,p)=>{events.push('rpc');assert.equal(name,'create_bundle_registrations_atomic');calls.push(p);if(scenario==='rpc-throws')throw Error('synthetic rollback');return {ok:scenario!=='rpc-rejected'}},
      finalizeRegistrationSafely:async(_e,t,b,_s,id,meta)=>{assert.equal(t,'tenant-test');events.push('finalize');finals.push({id,sessionId:b.sessionId,total:meta.total})},
      jsonErr:error=>({error}),jsonOk:value=>value,logError:()=>{},console:{error:()=>{}}
    });
    const result=await run({}, {_tenantId:'tenant-test',bundleId:'BUNDLE',sessionId:'A',email:'bundle@example.invalid',phone:'000',stallCount:1,selectedDates:['2027-01-16'],equip:{desk:2},addonQty:{0:1}});
    assert.equal(JSON.stringify([old,oldB]),oldSnapshot,'legacy fixture mutated');
    if(['closed-second','already-bundled'].includes(scenario)){
      assert.ok(result.error);assert.deepEqual(events,[]);continue;
    }
    assert.equal(calls.length,1);const p=calls[0];assert.equal(p.p_tenant_id,'tenant-test');
    if(['rpc-rejected','rpc-throws'].includes(scenario)){
      assert.ok(result.error);assert.deepEqual(events,['rpc']);continue;
    }
    assert.equal(result.success,true);
    if(scenario==='all-new'){
      assert.deepEqual(p.p_rows.map(r=>[r.session_id,r.amount,r.selected_dates_json]),[['A',1171,['2027-01-16']],['B',1060,['2027-02-13','2027-02-14']]]);
      assert.deepEqual(p.p_merges,[]);assert.equal(result.dueTotal,2231);assert.deepEqual(events,['rpc','finalize','finalize']);
    }else{
      // This is a characterization of the unchanged legacy calculation, NOT approval
      // to reprice historic fees. 'false' remains truthy in that legacy calculator.
      assert.equal(p.p_merges[0].amount,1271);assert.equal(p.p_merges[0].payment_status,'已繳費');
      assert.ok(!Object.hasOwn(p.p_merges[0],'paid_amount'));
      if(scenario==='mixed'){assert.equal(p.p_rows[0].amount,1060);assert.equal(result.dueTotal,1060);assert.deepEqual(events,['rpc','finalize']);}
      else {assert.equal(p.p_rows.length,0);assert.equal(p.p_merges[1].amount,950);assert.equal(result.dueTotal,850);assert.deepEqual(events,['rpc']);}
    }
    assert.equal(finals.length,p.p_rows.length);
  }
  return scenarios.length;
}

// Read-only historical snapshot audit. A proposal is NOT authority to merge: the
// transaction must lock/recheck the source rows and update financial detail consistently.
// Do not infer historical equipment costs from today's session configuration.
export function auditHistoricalBundleSnapshot(reg,items,invoices,share){
  const fail=reason=>({ok:false,reason});
  const money=v=>{
    if(typeof v!=='number'&&typeof v!=='string')return null;
    if(typeof v==='string'&&!/^\d+(?:\.0+)?$/.test(v))return null;
    const n=Number(v);
    return Number.isSafeInteger(n)&&n>=0?n:null;
  };
  if(!reg?.id||!reg.tenant_id)return fail('identity-missing');
  if(!Array.isArray(items)||!Array.isArray(invoices))return fail('snapshot-unavailable');
  // Invoices, seat fees, discounts, and corrections require explicit financial review.
  if(invoices.length)return fail('invoice-review');
  const nextFee=money(share),total=money(reg.total_amount),amount=money(reg.amount),
    paid=money(reg.paid_amount),deposit=money(reg.deposit),addon=money(reg.addon_amount);
  if([nextFee,total,amount,paid,deposit,addon].includes(null)||total!==amount)return fail('registration-amount-ambiguous');
  const amounts={stall_fee:0,deposit:0,equipment:0,addon:0};
  const seen=new Set();
  for(const row of items){
    if(row?.tenant_id!==reg.tenant_id||row?.registration_id!==reg.id)return fail('identity-mismatch');
    const key=row.item_type,n=money(row.amount);
    if(!Object.hasOwn(amounts,key)||seen.has(key)||n===null)return fail('item-review');
    seen.add(key);amounts[key]=n;
  }
  if(!seen.has('stall_fee'))return fail('missing-stall-fee');
  const oldSum=Object.values(amounts).reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(oldSum)||oldSum!==total||amounts.deposit!==deposit||amounts.addon!==addon)return fail('snapshot-mismatch');
  const nextTotal=nextFee+amounts.deposit+amounts.equipment+amounts.addon;
  if(!Number.isSafeInteger(nextTotal))return fail('amount-overflow');
  // This object is diagnostic only and must never be passed directly to a write RPC.
  return {ok:true,oldTotal:total,oldStallFee:amounts.stall_fee,equipment:amounts.equipment,
    deposit,addon,proposedStallFee:nextFee,proposedTotal:nextTotal,paid,
    proposedDue:Math.max(0,nextTotal-paid),requiresAtomicReview:true};
}

export function verifyHistoricalBundleSnapshot(){
  const reg={id:'OLD',tenant_id:'tenant-test',amount:1370,total_amount:'1370',deposit:500,addon_amount:70,paid_amount:1300};
  const items=Object.entries({stall_fee:800,deposit:500,addon:70}).map(([item_type,amount])=>({tenant_id:reg.tenant_id,registration_id:reg.id,item_type,amount}));
  const snapshot=JSON.stringify({reg,items});
  const good=auditHistoricalBundleSnapshot(reg,items,[],651);
  assert.deepEqual(good,{ok:true,oldTotal:1370,oldStallFee:800,equipment:0,deposit:500,addon:70,proposedStallFee:651,proposedTotal:1221,paid:1300,proposedDue:0,requiresAtomicReview:true});
  const equipment={tenant_id:reg.tenant_id,registration_id:reg.id,item_type:'equipment',amount:'50'};
  const withEquipment=auditHistoricalBundleSnapshot({...reg,amount:1420,total_amount:1420,paid_amount:100},[...items,equipment],[],651);
  assert.equal(withEquipment.proposedTotal,1271);assert.equal(withEquipment.proposedDue,1171);
  const cases=[
    [reg,[],[],651,'missing-stall-fee'],
    [reg,null,[],651,'snapshot-unavailable'],
    [reg,items,null,651,'snapshot-unavailable'],
    [reg,items,[{}],651,'invoice-review'],
    [{...reg,amount:1371},items,[],651,'registration-amount-ambiguous'],
    [{...reg,paid_amount:null},items,[],651,'registration-amount-ambiguous'],
    [reg,items,[],-1,'registration-amount-ambiguous'],
    [reg,[...items,equipment],[],651,'snapshot-mismatch'],
    [reg,items.map(x=>({...x,tenant_id:'other'})),[],651,'identity-mismatch'],
    [reg,items.map(x=>({...x,registration_id:'OTHER'})),[],651,'identity-mismatch'],
    [reg,[...items,items[0]],[],651,'item-review'],
    [reg,[...items,{...equipment,item_type:'seat_fee'}],[],651,'item-review'],
    [reg,[...items,{...equipment,item_type:'discount',amount:-50}],[],651,'item-review'],
    [reg,[...items,{...equipment,amount:'50oops'}],[],651,'item-review'],
    [{...reg,deposit:499,addon_amount:71},items,[],651,'snapshot-mismatch'],
    [reg,items,[],Number.MAX_SAFE_INTEGER,'amount-overflow'],
    [reg,items,[],0.5,'registration-amount-ambiguous']
  ];
  for(const [r,it,inv,share,reason] of cases)assert.deepEqual(auditHistoricalBundleSnapshot(r,it,inv,share),{ok:false,reason});
  assert.equal(JSON.stringify({reg,items}),snapshot,'audit mutated source');
  return cases.length+2;
}

// Separate ownership-only candidate; do not ship the legacy merge accounting path.
// The ordinary all-new registration path is unchanged; existing rows require the
// same row ownership rule as other member mutations, plus current member phone.
export function buildBundleOwnershipCandidate(worker){
  const handler=section(worker,'async function hRegisterBundle(','async function hRegister(');
  let patched=replaceOnce(handler,
    "    const existing = await findActiveRegForSession(env, T, sid, b.email);",
    "    let existing;\n    try {\n      existing = await findActiveRegForBundleCandidate(env, T, sid, b.email);\n    } catch (_) { return jsonErr('無法確認既有報名，請稍後再試或聯繫主辦。'); }");
  patched=replaceOnce(patched,"    if (existing) {\n      if (String(existing.bundle_group_id",
    "    if (existing) {\n      if (!isRegistrationOwner(existing,b.email,b.phone)) return jsonErr('無法驗證既有報名身分，請聯繫主辦。');\n      if (!await verifyBundleMemberPhoneCandidate(env,T,b.email,b.phone,existing)) return jsonErr('無法驗證既有報名身分，請聯繫主辦。');\n      if (String(existing.bundle_group_id");
  // Corrupt bundle configuration must not generate repeated registration rows or free pricing.
  patched=replaceOnce(patched,"  if (!rows.length) return jsonErr('找不到套組');",
    "  if (!Array.isArray(rows)||rows.length!==1) return jsonErr('無法確認套組設定，請聯繫主辦。');");
  patched=replaceOnce(patched,"  if (!sids.length) return jsonErr('套組沒有綁定場次');",
    "  if (!sids.length||new Set(sids).size!==sids.length) return jsonErr('套組場次設定異常，請聯繫主辦。');");
  patched=replaceOnce(patched,"  const _btot = Number(bundle.bundle_price) || 0;",
    "  const rawPrice=bundle.bundle_price;\n  const _btot=Number(rawPrice);\n  if ((typeof rawPrice!=='number'&&typeof rawPrice!=='string')||(typeof rawPrice==='string'&&!/^[0-9]+(?:[.]0+)?$/.test(rawPrice))||!Number.isSafeInteger(_btot)||_btot<0) return jsonErr('套組費用設定異常，請聯繫主辦。');");
  // An exception or malformed response is not proof of rollback. Never tell a
  // customer to retry immediately, and do not expose raw database errors.
  const unknownMessage='無法確認套組報名結果，請先至我的報名查看紀錄或聯繫主辦，勿重複報名或付款。查詢編號：';
  patched=replaceOnce(patched,
    "    console.error('bundle atomic RPC failed:', e && e.message); logError(env, {source:'hRegisterBundle', message:'bundle atomic RPC failed:', error:e && e.message});\n    return jsonErr('套組報名失敗，未建立任何報名：' + ((e && e.message) || '資料庫交易失敗'));",
    "    logError(env,{tenantId:T,source:'hRegisterBundle',message:'Bundle RPC outcome unknown',detail:{bundleGroupId:groupId}});\n    return jsonErr("+JSON.stringify(unknownMessage)+"+groupId);");
  patched=replaceOnce(patched,
    "  if (!res || res.ok === false) {\n    return jsonErr('套組報名失敗，未建立任何報名：' + ((res && res.error) || '名額不足'));\n  }",
    "  if (!res || Array.isArray(res) || res.ok !== true) {\n    logError(env,{tenantId:T,source:'hRegisterBundle',message:'Bundle RPC success not confirmed',detail:{bundleGroupId:groupId}});\n    return jsonErr("+JSON.stringify(unknownMessage)+"+groupId);\n  }");
  const helpers=[
    "async function findActiveRegForBundleCandidate(env,T,sid,email){",
    // SQL NOT IN excludes NULL review_status, which can hide historical registrations.
    // Retrieve matching rows first, then classify statuses locally and fail closed.
    "  const qs='tenant_id=eq.'+encodeURIComponent(T)+'&session_id=eq.'+encodeURIComponent(sid)+'&email=ilike.'+encodeURIComponent(email)+'&select=*';",
    "  const rows=await dbGet(env,'registrations',qs);",
    "  if(!Array.isArray(rows))throw Error('Registration lookup unavailable');",
    "  if(rows.some(r=>!r||r.tenant_id!==T||r.session_id!==sid||normEmail(r.email)!==email))throw Error('Ambiguous registration lookup');",
    "  const live=rows.filter(r=>!['不錄取','已取消'].includes(String(r.review_status||'').trim())&&!['已退費','已退款'].includes(String(r.transfer_status||'').trim()));",
    "  if(live.length>1)throw Error('Ambiguous registration lookup');",
    "  return live[0]||null;",
    "}",
    "async function verifyBundleMemberPhoneCandidate(env,T,email,phone,reg){",
    "  try {",
    "    const rows=await dbGet(env,'members','tenant_id=eq.'+encodeURIComponent(T)+'&email=ilike.'+encodeURIComponent(email)+'&select=tenant_id,email,phone,member_id');",
    "    const binding=String(reg.member_id??'').trim();",
    "    const legacy=!binding||normEmail(binding)===email;",
    "    if(!Array.isArray(rows)||rows.length>1)return false;",
    "    if(!rows.length)return legacy; // an explicit stable binding must still resolve",
    "    const m=rows[0];",
    "    if(!legacy&&String(m.member_id??'').trim()!==binding)return false;",
    "    return m.tenant_id===T&&normEmail(m.email)===email&&phoneMatches(m.phone,phone);",
    "  } catch (_) { return false; }",
    "}",
    ""
  ].join('\n');
  return replaceOnce(worker,handler,helpers+patched);
}

export async function verifyBundleOwnershipCandidate(worker){
  const patched=buildBundleOwnershipCandidate(worker);
  const identity=section(worker,'function normEmail(','// PROFILE_COMPLETE_FIX_20260726');
  const ownership=section(worker,'function isRegistrationOwner(','// 所有「會改動正式資料」');
  const handler=section(patched,'async function findActiveRegForBundleCandidate(','async function hRegister(');
  const factory=new Function('deps','const {dbGet,getSessionRow,safeNum,safeJson,genId,calcEquipTotal,prepareRegistration,dbRpc,finalizeRegistrationSafely,jsonErr,jsonOk,logError,console}=deps;\n'+identity+'\n'+ownership+'\n'+handler+'\nreturn hRegisterBundle;');
  const scenarios=['valid','legacy-no-member','all-new','wrong-phone','changed-member-phone','missing-reg-phone','duplicate-reg','duplicate-member','wrong-tenant','wrong-session','wrong-email','member-read-failed','registration-read-failed','member-wrong-email','mixed-second-denied','mixed-second-read-failed','stable-binding','legacy-email-binding','stable-mismatch','stable-no-member','stable-member-id-missing','old-email-binding','null-review','cancelled-only','rejected-only','refunded-only','null-plus-active','cancelled-plus-active','wrong-identity-cancelled','duplicate-bundle','duplicate-session','negative-price','null-price','blank-price','fractional-price','overflow-price','malformed-price','zero-price','string-price','rpc-no-ok','rpc-string-ok','rpc-null','rpc-array','rpc-false','rpc-exception'];
  for(const scenario of scenarios){
    const writes=[],reads=[],logs=[];
    const T='test-tenant',email='synthetic@example.invalid',phone='0912345678';
    const run=factory({
      dbGet:async(_env,table,qs)=>{
        reads.push(table);assert.ok(qs.includes('tenant_id=eq.'+T));
        if(table==='session_bundles'){
          const prices={'negative-price':-1,'null-price':null,'blank-price':'','fractional-price':650.5,'overflow-price':Number.MAX_SAFE_INTEGER+1,'malformed-price':'650oops','zero-price':0,'string-price':'650.00'};
          const row={session_ids:scenario==='duplicate-session'?'A,A':scenario.startsWith('mixed')?'A,B':'A',bundle_price:Object.hasOwn(prices,scenario)?prices[scenario]:650};
          return scenario==='duplicate-bundle'?[row,{...row}]:[row];
        }
        if(table==='registrations'){
          const sid=qs.includes('session_id=eq.B')?'B':'A';
          if(scenario==='registration-read-failed'||scenario==='mixed-second-read-failed'&&sid==='B')throw Error('read failed');
          if(scenario==='all-new'||scenario.startsWith('mixed')&&sid==='A')return [];
          const row={id:'OLD-'+sid,tenant_id:scenario==='wrong-tenant'?'other':T,session_id:scenario==='wrong-session'?'OTHER':sid,email:scenario==='wrong-email'?'other@example.invalid':email,phone:scenario==='missing-reg-phone'?'':scenario==='wrong-phone'||scenario==='mixed-second-denied'?'0987654321':'+886 912345678',deposit:500,paid_amount:100,addon_amount:0};
          if(scenario.startsWith('stable-'))row.member_id='MEM-1';
          if(scenario==='legacy-email-binding')row.member_id=email;
          if(scenario==='old-email-binding')row.member_id='old@example.invalid';
          assert.ok(!qs.includes('review_status=not.in.'),'NULL historical rows must not be excluded by SQL');
          if(scenario==='null-review')row.review_status=null;
          if(scenario==='cancelled-only')row.review_status='已取消';
          if(scenario==='rejected-only')row.review_status='不錄取';
          if(scenario==='refunded-only')row.transfer_status='已退款';
          if(scenario==='wrong-identity-cancelled')return [{...row,email:'other@example.invalid',review_status:'已取消'}];
          if(scenario==='null-plus-active')return [{...row,review_status:null},{...row,id:'OTHER',review_status:'錄取'}];
          if(scenario==='cancelled-plus-active')return [{...row,id:'OTHER',review_status:'已取消'},row];
          return scenario==='duplicate-reg'?[row,{...row,id:'OTHER'}]:[row];
        }
        if(table==='members'){
          if(scenario==='member-read-failed')throw Error('read failed');
          if(scenario==='legacy-no-member'||scenario==='stable-no-member')return [];
          const m={tenant_id:T,email:scenario==='member-wrong-email'?'other@example.invalid':email,phone:scenario==='changed-member-phone'?'0987654321':phone};
          assert.ok(qs.includes('select=tenant_id,email,phone,member_id'));
          if(scenario!=='stable-member-id-missing')m.member_id=scenario==='stable-mismatch'?'MEM-2':'MEM-1';
          return scenario==='duplicate-member'?[m,{...m}]:[m];
        }
        throw Error('unexpected lookup');
      },
      getSessionRow:async()=>({}),safeNum:v=>Number(v)||0,safeJson:(v,d)=>v||d,genId:()=> 'TEST-GROUP',calcEquipTotal:()=>0,
      prepareRegistration:async(_env,b)=>({row:{id:'NEW',session_id:b.sessionId},id:'NEW',meta:{total:1150},ses:{}}),
      dbRpc:async(_env,_name,p)=>{writes.push(['rpc',p]);if(scenario==='rpc-exception')throw Error('PRIVATE DB DETAIL');return scenario==='rpc-no-ok'?{}:scenario==='rpc-string-ok'?{ok:'true'}:scenario==='rpc-null'?null:scenario==='rpc-array'?[{ok:true}]:scenario==='rpc-false'?{ok:false,error:'PRIVATE DB DETAIL'}:{ok:true}},
      finalizeRegistrationSafely:async()=>{writes.push(['finalize'])},
      jsonErr:error=>({error}),jsonOk:v=>v,logError:(_env,event)=>{logs.push(event)},console:{error:()=>{}}
    });
    const result=await run({}, {_tenantId:T,email,phone,bundleId:'BUNDLE',sessionId:'A'});
    const allNew=['all-new','cancelled-only','rejected-only','refunded-only'].includes(scenario);
    if(allNew||['valid','legacy-no-member','stable-binding','legacy-email-binding','null-review','cancelled-plus-active','zero-price','string-price'].includes(scenario)){
      assert.equal(result.success,true,scenario+': '+JSON.stringify(result));assert.equal(writes[0][0],'rpc');
      assert.equal(writes[0][1].p_merges.length,allNew?0:1);
      if(allNew)assert.ok(!reads.includes('members'));
      else assert.ok(!Object.hasOwn(writes[0][1].p_merges[0],'paid_amount'));
    }else{assert.ok(result.error,scenario);if(scenario.startsWith('rpc-')){assert.deepEqual(writes.map(x=>x[0]),['rpc'],scenario);assert.ok(result.error.includes('勿重複報名或付款'));assert.ok(result.error.includes('TEST-GROUP'));assert.ok(!result.error.includes('未建立任何報名'));assert.ok(!result.error.includes('PRIVATE DB DETAIL'));assert.equal(logs.length,1);assert.equal(logs[0].detail.bundleGroupId,'TEST-GROUP');assert.ok(!JSON.stringify(logs).includes('PRIVATE DB DETAIL'));}else assert.deepEqual(writes,[],scenario);}
  }
  return scenarios.length;
}


/** Isolated pricing trust boundary. Public JSON is not a source of bundle prices or group IDs. */
export function buildBundlePricingBoundaryCandidate(worker){
  let patched=replaceOnce(worker,'async function prepareRegistration(env, b) {','async function prepareRegistration(env, b, trustedBundle = null) {');
  patched=replaceOnce(patched,'  const fee = b.bundleGroupId ? (Number(b.bundleFee)||0) : calcFee(ses, selectedDates, stallCount);',
    "  if (trustedBundle !== null && (!trustedBundle.id || !trustedBundle.groupId || !Number.isSafeInteger(trustedBundle.fee) || trustedBundle.fee < 0)) return {error:'套組費用設定異常，請聯繫主辦。'};\n  const fee = trustedBundle === null ? calcFee(ses, selectedDates, stallCount) : trustedBundle.fee;");
  patched=replaceOnce(patched,"    id, tenant_id:TENANT, bundle_id:b.bundleId||'', bundle_group_id:b.bundleGroupId||'',",
    "    id, tenant_id:TENANT, bundle_id:trustedBundle?.id||'', bundle_group_id:trustedBundle?.groupId||'',");
  patched=replaceOnce(patched,'    const prep = await prepareRegistration(env, bb);',
    '    const prep = await prepareRegistration(env, bb, {id:bundleId,groupId,fee:shareOf(i)});');
  patched=replaceOnce(patched,'async function hRegister(env, b, ctx) {',
    "async function hRegister(env, b, ctx) {\n  if (['bundleId','bundleGroupId','bundleFee','bundle_id','bundle_group_id','bundle_fee'].some(k=>Object.hasOwn(b,k)&&b[k]!==null&&b[k]!=='')) return jsonErr('套組請從正式套組報名入口送出。');");
  return patched;
}

export async function verifyBundlePricingBoundaryCandidate(worker){
  const patched=buildBundlePricingBoundaryCandidate(worker);
  const prep=section(patched,'async function prepareRegistration(','// 交易成功之後才跑。');
  const handlers=section(patched,'async function hRegisterBundle(','async function createRegistrationFinanceRecords(');
  const factory=new Function('deps','const {getSessionRow,dbGet,normEmail,normPhone,registrationAvailability,agreementRequiredOn,safeJson,safeNum,calcFee,calcEquipTotal,genId,cleanEventId,nowIso,findActiveRegForSession,dbRpc,dbInsert,finalizeRegistrationSafely,jsonErr,jsonOk,logError,console}=deps;\n'+prep+'\n'+handlers+'\nreturn {prepareRegistration,hRegister,hRegisterBundle};');
  let seq=0,count=0;
  const payload={_tenantId:'synthetic',sessionId:'A',email:'test@example.invalid',phone:'0912345678',stallCount:1};
  const scenarios=[
    [{},true], [{bundleId:'',bundleGroupId:null},true],
    [{bundleFee:0},false],[{bundleFee:-500},false],[{bundleFee:1},false],
    [{bundleGroupId:'SPOOF'},false],[{bundleId:'SPOOF'},false],
    [{bundle_id:'SPOOF'},false],[{bundle_group_id:'SPOOF'},false],[{bundle_fee:0},false],
    [{bundleGroupId:'SPOOF',bundleFee:0,bundleId:'SPOOF'},false],
    [{bundleGroupId:{}},false],[{bundleFee:false},false]
  ];
  const writes=[];
  const make=price=>factory({
    getSessionRow:async()=>({type:'市集場次',deposit:500}),dbGet:async(_e,t)=>t==='session_bundles'?[{session_ids:'A,B',bundle_price:price}]:[],
    normEmail:v=>v,normPhone:v=>v,registrationAvailability:()=>({open:true}),agreementRequiredOn:()=>false,
    safeJson:(v,d)=>v==null?d:typeof v==='string'?JSON.parse(v):v,safeNum:v=>Number(v)||0,
    calcFee:()=>750,calcEquipTotal:()=>0,genId:p=>p+'-'+(++seq),cleanEventId:()=>null,nowIso:()=> '2027-01-01',
    findActiveRegForSession:async()=>null,
    dbRpc:async(_e,n,p)=>{writes.push([n,p]);return {ok:true}},
    dbInsert:async(_e,t,row)=>writes.push([t,row]),finalizeRegistrationSafely:async()=>writes.push(['finalize']),
    jsonErr:error=>({error}),jsonOk:v=>v,logError:()=>{},console:{error:()=>{}}
  });
  for(const [extra,allowed] of scenarios){
    writes.length=0;
    const result=await make(1301).hRegister({}, {...payload,...extra});
    if(allowed){
      assert.equal(result.total,1250);
      assert.deepEqual(writes.map(x=>x[0]),['claim_session_slot','registrations','finalize']);
      assert.equal(writes[1][1].bundle_id,'');assert.equal(writes[1][1].bundle_group_id,'');
    }else{assert.ok(result.error);assert.deepEqual(writes,[]);}
    count++;
  }
  // The price boundary is in the actual calculator too, not just the route guard.
  const direct=await make(1301).prepareRegistration({}, {...payload,bundleId:'SPOOF',bundleGroupId:'SPOOF',bundleFee:0});
  assert.equal(direct.meta.total,1250);assert.equal(direct.row.bundle_group_id,'');count++;
  for(const fee of [-1,0.5,NaN,Infinity,'650',Number.MAX_SAFE_INTEGER+1]){
    assert.ok((await make(1301).prepareRegistration({}, {...payload},{id:'PAIR',groupId:'GROUP',fee})).error);count++;
  }
  for(const price of [1301,0]){
    writes.length=0;
    const result=await make(price).hRegisterBundle({}, {...payload,bundleId:'PAIR',bundleGroupId:'SPOOF',bundleFee:-999});
    assert.equal(result.success,true);assert.deepEqual(writes.map(x=>x[0]),['create_bundle_registrations_atomic','finalize','finalize']);
    const rpc=writes[0][1],rows=rpc.p_rows;
    assert.deepEqual(rows.map(x=>x.amount),[Math.ceil(price/2)+500,Math.floor(price/2)+500]);
    assert.ok(rows.every(x=>x.bundle_id==='PAIR'&&x.bundle_group_id===rpc.p_bundle_group_id&&x.bundle_group_id!=='SPOOF'));
    count++;
  }
  return count;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [,,front,worker]=process.argv;
  if(!front||!worker)throw Error('Provide reviewed main index.html and worker.js');
  const input={front:await readFile(front,'utf8'),worker:await readFile(worker,'utf8')};
  console.log(await verifyNewRegistrationCandidate(input),'new registration pricing cases passed; existing bundle and manual paths unchanged');
  console.log(await verifyBundleHandlerCandidate(input),'bundle handler scenarios passed with synthetic RPC; historical pricing not approved');
  console.log(verifyHistoricalBundleSnapshot(),'read-only historical finance audit scenarios passed; no merge authorized');
  console.log(await verifyBundleOwnershipCandidate(input.worker),'bundle ownership scenarios passed; candidate not released');
  console.log(await verifyBundlePricingBoundaryCandidate(input.worker),'bundle pricing trust-boundary scenarios passed; candidate not released');
}
