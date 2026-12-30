import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const ids=['SES_5c1f464a6844423b9bc3','SES_2a3b25f33d1c4419a8c9','SES_283ad4d2f6054181845a','SES_bf847a1e79114d31a87d'];
const pattern='/(?:餐車|攤車|餐飲車|food[ -]?truck)/i';
const keys=['fengleTruckLengthCm','fengleTruckWidthCm','fengleTruckOpenSpace'];
const scope=JSON.stringify(ids);
function once(s,a,b){if(s.split(a).length!==2)throw Error('Missing/repeated anchor: '+a.slice(0,150));return s.replace(a,b);}
export function front(s){
 s=once(s,'function renderStallRuleFields(session,f,n) {',`const FENGLE_TRUCK_SCOPE=new Set(${scope});
function needsFengleTruckDimensions(field,category){
 return TENANT_ID==='tuibile'&&FENGLE_TRUCK_SCOPE.has(String(field?.id))&&field.options.includes(category)&&${pattern}.test(category);
}
function fengleTruckPhotoRequired(session){
 return stallCategorySelections(session).some(f=>needsFengleTruckDimensions(f,stallCategoryDraftFor(session).choices[f.id]));
}
function truckPositiveCm(x){const v=String(x??'').trim();return /^[0-9]{1,5}$/.test(v)&&Number(v)>=1&&Number(v)<=10000;}
function renderStallRuleFields(session,f,n) {`);
 s=once(s,'  host.innerHTML=shelterHtml+',`  const showTruck=needsFengleTruckDimensions(f,stallCategoryDraftFor(session).choices[f.id]);
  const truckKeys=${JSON.stringify(keys)};
  if(!showTruck)truckKeys.forEach(k=>delete d[k]);
  const truckHtml=showTruck?'<fieldset style="border:1px solid #ddd;border-radius:8px;padding:12px"><legend>餐車尺寸（公分）</legend><label for="stall_rule_truck_length_'+n+'">車體長度（公分，必填）</label><input id="stall_rule_truck_length_'+n+'" class="f-input" type="number" inputmode="numeric" min="1" max="10000" step="1" required value="'+escHtml(d.fengleTruckLengthCm||'')+'" placeholder="例如：500"><label for="stall_rule_truck_width_'+n+'">車體寬度（公分，必填）</label><input id="stall_rule_truck_width_'+n+'" class="f-input" type="number" inputmode="numeric" min="1" max="10000" step="1" required value="'+escHtml(d.fengleTruckWidthCm||'')+'" placeholder="例如：200"><label for="stall_rule_truck_space_'+n+'">展開後所需空間（選填）</label><textarea id="stall_rule_truck_space_'+n+'" class="f-input" rows="2" maxlength="200" placeholder="例如：車門、遮棚展開後長600 × 寬300公分">'+escHtml(d.fengleTruckOpenSpace||'')+'</textarea><small>供主辦安排車位及動線，請以實際車體尺寸填寫。</small></fieldset>':'';
  host.innerHTML=shelterHtml+truckHtml+`);
 s=once(s,"  if(shelter)shelter.onchange",`  ['length','width','space'].forEach((k,i)=>{const e=$('stall_rule_truck_'+k+'_'+n);if(e)e.oninput=()=>{d[truckKeys[i]]=e.value;};});
  if(shelter)shelter.onchange`);
 s=once(s,'    if(Object.keys(out).length)details[f.id]=out;',`    if(needsFengleTruckDimensions(f,choices[f.id])){
      if(!truckPositiveCm(input?.fengleTruckLengthCm)||!truckPositiveCm(input?.fengleTruckWidthCm))return {error:'請填寫「'+f.name+'」餐車車體長度及寬度（整數公分）'};
      const space=String(input?.fengleTruckOpenSpace||'').trim();
      if(space.length>200)return {error:'餐車展開後所需空間最多 200 字'};
      out.fengleTruckLengthCm=String(Number(input.fengleTruckLengthCm));
      out.fengleTruckWidthCm=String(Number(input.fengleTruckWidthCm));
      if(space)out.fengleTruckOpenSpace=space;
    }
    if(Object.keys(out).length)details[f.id]=out;`);
 s=once(s,"function stallPhotoDisplayMode(session) {\n  const modes=", "function stallPhotoDisplayMode(session) {\n  if(fengleTruckPhotoRequired(session))return 'truck';\n  const modes=");
 s=once(s,"function stallPhotoPolicyText(mode) {","function stallPhotoPolicyText(mode) {\n  if(mode==='truck')return '請上傳一張餐車實際完整照片（必填），方便主辦安排位置。不可用商品照片或網址代替。';");
 s=once(s,"  $('stallPhotoSection').hidden=mode==='off';",`  const truck=mode==='truck', draft=stallPhotoDraftFor(session);
  if(typeof draft.truckMode==='boolean'&&draft.truckMode!==truck){
    draft.file=null;draft.link='';
    if($('stallPhotoUpload'))$('stallPhotoUpload').value='';
    if($('stallPhotoLink'))$('stallPhotoLink').value='';
    if($('stallPhotoRemove'))$('stallPhotoRemove').hidden=true;
    if($('stallPhotoFileStatus'))$('stallPhotoFileStatus').textContent='';
  }
  draft.truckMode=truck;
  if($('stallPhotoLink')){$('stallPhotoLink').hidden=truck;$('stallPhotoLink').style.display=truck?'none':'block';}
  const linkLabel=document.querySelector('label[for="stallPhotoLink"]');if(linkLabel){linkLabel.hidden=truck;linkLabel.style.display=truck?'none':'';}
  if($('stallPhotoLinkHint'))$('stallPhotoLinkHint').hidden=truck;
  if($('stallReviewFriendlyReminder'))$('stallReviewFriendlyReminder').hidden=truck;
  $('stallPhotoSection').hidden=mode==='off';`);
 s=once(s,"$('stallPhotoHeading').textContent=stallPhotoIsPast(mode)?", "$('stallPhotoHeading').textContent=truck?'餐車實際照片（必填）':stallPhotoIsPast(mode)?");
 s=once(s,"  if(mode==='off'&&stallPhotoMode(session)!=='category_rules'&&!hasBundleOption) return '';",`  const possibleTruck=TENANT_ID==='tuibile'&&stallCategorySelections(session).some(f=>FENGLE_TRUCK_SCOPE.has(String(f.id)));
  if(mode==='off'&&stallPhotoMode(session)!=='category_rules'&&!hasBundleOption&&!possibleTruck) return '';`);
 s=once(s,'<span id="stallPhotoPolicy">${stallPhotoPolicyText(mode)}</span> 上傳一張照片，或貼可開啟的 HTTPS 照片／相簿連結。','<span id="stallPhotoPolicy">${stallPhotoPolicyText(mode)}</span> <span id="stallPhotoLinkHint">上傳一張照片，或貼可開啟的 HTTPS 照片／相簿連結。</span>'.replace('連結.','連結。')); // anchor normalized below
 s=once(s,"  const d=stallPhotoDraftFor(session);\n  if(stallPhotoNeedsType(mode)","  const d=stallPhotoDraftFor(session);\n  if(mode==='truck')return d.file?'':'請上傳餐車實際完整照片（不可只貼網址）';\n  if(stallPhotoNeedsType(mode)");
 s=once(s,"body.stallDisplayPhoto={category:d.type,link:d.link.trim(),image:","body.stallDisplayPhoto={category:fengleTruckPhotoRequired(s)?'cart':d.type,link:fengleTruckPhotoRequired(s)?'':d.link.trim(),image:");
 s=once(s,"catch(e){showFormError(e.message||'無法讀取照片，請重新選擇');restoreBtn();return false;}","catch(e){showFormError(fengleTruckPhotoRequired(s)?'餐車照片無法讀取或過大，請重新上傳 JPG、PNG 或可讀取的手機相片。不可改貼網址。':e.message||'無法讀取照片，請重新選擇');restoreBtn();return false;}");
 s=once(s,"/餐飲|餐車|食品|飲品|飲料|美食|甜點|熟食|鹹食/.test(el.value)","/餐飲|餐車|攤車|食品|飲品|飲料|美食|甜點|熟食|鹹食|food[ -]?truck/i.test(el.value)");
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
 s=onceWorker(s,'function collectStallCategoryDetails(session,b,rule) {',`const FENGLE_TRUCK_SCOPE=new Set(${scope});
const FENGLE_TRUCK_DETAIL_KEYS=new Set(${JSON.stringify(keys)});
function fengleTruckScoped(session,b,tenant){
 return tenant==='tuibile'&&FENGLE_TRUCK_SCOPE.has(String(session?.id))&&${pattern}.test(String(b?.registrationStallCategories?.[session.id]||''));
}
function truckCm(x){const v=typeof x==='string'?x.trim():'';return /^[0-9]{1,5}$/.test(v)&&Number(v)>=1&&Number(v)<=10000?String(Number(v)):'';}
function collectStallCategoryDetails(session,b,rule) {`);
 s=onceWorker(s,"  let products='';\n  if(rule?.childAge===true)",`  let products='';
  if(fengleTruckScoped(session,b,b._tenantId)){
    const length=truckCm(entry?.fengleTruckLengthCm),width=truckCm(entry?.fengleTruckWidthCm);
    if(!length||!width)return {error:'請填寫餐車車體長度及寬度（整數公分）'};
    const space=typeof entry?.fengleTruckOpenSpace==='string'?entry.fengleTruckOpenSpace.trim():'';
    if(space.length>200)return {error:'餐車展開後所需空間最多 200 字'};
    for(const [key,label,value] of [['fengleTruckLengthCm','餐車車體長度（公分）',length],['fengleTruckWidthCm','餐車車體寬度（公分）',width],['fengleTruckOpenSpace','餐車展開後所需空間',space]])
      if(value)answers.push({key,kind:'fengle_truck_dimensions_v1',label,value});
  }
  if(rule?.childAge===true)`);
 s=onceWorker(s,"const answers=Array.isArray(base)?base.filter(x=>x?.key!==STALL_DISPLAY_PHOTO_KEY):[];\n  const mode=stallDisplayPhotoPolicy(session);","const answers=Array.isArray(base)?base.filter(x=>x?.key!==STALL_DISPLAY_PHOTO_KEY&&(!(tenant==='tuibile'&&FENGLE_TRUCK_SCOPE.has(String(session?.id)))||(!FENGLE_TRUCK_DETAIL_KEYS.has(x?.key)&&x?.kind!=='fengle_truck_dimensions_v1'))):[];\n  const truck=fengleTruckScoped(session,b,tenant);\n  const mode=truck?'truck':stallDisplayPhotoPolicy(session);");
 s=onceWorker(s,"  const input=b.stallDisplayPhoto||{};","  const input=b.stallDisplayPhoto||{};\n  if(truck&&!input.image)return {error:'請上傳餐車實際完整照片（不可只貼網址）'};");
 s=onceWorker(s,"  const link=stallDisplayPhotoLink(input.link);\n  if(input.link&&!link)","  const link=truck?'':stallDisplayPhotoLink(input.link);\n  if(!truck&&input.link&&!link)");
 const requiredAnchor="const required=mode==='required'||mode==='category_rules'||";
 const requiredNext="const required=truck||mode==='required'||mode==='category_rules'||";
 try{s=onceWorker(s,requiredAnchor,requiredNext);}catch(err){
   // Bundled local variables may gain a numeric suffix to avoid a shadowed name.
   const candidates=[...new Set(Array.from(s.matchAll(/\b(?:const|let|var)\s+(required\d+)\s*=/g),m=>m[1]))];
   const matches=candidates.filter(name=>[...s.matchAll(workerAnchorPattern(requiredAnchor.replace('const required=','const '+name+'=')))].length===1);
   if(matches.length!==1)throw err;
   s=onceWorker(s,requiredAnchor.replace('const required=','const '+matches[0]+'='),requiredNext.replace('const required=','const '+matches[0]+'='));
 }
 s=onceWorker(s,"label:mode==='category_rules'?'過往攤位陳列照':'攤位陳列照'","label:truck?'餐車實際照片':mode==='category_rules'?'過往攤位陳列照':'攤位陳列照'");
 // Scope this bundled-object fallback to collectStallDisplayPhoto only;
 // preserve the original three property spellings and local compiler names.
 const returnScopeStart=[...s.matchAll(/\bfunction\s+collectStallDisplayPhoto\s*\(/g)],returnScopeEnd=[...s.matchAll(/\bfunction\s+stallDisplayStorage\s*\(/g)];
 if(returnScopeStart.length!==1||returnScopeEnd.length!==1||returnScopeEnd[0].index<=returnScopeStart[0].index)throw Error('Missing/repeated collectStallDisplayPhoto return scope');
 const returnStart=returnScopeStart[0].index,returnEnd=returnScopeEnd[0].index;
 const returnScope=s.slice(returnStart,returnEnd);
 const property=k=>'(?:'+k+'|(?:'+k+'|"'+k+'"|\''+k+'\')\\s*:\\s*'+k+'(?:\\d+)?)';
 const returnRe=new RegExp('\\breturn\\s*\\{\\s*'+property('answers')+'\\s*,\\s*'+property('bytes')+'\\s*,\\s*'+property('path')+'\\s*,?\\s*\\}\\s*;','g');
 if([...returnScope.matchAll(returnRe)].length!==1)throw Error('Missing/repeated scoped return object: answers,bytes,path');
 const patchedReturnScope=returnScope.replace(returnRe,matched=>{
   const close=matched.lastIndexOf('}');
   const before=matched.slice(0,close),trailing=before.match(/\s*$/)?.[0]||'';
   const content=before.slice(0,before.length-trailing.length);
   return content+(content.endsWith(',')?'':',')+'truckProof:truck'+trailing+matched.slice(close);
 });
 s=s.slice(0,returnStart)+patchedReturnScope+s.slice(returnEnd);
 s=onceWorker(s,"const must=/餐飲|餐車|食品|飲品|飲料|美食|甜點|熟食|鹹食/.test(category)","const must=/餐飲|餐車|攤車|食品|飲品|飲料|美食|甜點|熟食|鹹食|food[ -]?truck/i.test(category)");
 // Exact source scopes for upload and cleanup; only adapt equivalent compiler
 // response/attachment local names, throw style and braces, never replace other routes.
 function patchScopedFunction(text,startName,endName,edit){
   const startMatches=[...text.matchAll(new RegExp('\\bfunction\\s+'+startName+'\\s*\\(','g'))];
   const endMatches=[...text.matchAll(new RegExp('\\bfunction\\s+'+endName+'\\s*\\(','g'))];
   // Include async token when present; preserve all source around the span.
   if(startMatches.length!==1||endMatches.length!==1||startMatches[0].index>=endMatches[0].index)throw Error('Missing/repeated worker function scope '+startName);
   const begin=startMatches[0].index,end=endMatches[0].index;
   return text.slice(0,begin)+edit(text.slice(begin,end))+text.slice(end);
 }
 s=patchScopedFunction(s,'saveStallDisplayPhoto','cleanupUnlinkedStallPhoto',scope=>{
   const argv=scope.match(/^function\s+saveStallDisplayPhoto\s*\(\s*env\d*\s*,\s*(attachment\d*)\s*\)/);
   if(!argv)throw Error('Unexpected saveStallDisplayPhoto signature');
   const attachment=argv[1];
   const original='陳列照上傳失敗，請再試一次或改貼連結';
   const messageRe=workerAnchorPattern("'"+original+"'").source;
   const statement=new RegExp('if\\s*\\(\\s*!\\s*(response\\d*)\\s*\\.\\s*ok\\s*\\)\\s*(?:throw\\s+(?:new\\s+)?Error\\s*\\(\\s*'+messageRe+'\\s*\\)\\s*;|\\{\\s*throw\\s+(?:new\\s+)?Error\\s*\\(\\s*'+messageRe+'\\s*\\)\\s*;\\s*\\})','g');
   if([...scope.matchAll(statement)].length!==1)throw Error('Missing/repeated scoped upload failure guard');
   return scope.replace(statement,matched=>{
      const candidate=matched.replace(new RegExp(messageRe),lit=>attachment+".truckProof?'餐車照片上傳失敗，請重新上傳':"+lit);
      return candidate+'\n  if('+attachment+'.truckProof)'+attachment+'.storedByThisAttempt=true;';
   });
 });
 s=patchScopedFunction(s,'cleanupUnlinkedStallPhoto','hGetStallDisplayPhoto',scope=>{
   const argv=scope.match(/^function\s+cleanupUnlinkedStallPhoto\s*\(\s*env\d*\s*,\s*tenant\d*\s*,\s*regId\d*\s*,\s*(attachment\d*)\s*\)/);
   if(!argv)throw Error('Unexpected cleanupUnlinkedStallPhoto signature');
   const attachment=argv[1];
   const guard=new RegExp('if\\s*\\(\\s*!\\s*'+attachment+'\\s*\\?\\.\\s*path\\s*\\)\\s*(?:return\\s*;|\\{\\s*return\\s*;\\s*\\})(?=\\s*try\\s*\\{)','g');
   if([...scope.matchAll(guard)].length!==1)throw Error('Missing/repeated scoped attachment cleanup guard');
   return scope.replace(guard,matched=>matched.replace(new RegExp('!\\s*'+attachment+'\\s*\\?\\.\\s*path'),expr=>expr+'||('+attachment+'.truckProof&&'+attachment+'.storedByThisAttempt!==true)'));
 });
 return s;
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv.length===5)fs.writeFileSync(process.argv[4],({front,worker})[process.argv[2]](fs.readFileSync(process.argv[3],'utf8')),{flag:'wx',mode:0o600});
