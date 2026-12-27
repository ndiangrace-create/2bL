/* Apply a narrowly scoped overlay to the verified active 2bl-v7 entry module.
 * Repository worker.js is a historical source, not the current deployed entry.
 * No traffic changes or credentials are handled here. */
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const detailRoute = 'sessionCoordinatorRegistrationDetail';
const photoRoute = 'sessionCoordinatorRegistrationPhoto';
export function applyCoordinatorRegistrationDetail(source) {
 if(typeof source!=='string'||source.includes(detailRoute)||source.includes(photoRoute))
   throw Error('Unexpected Worker or overlay already present');
 const once=(text, re, replacement, label)=>{
  if([...text.matchAll(new RegExp(re.source,'g'))].length!==1)throw Error('Unexpected active Worker: '+label);
  return text.replace(re,replacement);
 };
 const auth=/if\s*\(\s*!ids\.includes\(sid\)\s*\)\s*return jsonErr\(["']這場不在你的授權清單["'],\s*403\);/;
 const handlerStart=source.indexOf('async function hSessionCoordinator(');
 const handlerEnd=source.indexOf('async function hAddStaff(',handlerStart+1);
 if(handlerStart<0||handlerEnd<0||source.indexOf('async function hSessionCoordinator(',handlerStart+1)>=0)
   throw Error('Missing unique native coordinator handler');
 const handler=source.slice(handlerStart,handlerEnd);
 if(!/loadFreshAdminAuthorization\(env,\s*b\.email,\s*b\.token,\s*tid\)/.test(handler)||
    !/coordinatorCanReview/.test(handler)||!handler.includes('sessionCoordinatorRoster'))
   throw Error('Native coordinator authorization differs');
 const feature= /presentationSessionId:\s*auth\.coordinatorPresentationId\s*\|\|\s*["']{2}/;
 const advertised=once(handler,feature,m=>m+',canReadRegistrationDetail:auth.coordinatorCanReview===true','coordinator capability response');
 const next=once(advertised,auth,m=>m+`
 if(action==='${detailRoute}'||action==='${photoRoute}') {
  if(auth.coordinatorCanReview!==true)return jsonErr('這個帳號只有報到權限',403);
  const regId=typeof b.regId==='string'?b.regId.trim():'';
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(regId))return jsonErr('找不到本場報名',404);
  const filter='tenant_id=eq.'+encodeURIComponent(tid)+'&session_id=eq.'+encodeURIComponent(sid)+'&id=eq.'+encodeURIComponent(regId);
  const [reg,...duplicates]=await dbGet(env,'registrations',filter+'&select=*');
  if(!reg||duplicates.length||String(reg.tenant_id)!==tid||String(reg.session_id)!==sid||String(reg.id)!==regId)
     return jsonErr('找不到本場報名',404);
  if(action==='${photoRoute}')return coordinatorScopedRegistrationPhoto(env,tid,regId,reg);
  const session=await getSessionRow(env,sid,tid);
  if(!session||String(session.id)!==sid)return jsonErr('找不到指定場次',404);
  return jsonOk({detail:coordinatorScopedRegistrationDetail(reg,session)});
 }
`,'coordinator scope');
 let patched=source.slice(0,handlerStart)+coordinatorHelpers.toString().match(/\/\* START_COORD_HELPERS \*\/([^]*?)\/\* END_COORD_HELPERS \*\//)[1]+next+source.slice(handlerEnd);
 const dispatch=/if\s*\(\s*action\s*===\s*["']sessionCoordinatorReview["']\s*\|\|\s*action\s*===\s*["']sessionCoordinatorCheckin["'][^\r\n]{0,140}\)\s*return hSessionCoordinator\(env,\s*action,\s*b\);/;
 patched=once(patched,dispatch,m=>"if(action==='"+detailRoute+"'||action==='"+photoRoute+"')return hSessionCoordinator(env,action,b);\n  "+m,'POST dispatcher');
 for(const name of ['stallDisplayPhotoLink','stallDisplayPhotoPath','stallDisplayStorage','_registrationDates','_effectiveEquipmentMapForReg','_equipmentTextFromMap','addonSummaryFromJson','equipSummaryFromJson','_payStatus','_reviewStatus','_checkinStatus']){
  if(!new RegExp('function '+name+'\\(').test(source))throw Error('Missing canonical helper '+name);
 }
 return patched;
}

function coordinatorHelpers() {
/* START_COORD_HELPERS */
function coordinatorScopedRegistrationDetail(reg,session) {
 const txt=v=>typeof v==='string'||typeof v==='number'||typeof v==='boolean'?String(v):'';
 const answers=safeJson(reg.custom_fields_json,[]);
 const customFields=Array.isArray(answers)?answers.filter(f=>f&&txt(f.label)&&txt(f.value).trim())
   .map(f=>({key:txt(f.key),kind:txt(f.kind),label:txt(f.label),value:txt(f.value)})):[];
 const equip=reg.equipment_json||reg.equip_json||{};
 const dates=safeJson(reg.selected_dates_json,[]);
 const selectedDates=Array.isArray(dates)?_registrationDates(reg):[];
 return {
  id:reg.id,brand:txt(reg.brand_name||reg.brand||reg.name),name:txt(reg.name),phone:txt(reg.phone),email:txt(reg.email),
  brandIntro:txt(reg.brand_intro),category:txt(reg.sell_category),products:txt(reg.sell_items),
  fb:txt(reg.fb_url||reg.fb),ig:txt(reg.ig_url||reg.ig),selectedDates,
  createdAt:txt(reg.created_at),stallCount:Number(reg.stall_count)||1,
  equipmentText:equipSummaryFromJson(equip)||txt(reg.equipment_text),
  effectiveEquipmentText:_equipmentTextFromMap(_effectiveEquipmentMapForReg(reg,session)),
  addonText:addonSummaryFromJson(reg.addon_qty_json||{},session),stallNo:txt(reg.stall_number),
  reviewStatus:_reviewStatus(reg)||'待審核',paymentStatus:_payStatus(reg)||'未繳費',checkinStatus:_checkinStatus(reg)||'未報到',
  customFields
 };
}
async function coordinatorScopedRegistrationPhoto(env,tenant,regId,reg) {
 const answers=safeJson(reg.custom_fields_json,[]);
 const photo=Array.isArray(answers)?answers.find(f=>f?.key==='stallDisplayPhoto'&&f.kind==='stall_display_photo_v1'):null;
 if(!photo)return jsonErr('這筆報名未提供陳列照',404);
 const link=stallDisplayPhotoLink(photo.link);
 let imageUrl='';
 if(photo.path&&photo.path===stallDisplayPhotoPath(tenant,regId)) {
  try {
   const {base,headers}=stallDisplayStorage(env);
   const prefix='/object/sign/'+STALL_DISPLAY_PHOTO_BUCKET+'/'+photo.path;
   const res=await fetch(base+prefix,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:120})});
   if(res.ok){
    const {signedURL}=await res.json();
    if(typeof signedURL==='string'&&signedURL.startsWith(prefix+'?'))imageUrl=base+signedURL;
   }
  }catch{}
 }
 if(!imageUrl&&!link)return jsonErr('照片目前無法讀取，請再試一次',404);
 return jsonOk({imageUrl,link});
}
/* END_COORD_HELPERS */
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
 if(process.argv.length!==4||process.argv[2]===process.argv[3])throw Error('Provide verified source path and separate candidate path');
 fs.writeFileSync(process.argv[3],applyCoordinatorRegistrationDetail(fs.readFileSync(process.argv[2],'utf8')),{flag:'wx',mode:0o600});
}
