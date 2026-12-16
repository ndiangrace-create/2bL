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

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [,,front,worker]=process.argv;
  if(!front||!worker)throw Error('Provide reviewed main index.html and worker.js');
  const input={front:await readFile(front,'utf8'),worker:await readFile(worker,'utf8')};
  console.log(await verifyNewRegistrationCandidate(input),'new registration pricing cases passed; existing bundle and manual paths unchanged');
  console.log(await verifyBundleHandlerCandidate(input),'bundle handler scenarios passed with synthetic RPC; historical pricing not approved');
}
