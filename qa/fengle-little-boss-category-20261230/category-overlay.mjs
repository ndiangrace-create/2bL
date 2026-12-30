import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const SID='SES_5c1f464a6844423b9bc3';
const nonfood=['小老闆','二手攤','文創攤'],food=['餐飲桌攤','餐車'];
const message='販售或提供食品、飲料（含自製食品及飲品），請改選「餐飲桌攤」或「餐車」；小老闆、二手攤及文創攤為非食品類。';
function once(s,a,b){if(s.split(a).length!==2)throw Error('Missing/repeated anchor: '+a.slice(0,150));return s.replace(a,b);}
export function front(s){
 s=once(s,'function foodSafetyFieldHtml(s){',`const LITTLE_BOSS_FOOD_CATEGORY_SID=${JSON.stringify(SID)};
const LITTLE_BOSS_NONFOOD_CATEGORIES=new Set(${JSON.stringify(nonfood)});
const LITTLE_BOSS_FOOD_CATEGORIES=new Set(${JSON.stringify(food)});
const LITTLE_BOSS_FOOD_CATEGORY_ERROR=${JSON.stringify(message)};
function littleBossFoodCategoryState(s,declared){
 if(TENANT_ID!=='tuibile'||String(s?.id)!==LITTLE_BOSS_FOOD_CATEGORY_SID||!foodSafetyEnabled(s))return {scoped:false,wrong:false};
 const cat=stallCategoryDraftFor(s).choices[s.id];
 return {scoped:true,wrong:declared==='yes'&&LITTLE_BOSS_NONFOOD_CATEGORIES.has(cat),cat};
}
function chooseLittleBossFoodCategory(value){
 const s=ST.currentSession;
 if(!littleBossFoodCategoryState(s,'yes').scoped||!LITTLE_BOSS_FOOD_CATEGORIES.has(value))return;
 const rows=stallCategorySelections(s);
 const index=rows.findIndex(x=>String(x.id)===LITTLE_BOSS_FOOD_CATEGORY_SID);
 const el=$('stallCategory_'+index);
 if(!el||!Array.from(el.options).some(x=>x.value===value))return;
 el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));
 el.focus();el.scrollIntoView({block:'center'});
}
function foodSafetyFieldHtml(s){`);
 s=once(s,"</div><p id=\"foodSafetyError\" role=\"alert\"></p></section>';",`</div><div id="littleBossFoodRedirect" role="status" hidden style="padding:10px;border:1px solid #d8c488;background:#fff8df"><p>販售或提供食品、飲料（含自製食品及飲品），請改選符合實際營業內容的攤位類別。</p><button type="button" class="btn" onclick="chooseLittleBossFoodCategory('餐飲桌攤')">改選餐飲桌攤</button><button type="button" class="btn" onclick="chooseLittleBossFoodCategory('餐車')">改選餐車</button></div><p id="foodSafetyError" role="alert"></p></section>';`.replace(/onclick="chooseLittleBossFoodCategory\('餐飲桌攤'\)"/,'onclick="chooseLittleBossFoodCategory(&quot;餐飲桌攤&quot;)"').replace(/onclick="chooseLittleBossFoodCategory\('餐車'\)"/,'onclick="chooseLittleBossFoodCategory(&quot;餐車&quot;)"'));
 s=once(s," const forced=Array.from(document.querySelectorAll('#stallCategoryFields select[id^=\"stallCategory_\"]')).some(el=>/餐飲|餐車|攤車|食品|飲品|飲料|美食|甜點|熟食|鹹食|food[ -]?truck/i.test(el.value));",` const categoryState=littleBossFoodCategoryState(ST.currentSession,select.value);
 const forced=categoryState.scoped?LITTLE_BOSS_FOOD_CATEGORIES.has(categoryState.cat):Array.from(document.querySelectorAll('#stallCategoryFields select[id^="stallCategory_"]')).some(el=>/餐飲|餐車|攤車|食品|飲品|飲料|美食|甜點|熟食|鹹食|food[ -]?truck/i.test(el.value));`);
 s=once(s," wrap.hidden=select.value!=='yes';"," const wrong=littleBossFoodCategoryState(ST.currentSession,select.value).wrong;\n const redirect=$('littleBossFoodRedirect');if(redirect)redirect.hidden=!wrong;\n wrap.hidden=select.value!=='yes'||wrong;");
 s=once(s," if(!choice)return '請選擇是否販售或提供食品、飲料';"," if(!choice)return '請選擇是否販售或提供食品、飲料';\n if(littleBossFoodCategoryState(s,choice).wrong)return LITTLE_BOSS_FOOD_CATEGORY_ERROR;");
 // Before child-age/products validation, redirect explicitly from chosen unsuitable category.
 s=once(s,"    choices[f.id]=draft.choices[f.id];", "    choices[f.id]=draft.choices[f.id];\n    if(String(f.id)===LITTLE_BOSS_FOOD_CATEGORY_SID&&littleBossFoodCategoryState(session,$('foodSafetyChoice')?.value).wrong)return {error:LITTLE_BOSS_FOOD_CATEGORY_ERROR};");
 return s;
}

// Tolerate only source formatting / equivalent quoted string literals. All original
// semantic tokens must match, exactly one occurrence. Never match arbitrary code.
function workerAnchorPattern(anchor){
 const quote=x=>String(x).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 function stringAlternative(value){
  const charPattern=(c,q)=>{
   if(c===q||c==='\\')return quote('\\'+c);
   if(c==='\n')return '\\\\n';
   if(c==='\r')return '\\\\r';
   if(c==='\t')return '\\\\t';
   const cp=c.codePointAt(0);
   if(cp>=0x80&&cp<=0xffff)return '(?:'+quote(c)+'|\\\\u'+cp.toString(16).split('').map(h=>/[a-f]/.test(h)?'['+h+h.toUpperCase()+']':h).join('')+')';
   return quote(c);
  };
  return '(?:'+["'",'"'].map(q=>q+Array.from(value,c=>charPattern(c,q)).join('')+q).join('|')+')';
 }
 const parts=[];
 for(let i=0;i<anchor.length;){
   const c=anchor[i];
   if(/\s/.test(c)){i++;continue;}
   if(c==="'"||c==='"'){
     let end=i+1;
     while(end<anchor.length&&anchor[end]!==c){if(anchor[end]==='\\')end++;end++;}
     if(end>=anchor.length)throw Error('Unterminated static anchor literal');
     const raw=anchor.slice(i,end+1);
     // Anchor is this file's own static literal, never input code.
     parts.push(stringAlternative(Function('return '+raw)()));
     i=end+1;continue;
   }
   const arrow=anchor.slice(i).match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s*=>/);
   if(arrow){parts.push('(?:'+quote(arrow[1])+'|'+quote('(')+'\\s*'+quote(arrow[1])+'\\s*'+quote(')')+')\\s*=>');i+=arrow[0].length;continue;}
   const word=anchor.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*|^\d+/);
   if(word){parts.push(['const','let','var'].includes(word[0])?'(?:const|let|var)':quote(word[0]));i+=word[0].length;}
   else{parts.push(quote(c));i++;}
 }
 return new RegExp(parts.join('\\s*'),'g');
}
function onceWorker(s,a,b){
 if(s.split(a).length===2)return s.replace(a,()=>b);
 const re=workerAnchorPattern(a);
 if([...s.matchAll(re)].length!==1)throw Error('Missing/repeated semantic worker anchor: '+a.slice(0,150));
 return s.replace(re,matched=>{const expect=a.match(/^\s*(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);const actual=matched.match(/^\s*(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);return expect&&actual&&expect[2]===actual[2]?b.replace(new RegExp('^\\s*'+expect[1]+'\\s+'+expect[2]+'\\b'),m=>m.replace(expect[1],actual[1])):b;});
}
export function worker(s){
 s=onceWorker(s,'function collectFoodSafetyProof(session,b,tenant,id,stallCategory,rule,answers){',`const LITTLE_BOSS_FOOD_CATEGORY_SID=${JSON.stringify(SID)};
const LITTLE_BOSS_NONFOOD_CATEGORIES=new Set(${JSON.stringify(nonfood)});
const LITTLE_BOSS_FOOD_CATEGORIES=new Set(${JSON.stringify(food)});
const LITTLE_BOSS_FOOD_CATEGORY_ERROR=${JSON.stringify(message)};
function littleBossFoodCategoryError(session,b,tenant,stallCategory){
 if(tenant!=='tuibile'||String(session?.id)!==LITTLE_BOSS_FOOD_CATEGORY_SID||registrationFormJson(session.modules_json,{})?.foodSafetyProof!==true)return '';
 return b?.foodSafetyProof?.declared==='yes'&&LITTLE_BOSS_NONFOOD_CATEGORIES.has(String(stallCategory?.value||''))?LITTLE_BOSS_FOOD_CATEGORY_ERROR:'';
}
function collectFoodSafetyProof(session,b,tenant,id,stallCategory,rule,answers){`);
 s=onceWorker(s," const category=String(stallCategory?.value||'');\n const must=", " const category=String(stallCategory?.value||'');\n const categoryError=littleBossFoodCategoryError(session,b,tenant,stallCategory);if(categoryError)return {error:categoryError};\n const must=");
 s=onceWorker(s,"const must=/餐飲|餐車|攤車|食品|飲品|飲料|美食|甜點|熟食|鹹食|food[ -]?truck/i.test(category)||/^(food|cart|truck)$/.test(String(rule?.kind??''));","const must=String(session.id)===LITTLE_BOSS_FOOD_CATEGORY_SID?LITTLE_BOSS_FOOD_CATEGORIES.has(category):/餐飲|餐車|攤車|食品|飲品|飲料|美食|甜點|熟食|鹹食|food[ -]?truck/i.test(category)||/^(food|cart|truck)$/.test(String(rule?.kind??''));");
 s=onceWorker(s," if(!must&&b.foodSafetyProof?.declared!=='yes'&&b.foodSafetyProof?.declared!=='no')return {error:'請選擇是否販售或提供食品、飲料'};",
 ` if(String(session.id)===LITTLE_BOSS_FOOD_CATEGORY_SID){
  const declared=b.foodSafetyProof?.declared;
  if(declared!=='yes'&&declared!=='no')return {error:'請選擇是否販售或提供食品、飲料'};
  if(must&&declared!=='yes')return {error:'餐飲類別請確認本次有販售或提供食品、飲料'};
  for(let i=answers.length-1;i>=0;i--)if(answers[i]?.key==='registrationFoodDeclaration'||answers[i]?.kind==='little_boss_food_declaration_v1')answers.splice(i,1);
  answers.push({key:'registrationFoodDeclaration',kind:'little_boss_food_declaration_v1',label:'是否販售或提供食品、飲料',value:declared==='yes'?'有':'沒有'});
 }
 if(!must&&b.foodSafetyProof?.declared!=='yes'&&b.foodSafetyProof?.declared!=='no')return {error:'請選擇是否販售或提供食品、飲料'};`);
 s=onceWorker(s,"  if(stallCategory?.error)return {error:stallCategory.error};","  if(stallCategory?.error)return {error:stallCategory.error};\n  const littleBossCategoryError=littleBossFoodCategoryError(ses,b,TENANT,stallCategory);if(littleBossCategoryError)return {error:littleBossCategoryError};");
 return s;
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv.length===5)fs.writeFileSync(process.argv[4],({front,worker})[process.argv[2]](fs.readFileSync(process.argv[3],'utf8')),{flag:'wx'});
