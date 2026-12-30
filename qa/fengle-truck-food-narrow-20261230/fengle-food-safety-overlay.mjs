import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const IDS=['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d'];
const SCOPE=JSON.stringify(IDS);
export const clause='有販售或提供食品、飲料的攤商（含餐車），請於報名時提供食品安全相關證明，例如食品業者登錄查詢截圖，供主辦確認。';
function once(src, re, f){
 if([...src.matchAll(new RegExp(re.source,re.flags.includes('g')?re.flags:re.flags+'g'))].length!==1)throw Error('Incompatible source anchor: '+re);
 return src.replace(re,f);
}
function segment(src,a,b,fn){
 const i=src.indexOf(a),j=src.indexOf(b,i+1);
 if(i<0||j<=i)throw Error('Missing section '+a);
 return src.slice(0,i)+fn(src.slice(i,j))+src.slice(j);
}
export function patchWorker(src){
 if(src.includes('FOOD_SAFETY_PROOF_BUCKET'))throw Error('Already patched');
 src=once(src,/\b(?:const|let|var)\s+STALL_DISPLAY_PHOTO_BUCKET\s*=/,m=>workerPart+'\n'+m);
 src=once(src,/if\s*\(stallDisplayPhoto\.error\)\s*return\s*\{\s*error:\s*stallDisplayPhoto\.error\s*\};/,m=>m+`
  const foodSafetyProof=collectFoodSafetyProof(ses,b,TENANT,id,stallCategory,categoryRule,stallDisplayPhoto.answers);
  if(foodSafetyProof?.error)return {error:foodSafetyProof.error};
  if(foodSafetyProof?.bytes)stallDisplayPhoto.foodSafetyProof=foodSafetyProof;`);
 src=segment(src,'async function saveRegistrationStallPhotos(','async function cleanupRejectedRegistrationPhotos(',s=>{
  const signature=s.match(/^async function saveRegistrationStallPhotos\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)/);
  if(!signature)throw Error('Unrecognized save parameters');
  const [,envName,tenantName,prepName]=signature;
  s=once(s,/for\s*\(const prep of preps\)\s*\{/,m=>m+`
      if(prep.stallDisplayPhoto?.foodSafetyProof?.bytes) await saveFoodSafetyProof(env,prep.stallDisplayPhoto.foodSafetyProof);`);
  return once(s,/\bcatch\s*(?:\([^)]*\)\s*)?\{/,m=>m+'\n    await Promise.all('+prepName+'.map(prep=>cleanupFoodSafetyProof('+envName+','+tenantName+',prep)));');
 });
 src=once(src,/async function cleanupRejectedRegistrationPhotos\s*\(([^()\n]+)\)\s*\{/, (m,args)=>{
  const [env,tenant,preps,result]=args.split(',').map(x=>x.trim().split('=')[0].trim());
  if(![env,tenant,preps,result].every(x=>/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(x||'')))throw Error('Unrecognized cleanup parameters');
  return m+'\n  if('+result+'?.ok===false&&'+result+'?.commitUncertain!==true) await Promise.all('+preps+'.map(prep=>cleanupFoodSafetyProof('+env+','+tenant+',prep)));';
 });
 src=once(src,/case\s+["']getStallDisplayPhoto["']\s*:/,m=>'case "getFoodSafetyProof": return hGetFoodSafetyProof(env,b);\n    '+m);
 return src;
}
const workerPart=`
const FOOD_SAFETY_PROOF_BUCKET='registration-food-safety-proofs';
const FOOD_SAFETY_PROOF_KEY='registrationFoodSafetyProof';
const FOOD_SAFETY_PROOF_KIND='private_food_safety_proof_v1';
const FOOD_SAFETY_SIDS=new Set(${SCOPE});
const FOOD_SAFETY_MAX=2*1024*1024;
function foodSafetyScoped(t,sid){return t==='tuibile'&&FOOD_SAFETY_SIDS.has(String(sid));}
function foodSafetyFilePath(t,sid,id,ext){
 if(!foodSafetyScoped(t,sid)||!/^[A-Za-z0-9_-]{1,120}$/.test(id)||!['jpg','png','pdf'].includes(ext))return '';
 return t+'/'+sid+'/'+id+'.'+ext;
}
function foodSafetyType(data){
 if(typeof data!=='string'||data.length>Math.ceil(FOOD_SAFETY_MAX/3)*4+40)return null;
 const match=/^data:(image\\/jpeg|image\\/png|application\\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
 if(!match)return null;
 let bytes;try{bytes=Uint8Array.from(atob(match[2]),ch=>ch.charCodeAt(0));}catch{return null;}
 if(bytes.length<12||bytes.length>FOOD_SAFETY_MAX)return null;
 const [mime,ext,magic]=({
  'image/jpeg':['image/jpeg','jpg',[255,216,255]],
  'image/png':['image/png','png',[137,80,78,71,13,10,26,10]],
  'application/pdf':['application/pdf','pdf',[37,80,68,70,45]]
 })[match[1]];
 if(!magic.every((n,i)=>bytes[i]===n))return null;
 if(ext==='jpg'&&(bytes.at(-2)!==255||bytes.at(-1)!==217))return null;
 return {mime,ext,bytes};
}
function collectFoodSafetyProof(session,b,tenant,id,stallCategory,rule,answers){
 for(let i=answers.length-1;i>=0;i--)if(answers[i]?.key===FOOD_SAFETY_PROOF_KEY||answers[i]?.kind===FOOD_SAFETY_PROOF_KIND)answers.splice(i,1);
 if(!foodSafetyScoped(tenant,session.id)||registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true)return null;
 const category=String(stallCategory?.value||'');
 const must=/餐飲|餐車|食品|飲品|飲料|美食|甜點|熟食|鹹食/.test(category)||/^(food|cart|truck)$/.test(String(rule?.kind??''));
 if(!must&&b.foodSafetyProof?.declared!=='yes'&&b.foodSafetyProof?.declared!=='no')return {error:'請選擇是否販售或提供食品、飲料'};
 if(!must&&b.foodSafetyProof?.declared==='no')return null;
 const file=foodSafetyType(b.foodSafetyProof?.data);
 if(!file)return {error:'請上傳食品安全證明（JPG、PNG 或 PDF，2 MB 以內）'};
 const path=foodSafetyFilePath(tenant,session.id,id,file.ext);
 if(!path)return {error:'附件無法儲存，請重新開啟報名表'};
 answers.push({key:FOOD_SAFETY_PROOF_KEY,kind:FOOD_SAFETY_PROOF_KIND,label:'食品安全證明',value:'已上傳',ext:file.ext});
 return {...file,path};
}
async function saveFoodSafetyProof(env,f){
 const {base,headers}=stallDisplayStorage(env);
 const res=await fetch(base+'/object/'+FOOD_SAFETY_PROOF_BUCKET+'/'+f.path,{method:'POST',headers:{...headers,'Content-Type':f.mime,'x-upsert':'false'},body:f.bytes});
 if(!res.ok)throw Error('Food safety attachment storage failed');
 f.storedByThisAttempt=true;
}
async function cleanupFoodSafetyProof(env,tid,p){
 if(!p.stallDisplayPhoto?.foodSafetyProof?.path||p.stallDisplayPhoto.foodSafetyProof.storedByThisAttempt!==true)return;
 try{
  const rows=await dbGet(env,'registrations','tenant_id=eq.'+tid+'&id=eq.'+encodeURIComponent(p.id)+'&select=id');
  if(!Array.isArray(rows)||rows.length)return;
  const {base,headers}=stallDisplayStorage(env);
  await fetch(base+'/object/'+FOOD_SAFETY_PROOF_BUCKET,{method:'DELETE',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({prefixes:[p.stallDisplayPhoto?.foodSafetyProof.path]})});
 }catch{}
}
async function hGetFoodSafetyProof(env,b){
 const tid=b._tenantId,id=String(b.regId||'');
 if(tid!=='tuibile'||!/^[A-Za-z0-9_-]{1,120}$/.test(id))return jsonErr('無權限',403);
 const auth=await loadFreshAdminAuthorization(env,b.email,b.token,tid);
 if(!auth||(auth.role==='session_coordinator'?auth.coordinatorCanReview!==true:!await verifyStaff(env,b.email,b.token,tid,'review')))return jsonErr('無權限',403);
 const rows=await dbGet(env,'registrations','tenant_id=eq.'+tid+'&id=eq.'+encodeURIComponent(id)+'&select=id,tenant_id,session_id,custom_fields_json');
 const row=rows?.[0];
 if(rows?.length!==1||row.tenant_id!==tid||row.id!==id||!foodSafetyScoped(tid,row.session_id)||!_authAllowsSession(auth,row.session_id)||(auth.role==='session_coordinator'&&(!auth.allowedSessionIds?.includes(row.session_id)||b.sessionId!==row.session_id)))return jsonErr('找不到可查看的附件',404);
 const fields=safeJson(row.custom_fields_json,[]);
 const ref=Array.isArray(fields)?fields.find(f=>f?.key===FOOD_SAFETY_PROOF_KEY&&f.kind===FOOD_SAFETY_PROOF_KIND):null;
 const path=foodSafetyFilePath(tid,row.session_id,id,ref?.ext);
 if(!path)return jsonErr('這筆報名未提供證明',404);
 const {base,headers}=stallDisplayStorage(env),prefix='/object/sign/'+FOOD_SAFETY_PROOF_BUCKET+'/'+path;
 const res=await fetch(base+prefix,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:60,download:'food-safety-proof.'+ref.ext})});
 if(!res.ok)return jsonErr('證明目前無法下載，請重新點選',503);
 const {signedURL}=await res.json();
 return typeof signedURL==='string'&&signedURL.startsWith(prefix+'?')?jsonOk({fileUrl:base+signedURL+'&download=food-safety-proof.'+ref.ext}):jsonErr('證明目前無法下載，請重新點選',503);
}
`;
export function patchFront(src){
 src=once(src,/let stallPhotoDraft = \{\};/,m=>frontPart+'\n'+m);
 src=once(src,/html\+='<div id="stallCategoryFields" hidden><\/div>';/,m=>m+"\n  html+=foodSafetyFieldHtml(s);");
 src=once(src,/const photoLabel=\$\('stallPhotoTypeWrap'\)/,m=>'syncFoodSafetyField();\n  '+m);
 src=once(src,/syncStallCategoryRequirements\(session\);updateFee\(\);/,m=>"syncStallCategoryRequirements(session);syncFoodSafetyField();updateFee();");
 // Keep the exact locally selected file only in the existing guest flow; never localStorage.
 src=once(src,/photo:\{type:photo.type,link:photo.link,file:photo.file\},products:/,m=>"foodSafety:foodSafetyGuestFile(s),"+m);
 src=once(src,/if\(\$\('f_productText'\)&&\$\('f_productPhotoLink'\)\)\{/,m=>"restoreFoodSafetyGuestFile(s,d.foodSafety);\n    "+m);
 src=once(src,/collectStallCategoryChoices\(s\)\.error\|\|registrationProductsInputError\(s\)\|\|stallPhotoFormError\(s\)/,m=>m+"||foodSafetyInputError(s)");
 src=once(src,/const stallChoices=collectStallCategoryChoices\(s\);/,m=>m+`
    const foodError=foodSafetyInputError(s);
    if(foodError){const n=$('foodSafetyError');if(n)n.textContent=foodError; const el=$('foodSafetyUpload')?.hidden?$('foodSafetyChoice'):$('foodSafetyFile');el?.focus();el?.scrollIntoView({block:'center'});restoreBtn();return false;}`);
 src=once(src,/let res=await apiPost\(body\);/,m=>`
    if(foodSafetyEnabled(s)){
      const choice=$('foodSafetyChoice').value,file=$('foodSafetyFile')?.files?.[0];
      try{body.foodSafetyProof={declared:choice,data:choice==='yes'&&file?await foodSafetyRead(file):''};}
      catch{showFormError('無法讀取食品安全證明，請重新選檔');restoreBtn();return false;}
    }
    `+m);
 return src;
}
const frontPart=`
function foodSafetyEnabled(s){return ${SCOPE}.includes(String(s?.id))&&registrationFormJson(s?.modules??s?.modules_json,{})?.foodSafetyProof===true;}
function foodSafetyFieldHtml(s){
 if(!foodSafetyEnabled(s))return '';
 return '<section class="form-card-new" aria-label="食品安全證明"><label for="foodSafetyChoice">這次會販售或提供食品、飲料嗎？（含餐車）</label><select id="foodSafetyChoice" onchange="syncFoodSafetyField()" aria-describedby="foodSafetyError"><option value="">請選擇</option><option value="yes">有</option><option value="no">沒有</option></select><div id="foodSafetyUpload" hidden><label for="foodSafetyFile">食品安全證明（必填）</label><input id="foodSafetyFile" type="file" accept="image/jpeg,image/png,application/pdf" aria-describedby="foodSafetyHint foodSafetyError"><p id="foodSafetyHint">例如「非登不可」的查詢截圖，請保留店家名稱與登錄字號，不用上傳身分證。限 JPG、PNG 或 PDF，2 MB 以內。</p></div><p id="foodSafetyError" role="alert"></p></section>';
}
function syncFoodSafetyField(){
 const select=$('foodSafetyChoice'),wrap=$('foodSafetyUpload');if(!select||!wrap)return;
 const forced=Array.from(document.querySelectorAll('#stallCategoryFields select[id^="stallCategory_"]')).some(el=>/餐飲|餐車|食品|飲品|飲料|美食|甜點|熟食|鹹食/.test(el.value));
 if(forced)select.value='yes'; select.disabled=forced;
 wrap.hidden=select.value!=='yes';
 if(wrap.hidden&&$('foodSafetyFile'))$('foodSafetyFile').value='';
 $('foodSafetyError').textContent='';
}
function foodSafetyInputError(s){
 if(!foodSafetyEnabled(s))return '';
 const choice=$('foodSafetyChoice')?.value;
 if(!choice)return '請選擇是否販售或提供食品、飲料';
 if(choice==='no')return '';
 const file=$('foodSafetyFile')?.files?.[0];
 if(!file||!['image/jpeg','image/png','application/pdf'].includes(file.type)||!file.size||file.size>2097152)return '請上傳食品安全證明（JPG、PNG 或 PDF，2 MB 以內）';
 return '';
}
function foodSafetyGuestFile(s){
 if(!foodSafetyEnabled(s))return null;
 const declared=$('foodSafetyChoice')?.value;
 return {declared,file:declared==='yes'?($('foodSafetyFile')?.files?.[0]||null):null};
}
function restoreFoodSafetyGuestFile(s,old){
 if(!foodSafetyEnabled(s)||!old||!$('foodSafetyChoice')||!$('foodSafetyFile'))return;
 if(['yes','no'].includes(old.declared)&&!$('foodSafetyChoice').disabled)$('foodSafetyChoice').value=old.declared;
 syncFoodSafetyField();
 if($('foodSafetyChoice').value==='yes'&&old.declared==='yes'&&old.file){
  const dt=new DataTransfer();dt.items.add(old.file);$('foodSafetyFile').files=dt.files;
 }
}
function foodSafetyRead(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reader.onabort=reject;reader.readAsDataURL(file);});}
`;
export function patchAdmin(src){
 src=once(src,/function registrationAnswersHtml\(reg\)\s*\{/,m=>adminPart+'\n'+m);
 src=once(src,/return answers\.length\?'<div class="reg-custom-fields"[^\n]+=>\{/,m=>m+`
    if(foodSafetyProofAnswer(f))return '<div><b>食品安全證明：</b>'+foodSafetyReviewButton(reg.id||reg.regId,'')+'</div>';`);
 src=once(src,/const fields=registrationAnswers\(d\)\.map\(f=>\{/,m=>m+`
  if(foodSafetyProofAnswer(f))return '<div class="k">食品安全證明</div><div>'+foodSafetyReviewButton(d.id,session.id)+'</div>';`);
 src=once(src,/\+'<label for="set_stall_photo">/,()=>"+foodSafetySettingsRow(session)\n    +'<label for=\"set_stall_photo\">");
 src=once(src,/if\(\$\('set_stall_photo'\)\) modules\.stallDisplayPhoto=[^;]+;/,m=>m+"\n    if($('set_food_safety_proof'))modules.foodSafetyProof=$('set_food_safety_proof').checked;");
 return src;
}
const adminPart=`
function foodSafetySettingsRow(s){
 if(activeTenant()!=='tuibile'||!${SCOPE}.includes(sessionId(s)))return '';
 return '<label><input id="set_food_safety_proof" type="checkbox" '+(sessionModules(s).foodSafetyProof===true?'checked':'')+'> 食品安全證明（只要求供應食品、飲料的攤位）</label>';
}
function foodSafetyProofAnswer(f){return f?.key==='registrationFoodSafetyProof'&&f.kind==='private_food_safety_proof_v1';}
function foodSafetyReviewButton(id,sessionId){return '<button type="button" class="btn secondary small" data-id="'+attr(id)+'" data-sid="'+attr(sessionId)+'" onclick="openFoodSafetyProof(this)">查看食品安全證明</button><span role="status"></span>';}
async function openFoodSafetyProof(btn){
 btn.disabled=true;const out=btn.nextElementSibling;out.textContent='讀取中…';
 try{
  const data=await apiPost({action:'getFoodSafetyProof',regId:btn.dataset.id,sessionId:btn.dataset.sid});
  const url=new URL(data.fileUrl);if(url.protocol!=='https:'||url.username||url.password)throw Error();
  const a=document.createElement('a');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';a.textContent='下載證明';out.replaceChildren(a);
 }catch{out.textContent='無法讀取證明，請重試或確認審核權限';}finally{btn.disabled=false;}
}
`;
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv.length===5){
 const mode={worker:patchWorker,front:patchFront,admin:patchAdmin}[process.argv[2]];
 fs.writeFileSync(process.argv[4],mode(fs.readFileSync(process.argv[3],'utf8')),{flag:'wx',mode:0o600});
}

