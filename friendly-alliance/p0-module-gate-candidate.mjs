// Isolated P0 module switch candidate; not deployed, not composed with fee-flag candidate.
// Historical bundle repricing, manual backfill and live Worker compatibility require separate review.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
export const reviewed=Object.freeze({"front":"4d26c3fcd1e3e5d669087ec902897900cc9adc5d","worker":"8e7d23a56a3a33f51d929d5e09b7bb236ca551a3"});
function moduleAllows(modules,key){
  let m=modules;
  if(typeof m==='string'){try{m=JSON.parse(m)}catch{m={}}}
  return m?.[key]!==false&&m?.[key]!=='false';
}
function visibleEquip(s){return moduleAllows(s.modules??s.modules_json,'equipment')?(s.equip||{}):{}}
function visibleAddons(s){return moduleAllows(s.modules??s.modules_json,'addons')?(s.addons||[]):[]}
function disabledSelectionError(s,b){
  const hasSelection=v=>Object.values(v||{}).some(q=>Number(q)!==0);
  if(!moduleAllows(s.modules_json,'equipment')&&hasSelection(b.equip))return '設備設定已關閉，請重新開啟報名頁確認。';
  if(!moduleAllows(s.modules_json,'addons')&&hasSelection(b.addonQty))return '加購設定已關閉，請重新開啟報名頁確認。';
  return '';
}
function patchExact(source,from,to,count=1){
  if(source.split(from).length!==count+1)throw Error('Module gate anchor changed: '+from);
  return source.split(from).join(to);
}
function patchFront(source){
  const helpers=[moduleAllows,visibleEquip,visibleAddons].map(f=>f.toString()).join('\n');
  // Replace the actual form render, quantity maintenance and fee reads, not the stored session.
  // Public details already respect these two module flags; no admin settings are removed.
  source=patchExact(source,'Object.entries(s.equip||{})','Object.entries(visibleEquip(s))',7);
  source=patchExact(source,'(s.addons||[]).map','visibleAddons(s).map');
  source=patchExact(source,'(s.addons||[]).forEach','visibleAddons(s).forEach');
  source=patchExact(source,'Object.entries(_s.equip||{})','Object.entries(visibleEquip(_s))');
  source=patchExact(source,'(_s.addons||[]).forEach','visibleAddons(_s).forEach');
  source=patchExact(source,"const basicEquip=String(s.basicEquip??s.basic_equip??'').trim();","const basicEquip=moduleAllows(s.modules??s.modules_json,'equipment')?String(s.basicEquip??s.basic_equip??'').trim():'';");
  return patchExact(source,'function renderDynFormFull(s, isNew=false){',helpers+'\nfunction renderDynFormFull(s, isNew=false){');
}
function patchWorker(source){
  const helpers=[moduleAllows,disabledSelectionError].map(f=>f.toString()).join('\n');
  source=patchExact(source,'async function prepareRegistration(env, b) {',helpers+'\nasync function prepareRegistration(env, b) {');
  const anchor='  // 費用計算（一律後端算，前端金額不可信）';
  return patchExact(source,anchor,"  const disabledSelection=disabledSelectionError(ses,b);\n  if(disabledSelection)return {error:disabledSelection};\n"+anchor);
}
export function buildModuleGateCandidate({front,worker}){
 if(![reviewed.front,'4b98c4b2ceccdf435644634dde36316cc19f528d'].includes(blob(front))||blob(worker)!==reviewed.worker)throw Error('Unreviewed module gate baseline');
 return {front:patchFront(front),worker:patchWorker(worker)};
}
export function verifyModuleGateCandidate(front,worker){
 const built=buildModuleGateCandidate({front,worker});
 const eq={desk:{open:true,incl:1,price:50}},ad=[{open:true,price:20}];
 let count=0;
 for(const flag of [false,'false',true,'true',undefined,null,0])for(const json of [false,true]){
  const off=flag===false||flag==='false',m={equipment:flag,addons:flag},modules=json?JSON.stringify(m):m;
  const s={modules,equip:eq,addons:ad};
  if((Object.keys(visibleEquip(s)).length===0)!==off||(visibleAddons(s).length===0)!==off)throw Error('projection mismatch');
  if(Boolean(disabledSelectionError({modules_json:modules},{equip:{desk:2},addonQty:{0:1}}))!==off)throw Error('submission gate mismatch');
  if(disabledSelectionError({modules_json:modules},{equip:{desk:0},addonQty:{0:0}}))throw Error('zero selections');
  if(Object.keys(s.equip).length!==1||s.addons.length!==1)throw Error('configuration mutated');
  count++;
 }
 if(!disabledSelectionError({modules_json:{addons:false}},{addonQty:{0:1}}))throw Error('addon-only gate');
 if(disabledSelectionError({modules_json:{equipment:true,addons:false}},{equip:{desk:2}}))throw Error('independent flags');
 if(!built.worker.includes('if(disabledSelection)return {error:disabledSelection};'))throw Error('missing registration guard');
 return count;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,front,worker]=process.argv;
 if(!front||!worker)throw Error('Pass reviewed main index.html and worker.js');
 console.log(verifyModuleGateCandidate(await readFile(front,'utf8'),await readFile(worker,'utf8')),'module gate cases passed');
}
