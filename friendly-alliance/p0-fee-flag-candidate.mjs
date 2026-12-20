// P0 isolated candidate: normalize explicitly enabled equipment/add-on fee flags.
// Never patches a checkout, writes a database, or deploys. Review module-level gating,
// historic bundle repricing and the real Worker baseline before integrating this candidate.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
export const reviewed=Object.freeze({front:'4d26c3fcd1e3e5d669087ec902897900cc9adc5d',worker:'8e7d23a56a3a33f51d929d5e09b7bb236ca551a3'});
function patchFront(source){
 const replacements=[
 ["if(v&&v.open){\n      const inclTotal=frontEquipFreeTotal", "if(v&&publicSessionOpenFlag(v.open)){\n      const inclTotal=frontEquipFreeTotal"],
 ["if(a && a.open===true) addonTotal+=", "if(a && publicSessionOpenFlag(a.open)) addonTotal+="],
 ["if(!v||!v.open) return;\n    const _stalls=", "if(!v||!publicSessionOpenFlag(v.open)) return;\n    const _stalls="]
 ];
 for(const [from,to] of replacements){if(source.split(from).length!==2)throw Error("Front flag anchor changed: "+from);source=source.replace(from,()=>to);}
 return source;
}
function patchWorker(source){
 const replacements=[
 ["if (def[k]?.open) {","if (def[k]?.open === true || def[k]?.open === 'true') {"],
 ["if(a&&a.open===true) addonTotal+=","if(a&&(a.open===true||a.open==='true')) addonTotal+="],
 ["((a&&a.open===true)?safeNum(a.price)","((a&&(a.open===true||a.open==='true'))?safeNum(a.price)"]
 ];
 for(const [from,to] of replacements){if(source.split(from).length!==2)throw Error("Worker flag anchor changed: "+from);source=source.replace(from,()=>to);}
 return source;
}
export function buildFeeFlagCandidate({front,worker}){
 if(![reviewed.front,'4b98c4b2ceccdf435644634dde36316cc19f528d'].includes(blob(front))||blob(worker)!==reviewed.worker)throw Error('Unreviewed fee flag baseline');
 return {front:patchFront(front),worker:patchWorker(worker)};
}
async function verify(front,worker){
 const extract=(s,a,b)=>{const start=s.indexOf(a);const end=s.indexOf(b,start+a.length);if(start<0||end<=start)throw Error('Test anchor missing '+a);return s.slice(start,end);};
 const predicate=extract(front,'function publicSessionOpenFlag(value)','\n');
 const quote=extract(front,'  let equipTotal=0;\n  Object.entries(s.equip','  let _bfee=');
 const frontQuote=new Function('s','ST','frontEquipFreeTotal','stalls',predicate+'\n'+quote+'\nreturn [equipTotal,addonTotal];');
 const feeFn=extract(worker,'function effectiveEquipIncl(','// ── SECTION 9:');
 const backendEquipment=new Function(feeFn+'\nreturn calcEquipTotal;')();
 const add=extract(worker,'  let addonTotal=0;\n  try {\n    const addonDefs','  const total = fee+deposit+equipTotal+addonTotal;');
 const backendAddon=new Function('ses','b','safeJson',add+'\nreturn addonTotal;');
 const manual=extract(worker,'async function _adminManualPreview(','\n');
 const manualFn=new Function('dbGet','_sessionDates','safeNum','calcFee','calcEquipTotal','safeJson',manual+'\nreturn _adminManualPreview;');
 const parse=(v,d)=>v==null?d:typeof v==='string'?JSON.parse(v):v;
 const num=v=>Number(v)||0;
 const assert=(got,expected,label)=>{if(JSON.stringify(got)!==JSON.stringify(expected))throw Error(label+': '+JSON.stringify(got)+' != '+JSON.stringify(expected));};
 const flags=[true,'true',false,'false',undefined,null,0,1,'0','1','TRUE'];
 let passed=0;
 for(const flag of flags){
  const equip={desk:{open:flag,incl:1,price:50}},addons=[{open:flag,price:20}],ST={equipQty:{desk:3},addonQty:{0:2}},expected=flag===true||flag==='true'?[50,40]:[0,0];
  assert(frontQuote({equip,addons},ST,(_k,d,_s,n)=>d.incl*n,2),expected,'front '+String(flag));
  assert([backendEquipment(ST.equipQty,equip,2),backendAddon({addons_json:addons},{addonQty:ST.addonQty},parse)],expected,'backend '+String(flag));
  const manualPreview=manualFn(async()=>[{dates_json:[{date:'2027-01-01'}],equip_json:equip,addons_json:addons,deposit:0}],()=>['2027-01-01'],num,()=>0,backendEquipment,parse);
  const result=await manualPreview({}, {_tenantId:'test',sessionId:'test',selectedDates:['2027-01-01'],stallCount:2,equip:ST.equipQty,addonQty:ST.addonQty});
  assert([result.equipment,result.addon],expected,'manual '+String(flag));passed++;
 }
 assert(backendEquipment({desk:2},{desk:{open:'true',incl:1,price:50}},2),0,'included quantity');
 return passed;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,frontPath,workerPath]=process.argv;
 if(!frontPath||!workerPath)throw Error('Provide reviewed main index.html and worker.js');
 const front=await readFile(frontPath,'utf8'),worker=await readFile(workerPath,'utf8');
 const candidate=buildFeeFlagCandidate({front,worker});
 console.log(await verify(candidate.front,candidate.worker),'fee flag cases passed; isolated candidate only');
 try{buildFeeFlagCandidate({front:front+' ',worker});throw Error('Tampering was accepted');}catch(e){if(e.message!=='Unreviewed fee flag baseline')throw e;}
}
