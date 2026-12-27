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
 const native=/async function hSessionCoordinator\(/;
 const helpers=coordinatorHelpers.toString().match(/\/\* START_COORD_HELPERS \*\/([^]*?)\/\* END_COORD_HELPERS \*\//)[1];
 let patched=once(source,native,m=>helpers+m,'native coordinator handler');
 const dispatch=/if\s*\([^\r\n]{0,300}["']sessionCoordinatorReview["'][^\r\n]{0,300}\)\s*\{?\s*return hSessionCoordinator\(env,\s*action,\s*b\);/;
 patched=once(patched,dispatch,m=>"if(action==='"+detailRoute+"'||action==='"+photoRoute+"')return hCoordinatorRegistrationDetails(env,action,b);\n  "+m,'POST dispatcher');
 for(const name of ['loadFreshAdminAuthorization','getSessionRow','stallDisplayPhotoLink','stallDisplayPhotoPath','stallDisplayStorage','_registrationDates','_effectiveEquipmentMapForReg','_equipmentTextFromMap','addonSummaryFromJson','equipSummaryFromJson','_payStatus','_reviewStatus','_checkinStatus']){
  if(!new RegExp('function '+name+'\\(').test(source))throw Error('Missing canonical helper '+name);
 }
 return patched;
}

function coordinatorHelpers() {
/* START_COORD_HELPERS */
async function hCoordinatorRegistrationDetails(env,action,b) {
 const tid=b._tenantId, sid=typeof b.sessionId==='string'?b.sessionId.trim():'';
 if(tid!=='tuibile'||!/^[A-Za-z0-9_-]{1,120}$/.test(sid))return jsonErr('無權限查看本場報名',403);
 const auth=await loadFreshAdminAuthorization(env,b.email,b.token,tid);
 if(auth?.role!=='session_coordinator'||auth.coordinatorCanReview!==true||!auth.allowedSessionIds?.includes(sid))
  return jsonErr('無權限查看本場報名',403);
 if(action==='sessionCoordinatorRegistrationDetail'&&b.probe===true)return jsonOk({supported:true});
 const regId=typeof b.regId==='string'?b.regId.trim():'';
 if(!/^[A-Za-z0-9_-]{1,120}$/.test(regId))return jsonErr('找不到本場報名',404);
 const filter='tenant_id=eq.'+encodeURIComponent(tid)+'&session_id=eq.'+encodeURIComponent(sid)+'&id=eq.'+encodeURIComponent(regId);
 const [reg,...duplicates]=await dbGet(env,'registrations',filter+'&select=*');
 if(!reg||duplicates.length||String(reg.tenant_id)!==tid||String(reg.session_id)!==sid||String(reg.id)!==regId)
   return jsonErr('找不到本場報名',404);
 if(action==='sessionCoordinatorRegistrationPhoto')return coordinatorScopedRegistrationPhoto(env,tid,regId,reg);
 const session=await getSessionRow(env,sid,tid);
 if(!session||String(session.id)!==sid||(session.tenant_id&&String(session.tenant_id)!==tid))
   return jsonErr('找不到指定場次',404);
 return jsonOk({detail:coordinatorScopedRegistrationDetail(reg,session)});
}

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
