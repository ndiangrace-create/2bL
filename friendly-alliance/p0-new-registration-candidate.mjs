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

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [,,front,worker]=process.argv;
  if(!front||!worker)throw Error('Provide reviewed main index.html and worker.js');
  const input={front:await readFile(front,'utf8'),worker:await readFile(worker,'utf8')};
  console.log(await verifyNewRegistrationCandidate(input),'new registration pricing cases passed; existing bundle and manual paths unchanged');
}
