// Apply only after food-v2 + truck + optional little-boss classification.
// Existing per-session foodSafetyProof is the deployment gate; no new setting.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
function once(s,a,b){if(s.split(a).length!==2)throw Error('missing/repeated release gate anchor: '+a.slice(0,110));return s.replace(a,()=>b);}
export function front(s){
 s=once(s,'rules:own?.rules, fengleEquipment:session.registrationFengleEquipment===true}', 'rules:own?.rules, fengleEquipment:session.registrationFengleEquipment===true,foodSafetyRelease:foodSafetyEnabled(session)}');
 // Scoped Fengle priced sessions intentionally cannot be bundled. For existing generic bundle
 // paths, only trust the corresponding current public session's flag; otherwise fail closed.
 s=once(s,'rules:item.registrationStallCategoryRules, fengleEquipment:item.registrationFengleEquipment===true}', 'rules:item.registrationStallCategoryRules, fengleEquipment:item.registrationFengleEquipment===true,foodSafetyRelease:foodSafetyEnabled((ST.allSessionsData||[]).find(x=>String(x.id)===String(item.id))||(ST.sessions||[]).find(x=>String(x.id)===String(item.id))||{})}');
 s=once(s,"return TENANT_ID==='tuibile'&&FENGLE_TRUCK_SCOPE.has(String(field?.id))&&field.options.includes(category)","return TENANT_ID==='tuibile'&&field?.foodSafetyRelease===true&&FENGLE_TRUCK_SCOPE.has(String(field?.id))&&field.options.includes(category)");
 s=once(s,"const possibleTruck=TENANT_ID==='tuibile'&&stallCategorySelections(session).some(f=>FENGLE_TRUCK_SCOPE.has(String(f.id)));","const possibleTruck=TENANT_ID==='tuibile'&&stallCategorySelections(session).some(f=>f.foodSafetyRelease===true&&FENGLE_TRUCK_SCOPE.has(String(f.id)));");
 return s;
}
export function worker(s){
 // All anchors below target code inserted by our own previous overlays, not compiled baseline.
 s=once(s,"return tenant==='tuibile'&&FENGLE_TRUCK_SCOPE.has(String(session?.id))&&/(?:餐車|攤車|餐飲車|food[ -]?truck)/i.test",
 "return tenant==='tuibile'&&FENGLE_TRUCK_SCOPE.has(String(session?.id))&&registrationFormJson(session?.modules_json,{})?.foodSafetyProof===true&&/(?:餐車|攤車|餐飲車|food[ -]?truck)/i.test");
 s=once(s,"  if(fengleTruckScoped(session,b,b._tenantId)){\n    const length=truckCm(entry?.fengleTruckLengthCm),width=truckCm(entry?.fengleTruckWidthCm);","  if(fengleTruckScoped(session,b,b._tenantId)){\n    if(!entry||!Object.hasOwn(entry,'fengleTruckLengthCm')||!Object.hasOwn(entry,'fengleTruckWidthCm'))return {error:'本場餐車報名欄位已更新，請重新整理報名頁後填寫車體長度及寬度（整數公分）與餐車實際照片。若已送出請先至我的紀錄確認。'};\n    const length=truckCm(entry?.fengleTruckLengthCm),width=truckCm(entry?.fengleTruckWidthCm);");
 s=once(s,"if(truck&&!input.image)return {error:'請上傳餐車實際完整照片（不可只貼網址）'};","if(truck&&!input.image)return {error:'請上傳餐車實際完整照片（不可只貼網址）。若未看到照片欄位，請重新整理報名頁。若已送出請先至我的紀錄確認。'};");
 s=once(s,"if(!foodSafetyScoped(tenant,session.id)||registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true)return null;","if(!foodSafetyScoped(tenant,session.id)||registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true)return null;\n if(!b.foodSafetyProof||typeof b.foodSafetyProof!=='object')return {error:'本場食品安全證明欄位已更新，請重新整理報名頁後選擇是否販售或提供食品、飲料。若有販售請上傳食品安全證明；若已送出請先至我的紀錄確認。'};");
 return s;
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv.length===5)fs.writeFileSync(process.argv[4],({front,worker})[process.argv[2]](fs.readFileSync(process.argv[3],'utf8')),{flag:'wx',mode:0o600});
