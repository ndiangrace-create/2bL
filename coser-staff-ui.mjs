import {downloadCoserWorkbook,downloadCoserFullWorkbook,httpsPhotoLink} from './coser-export.mjs?v=5c38e9fa';
export const COSER_WORKSPACE='SES_46f5567c897d42a181d6';
const names={solo:'幻日祭 Coser 全國賽｜單人組',duo:'幻日祭 Coser 全國賽｜雙人組',talent:'幻日祭達人秀',debut:'幻日祭亮相秀',photographer:'攝影參加登記'};
const photoAttendance=e=>e?.kind==='photographer'&&e.photographerRegistrationMode==='attendance-registration';
const photoRecordName=e=>photoAttendance(e)?'攝影參加登記':'攝影歷史紀錄';
const photoStatus=e=>photoAttendance(e)?({pending:'待確認',supplement:'待補件',accepted:'已確認',rejected:'未確認',cancelled:'已取消'})[e.status]:statuses[e.status];
export function photographerAttendanceStats(entries){
 const all=new Set(),byDate=new Map([['2027-03-13',new Set()],['2027-03-14',new Set()]]);
 let historical=0,unverified=0;
 for(const e of entries){
  if(e?.kind!=='photographer')continue;
  if(!photoAttendance(e)){historical++;continue;}
  if(!['pending','supplement','accepted'].includes(e.status)||submissionHeld(e))continue;
  const expected='REG-COSER-'+String(e.receipt||'').replaceAll('-','')+'-photographer';
  const id=String(e.registrationId||'').toLowerCase(),days=coserAvailabilityDates(e.availability);
  if(!receiptId.test(String(e.receipt||''))||id!==expected.toLowerCase()||!days?.length||days.some(d=>!byDate.has(d))){unverified++;continue;}
  all.add(id);for(const day of days)byDate.get(day).add(id);
 }
 return {uniqueCount:all.size,byDate:Object.fromEntries([...byDate].map(([d,ids])=>[d,ids.size])),historical,unverified};
}
const photoStatsLabel=stats=>'攝影預計到場｜3/13 '+stats.byDate['2027-03-13']+' 人｜3/14 '+stats.byDate['2027-03-14']+' 人｜整場不重複 '+stats.uniqueCount+' 人';
const statuses={pending:'待審',supplement:'待補件',accepted:'已錄取',rejected:'未錄取',cancelled:'已取消'};
const node=(tag,text='',classes='')=>{const n=document.createElement(tag);n.textContent=text;if(classes)n.className=classes;return n};
const button=(text,call)=>{const b=node('button',text,'btn secondary');b.type='button';b.addEventListener('click',call);return b};
const select=(label,items)=>{
 const s=node('select');s.setAttribute('aria-label',label);
 for(const [k,v] of items){const o=node('option',v);o.value=k;s.append(o);}
 return s;
};
export function authForMode({mode,tenant,authorization:auth,nativeRole,token,email}){
 if(tenant!=='tuibile'||!auth||auth.role!==nativeRole||typeof token!=='string'||token.split('.').length!==3||!email)return false;
 if(auth.allowedSessionIds!==null&&!auth.allowedSessionIds?.includes(COSER_WORKSPACE))return false;
 if(mode==='settings')return auth.capabilities?.canManageRegistrations===true&&auth.capabilities?.canManageTenantSettings===true&&['platform_super_admin','organizer_owner'].includes(auth.role);
 return mode==='onsite'?auth.capabilities?.canManageOnsite===true||auth.role==='session_coordinator':
 auth.capabilities?.canManageRegistrations===true;
}
// Project the original experience roster into the existing 2BL review queue.
export function validCoserDate(value){
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
}
export function coserAvailabilityDates(value){
 return Array.isArray(value)?Array.from(new Set(value.filter(validCoserDate))).sort():null;
}
const receiptId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
async function reviewQueueCall({endpoint,session,action,details={},signal}){
 const auth=session();
 if(!authForMode({...auth,mode:'admin'}))throw Error('沒有此場次的審核權限');
 const u=new URL(endpoint);u.searchParams.set('action',action);
 const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:auth.tenant,sessionId:COSER_WORKSPACE,email:auth.email,token:auth.token,...details}),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',signal});
 const x=await r.json().catch(()=>null);
 if(!r.ok||x?.ok!==true)throw Error(x?.error||'無法讀取或更新幻日祭報名');
 return x;
}
async function readOriginalCoserRoster(options){
 if(!authForMode({...options.session(),mode:'admin'}))return [];
 const x=await reviewQueueCall({...options,action:'coserAdminRoster'});
 if(!Array.isArray(x.entries))throw Error('幻日祭名單格式錯誤');
 const seen=new Set();
 return x.entries.filter(row=>{
  if(!row||!Object.hasOwn(statuses,row.status)||typeof row.receipt!=='string'||!receiptId.test(row.receipt)||!Object.hasOwn(names,row.kind))return false;
  const key=row.receipt.toLowerCase()+':'+row.kind;
  if(seen.has(key))return false;
  seen.add(key);
  return true;
 });
}
const duoRepresentativeConsentValid=r=>{const c=r?.duoRepresentativeConsent;return typeof r?.registrationId==='string'&&/^REG-COSER-[0-9a-f]{32}-duo$/i.test(r.registrationId)&&c?.version==='duo-representative-v3-20261231'&&c.accepted===true&&typeof c.acceptedAt==='string'&&Number.isFinite(Date.parse(c.acceptedAt));};
const submissionHeld=r=>r?.agreementSigningPending===true||['awaiting-signatures','awaiting-paper-review'].includes(r?.submissionState);
const submissionHoldText=r=>{const valid=['requiredCount','confirmedCount','remainingCount'].every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0)&&r.requiredCount===r.confirmedCount+r.remainingCount;const item=['itemRequiredCount','itemConfirmedCount','itemRemainingCount'].every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0)&&r.itemRequiredCount===r.itemConfirmedCount+r.itemRemainingCount&&r.itemRequiredCount>0;return (r.submissionState==='awaiting-paper-review'?'待紙本合約核對':'待完成簽署')+(item?'｜本項已確認 '+r.itemConfirmedCount+'/'+r.itemRequiredCount+' 位':'')+(valid?'｜整組已確認 '+r.confirmedCount+'/'+r.requiredCount+' 位':'')+'｜尚未進入正式審核，不可付款或報到';};
export async function readCoserReviewCounts(options){
 const entries=await readOriginalCoserRoster(options);
 const receiptKeys=new Set(entries.map(row=>row.receipt.toLowerCase()));
 const liveKeys=new Set(entries.filter(row=>['pending','supplement','accepted'].includes(row.status)).map(row=>row.receipt.toLowerCase()));
 const activeKeys=new Set(entries.filter(row=>['pending','supplement','accepted'].includes(row.status)&&!submissionHeld(row)).map(row=>row.receipt.toLowerCase()));
 return {photographerAttendanceStats:photographerAttendanceStats(entries),receipts:receiptKeys.size,activeReceipts:activeKeys.size,historicalReceipts:[...receiptKeys].filter(k=>!liveKeys.has(k)).length,
   heldEntries:entries.filter(row=>['pending','supplement','accepted'].includes(row.status)&&submissionHeld(row)).length,
   pending:entries.filter(row=>row.status==='pending'&&!submissionHeld(row)).length,
   accepted:entries.filter(row=>row.status==='accepted'&&!submissionHeld(row)).length};
}
export async function readCoserReviewQueue(options){
 const entries=await readOriginalCoserRoster(options);
 return entries.filter(row=>row.status==='pending'||(['supplement','accepted'].includes(row.status)&&submissionHeld(row))).map(row=>{
  const receipt=row.receipt.toLowerCase(),id='coser:'+receipt+':'+row.kind;
  return {id,todoSource:'coser',receipt,registrationId:typeof row.registrationId==='string'?row.registrationId:'',coserKind:row.kind,sessionId:COSER_WORKSPACE,sessionName:row.kind==='photographer'?photoRecordName(row):names[row.kind],brandName:photoAttendance(row)?'攝影參加日期登記':typeof row.summary==='string'&&row.summary?row.summary:names[row.kind],kind:submissionHeld(row)?'signaturePending':'pending',reviewStatus:submissionHeld(row)?'待簽署':'待審核',
   submissionState:row.submissionState,agreementSigningPending:submissionHeld(row),agreementSigningComplete:row.agreementSigningComplete===true,requiredCount:row.requiredCount,confirmedCount:row.confirmedCount,remainingCount:row.remainingCount,paperPendingCount:row.paperPendingCount,duoRepresentativeConsent:duoRepresentativeConsentValid(row)?row.duoRepresentativeConsent:undefined,itemRequiredCount:row.itemRequiredCount,itemConfirmedCount:row.itemConfirmedCount,itemRemainingCount:row.itemRemainingCount,itemPaperPendingCount:row.itemPaperPendingCount,
   registeredAt:typeof row.registeredAt==='string'?row.registeredAt:'',
   ...(['solo','duo'].includes(row.kind)&&Number.isSafeInteger(row.contestFeeTwd)&&row.contestFeeTwd>=0&&row.contestFeeTwd<=1000000?{contestFeeTwd:row.contestFeeTwd}:{}),
   availability:coserAvailabilityDates(row.availability),
   assignedDate:row.kind!=='photographer'&&validCoserDate(row.assignedDate)?row.assignedDate:null,
   ...(row.kind==='photographer'?{photographerRegistrationMode:photoAttendance(row)?'attendance-registration':undefined,badgePhotoProvided:photoAttendance(row)&&row.badgePhotoProvided===true,experience:photoAttendance(row)?'':typeof row.experience==='string'?row.experience:''}:{})};
 });
}
function optionalStagePhotoLink(res,badgePhoto){if(badgePhoto)return '';try{return httpsPhotoLink(decodeURIComponent(res.headers.get('X-Coser-Supplemental-Photo-Url')||''));}catch{return '';}}
export async function readCoserReviewAttachment({endpoint,session,receipt,kind,signal,badgePhoto=false}){
 const auth=session();
 if(!authForMode({...auth,mode:'admin'})||typeof receipt!=='string'||!receiptId.test(receipt)||!Object.hasOwn(names,kind))throw Error('目前無法讀取這筆報名');
 const url=new URL(endpoint);url.searchParams.set('action','coserReviewPhoto');
 const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:COSER_WORKSPACE,email:auth.email,token:auth.token,receipt,kind}),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',signal});
 if(!res.ok){
  if(res.status===404)return null;
  throw Error(res.status===401||res.status===403?'登入或場次權限已變更，請重新登入。':'暫時讀不到附件，請再試一次。');
 }
 if(res.headers.get('content-type')?.startsWith('application/json')){
  if(badgePhoto)throw Error('攝影證照片必須由私密附件讀取');
  const data=await res.json(),link=data?.ok===true?httpsPhotoLink(data.externalPhotoUrl):'';
  if(!link)throw Error('附件連結格式不正確。');
  return {link};
 }
 if(kind==='photographer'&&!badgePhoto)throw Error('攝影歷史附件格式不正確。');
 const photo=await res.blob();
 if(!['image/jpeg','image/png'].includes(photo.type)||!photo.size||photo.size>2097152)throw Error('照片格式不正確。');
 return {photo,supplementalPhotoUrl:optionalStagePhotoLink(res,badgePhoto)};
}
export async function saveCoserQueueReview({endpoint,session,receipt,kind,status,note}){
 if(typeof receipt!=='string'||!receiptId.test(receipt)||!Object.hasOwn(names,kind)||!['accepted','rejected','supplement'].includes(status))throw Error('這筆報名無法審核');
 return reviewQueueCall({endpoint,session,action:'coserReview',details:{receipt,kind,expectedStatus:'pending',status,note:String(note||'').trim().slice(0,300)}});
}
export async function downloadCoserStaffWorkbook({mode='admin',endpoint,session,kind='all'}){
 const auth=session(),onsite=mode==='onsite';
 if(!authForMode({...auth,mode}))throw Error('目前登入沒有這個場次的 Excel 下載權限');
 const u=new URL(endpoint);u.searchParams.set('action',onsite?'coserOnsiteExport':'coserExport');
 const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:COSER_WORKSPACE,email:auth.email,token:auth.token,kind}),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});
 const x=await r.json().catch(()=>null);
 if(!r.ok||x?.ok!==true||!Array.isArray(x.entries))throw Error(x?.error||'無法確認名單，不下載舊資料。');
 return downloadCoserWorkbook(x.entries,{kind,onsite});
}
export function authForCoserFullExport(auth){
 return authForMode({...auth,mode:'admin'})&&['platform_super_admin','organizer_owner'].includes(auth.nativeRole);
}
export async function downloadCoserFullStaffWorkbook({endpoint,session,kind='all'}){
 const auth=session();
 if(!authForCoserFullExport(auth))throw Error('完整個資名單限本場授權主辦或總管理員');
 const u=new URL(endpoint);u.searchParams.set('action','coserFullExport');
 const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'coserFullExport',tenant:'tuibile',sessionId:COSER_WORKSPACE,email:auth.email,token:auth.token,kind}),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});
 const x=await r.json().catch(()=>null);
 const current=session();
 if(!r.ok||x?.ok!==true||x.complete!==true||!authForCoserFullExport(current)||current.token!==auth.token||current.email!==auth.email||current.authorization!==auth.authorization)throw Error('無法核實完整報名資料或權限已變更，未下載。');
 const filename=downloadCoserFullWorkbook(x,{kind});
 return {filename,total:x.total,partialCount:x.entries.filter(e=>e.dataState==='legacy_partial').length};
}
export async function readCoserOrganizerSettings({endpoint,session}){
 const x=session();
 if(!authForMode({...x,mode:'settings'}))throw Error('目前登入沒有修改報名設定的權限');
 const u=new URL(endpoint);u.searchParams.set('action','coserOrganizerSettings');
 const res=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:COSER_WORKSPACE,email:x.email,token:x.token}),cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});
 const g=await res.json().catch(()=>null);
 if(!res.ok||g?.ok!==true)throw Error(g?.error||'無法讀取四項設定');
 return g;
}
// Split only when all five stored rules carry one byte-identical shared agreement suffix.
// Never re-create a marker or trim immutable agreement bytes on a settings save.
function separateOrganizerRules(options){
 const roles=['solo','duo','talent','debut','photographer'],parts={};
 for(const k of roles){
  const raw=options?.[k]?.rule;
  if(typeof raw!=='string'||(raw.match(/【幻日祭活動規範合約｜/g)||[]).length!==1)return null;
  const m=/(?:^|\r?\n\r?\n)【幻日祭活動規範合約｜([A-Za-z0-9][A-Za-z0-9._-]{0,31})】\r?\n/.exec(raw);
  if(!m)return null;
  const intro=raw.slice(0,m.index),body=raw.slice(m.index+m[0].length),suffix=raw.slice(m.index);
  if(!intro.trim()||!body.trim())return null;
  parts[k]={raw,intro,body,suffix,version:m[1]};
 }
 const first=parts.solo;
 if(roles.some(k=>parts[k].suffix!==first.suffix))return null;
 return {parts,body:first.body,version:first.version};
}
// The editor's rule previews remain read-only; price comes only from the authoritative editable fee field.
function organizerRulePreview(k,intro,fee){
 if(k==='debut')return intro.replace(/^【亮相秀｜免費，非競賽】/m,'【亮相秀｜非競賽】');
 if(k==='talent')return intro.replace(/^【達人秀｜免費，採報名審核】/m,'【達人秀｜採報名審核】');
 if(!['solo','duo'].includes(k)||!Number.isSafeInteger(fee)||fee<0||fee>1000000)return intro;
 const target=k==='solo'?/^【費用】(?:NT\$[0-9,]+|免費)／人，錄取後再依報名紀錄繳費。單人組與雙人組擇一報名。(?:\r?\n|$)/m:/^【費用】(?:NT\$[0-9,]+|免費)／組，錄取後再依同一筆報名紀錄繳費。單人組與雙人組擇一報名。(?:\r?\n|$)/m;
 return intro.replace(target,'').replace(/^【費用】免費，單人組與雙人組擇一報名。(?:\r?\n|$)/m,'');
}
export async function mountStaffWorkspace({root,mode,endpoint,session,onSettingsSaved,resolveNativeId,onRegistrationMail,onSubmissionReview,canReviewSubmission}){
 const onsite=mode==='onsite',settingsOnly=mode==='settings',safe=()=>authForMode({...session(),mode});
 if(settingsOnly&&!safe())throw Error('目前登入沒有修改報名設定的權限');
 const css=node('style',`.coser-ops,.coser-ops *{box-sizing:border-box;min-width:0}.coser-ops{max-width:980px;margin:auto;overflow-wrap:anywhere}.coser-ops button,.coser-ops input,.coser-ops select,.coser-ops textarea{max-width:100%;min-height:44px}.coser-ops .co-flow{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:.55rem 0}.coser-ops article{padding:.8rem;border:1px solid #d7d2de;border-radius:.5rem;margin:.55rem 0;background:#fff;color:#202538}.coser-ops h3,.coser-ops p{margin:.45rem 0}.coser-ops .co-state{font-weight:700}.coser-ops [data-error=true]{color:#a20f25}.coser-ops .co-btn{width:100%}.coser-ops .co-notes{width:100%}`);
 const pane=node('section','','coser-ops');
 pane.append(css);
 if(!settingsOnly)pane.append(node('p',onsite?'只顯示錄取名單；同一人參加多項，分項報到。':'同一筆收件可有多項；每項單獨審核、排上台順序。一般名單不顯示證件與聯絡資料。'));
 const list=node('div'),bar=node('div','','co-flow'),header=node('div','','co-flow'),msg=node('p','','co-state');msg.setAttribute('role','status');
 const kinds=select('篩選報名項目',[['all','全部項目'],...Object.entries(names)]), states=select('篩選審核狀態',[['all','全部狀態'],['signaturePending','待完成簽署'],...Object.entries(statuses)]);
 const availabilityFilter=select('依可參與日期篩選',[['all','全部可參與日期']]);
 const assignmentFilter=select('依主辦安排日期篩選',[['all','全部安排日期'],['unassigned','尚未安排']]);
 const search=node('input');search.type='search';search.placeholder='搜尋收件編號或演出';search.setAttribute('aria-label','搜尋收件編號或演出');
 const total=node('p'),photoStats=node('p'),photoLegacyStats=node('p');photoStats.dataset.coserPhotoStats='';photoLegacyStats.dataset.coserPhotoHistoryStats='';
 let rows=[],busy=false,closed=false,datedReady=false,datedDays=[];
 const identityDetails=new Map();
 const photoViews=new Map();
 function revokePhotos(){for(const {blob} of photoViews.values())if(blob)URL.revokeObjectURL(blob);photoViews.clear();}
 function notice(text,error=false){msg.textContent=text;msg.dataset.error=String(error);}
 async function call(action,p={}){
  if(!safe())throw Error('目前登入沒有這個場次的權限');
  const auth=session(),u=new URL(endpoint);u.searchParams.set('action',action);
  const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:COSER_WORKSPACE,email:auth.email,token:auth.token,...p}),cache:'no-store',referrerPolicy:'no-referrer'});
  const j=await r.json().catch(()=>null);
  if(!r.ok||j?.ok!==true)throw Error(j?.error||'暫時不能確認，請重新整理');
  return j;
 }
 function freeze(){pane.querySelectorAll('button,input,select,textarea').forEach(n=>n.disabled=true);}
 async function task(fn){
  if(busy||closed)return;
  busy=true;freeze();notice('處理中…');
  try{await fn()}catch(e){notice(e.message,true);}
  finally{busy=false;pane.querySelectorAll('button,input,select,textarea').forEach(n=>n.disabled=false);if(!settingsOnly)render();}
 }
 const configure=()=>{const a=session().authorization;return !onsite&&safe()&&a.capabilities?.canManageTenantSettings===true&&['platform_super_admin','organizer_owner'].includes(a.role);};
 const settingsPanel=node('section');
 pane.append(settingsPanel);
 function settingsInputs(config){
  const box=node('article'),shared=separateOrganizerRules(config.options);
  box.append(node('h3','報名項目設定'),node('p','時間以台灣時間為準。各項可分別設定名稱、名額與是否開放。名額留白不限，開始與截止時間都可各自留白。這一區按「儲存報名項目設定」即可。'));
  if(shared){
   const details=node('details');details.dataset.coserSharedAgreement='';details.append(node('summary','共同活動合約｜'+shared.version+'（唯讀，全部項目共用）'));
   const full=node('pre',shared.body);full.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:.7rem 0';details.append(full);
   box.append(node('p','以下各項只顯示專屬規則，暫供唯讀確認。規則與合約須同步更新版本，請由系統管理員協助。儲存其他設定時保留原規則與共同合約。'),details);
  }else{
   const warning=node('p','共同合約未能確認為完全一致；以下保留各項原始全文（唯讀），避免誤覆蓋；原文可能有舊費用，應以各組報名費欄位為準。規則與合約須同步更新版本，請由系統管理員協助。仍可修改名稱、名額及收件設定。');warning.dataset.error='true';warning.setAttribute('role','status');box.append(warning);
  }
  const row=(label,input)=>{const l=node('label',label,'co-flow');l.append(input);return l;};
  const accept=node('input');accept.type='checkbox';accept.checked=config.accepting===true;
  const taipei=v=>v?new Date(Date.parse(v)+8*3600000).toISOString().slice(0,16):'';
  const start=node('input'),end=node('input');
  start.type=end.type='datetime-local';start.value=taipei(config.startAt);end.value=taipei(config.endAt);
  box.append(row('允許對外收件',accept),row('開始收件',start),row('截止收件',end));
  const fields={};
  const feeFields={};
  const hasCompetitionFees=config.competitionFees&&typeof config.competitionFees==='object';
  if(hasCompetitionFees&&!config.options?.solo)throw Error('無法確認單人組報名設定，請重新載入設定');
  if(hasCompetitionFees)for(const k of ['solo','duo']){
   const val=config.competitionFees[k];
   if(!Number.isSafeInteger(val)||val<0||val>1000000)throw Error('無法確認已儲存的全國賽費用，請重新載入設定');
  }
  for(const k of ['debut','talent',...(config.options?.solo?['solo']:[]),'duo','photographer']){
   const section=node('fieldset'),legend=node('legend',names[k]);section.dataset.coserOption=k;
   const option=config.options?.[k]??{}, on=node('input'),displayName=node('input'),capacity=node('input'),rule=node('textarea','','co-notes');
   on.type='checkbox';on.checked=option.accepting===true;capacity.type='number';capacity.min='1';capacity.max='10000';capacity.step='1';capacity.value=option.capacity??'';
   displayName.type='text';displayName.maxLength=120;displayName.placeholder=names[k];displayName.value=option.displayName??'';
   capacity.placeholder='留白不限';
   const part=shared?.parts[k],originalRule=option.rule??null;
   rule.maxLength=part?Math.max(0,50000-part.suffix.length):50000;
   rule.value=part?organizerRulePreview(k,part.intro,config.competitionFees?.[k]):(originalRule??'');rule.rows=5;rule.readOnly=true;
   if(part)rule.dataset.coserRuleIntro=k;else rule.dataset.coserRuleOriginal=k;
   const initialRuleValue=rule.value;
   section.append(legend);
   if(hasCompetitionFees&&['solo','duo'].includes(k)){
    const input=node('input');input.type='number';input.inputMode='numeric';input.min='0';input.max='1000000';input.step='1';input.required=true;input.value=String(config.competitionFees[k]);input.dataset.coserFeeKind=k;
    section.append(row(k==='solo'?'單人組報名費（元／人）':'雙人組報名費（元／組）',input),node('p','錄取後再依報名紀錄繳費；改價只影響之後送出的報名，已報名金額不變。填 0 表示免費。'));feeFields[k]=input;
   }else if(k==='debut'||k==='talent'||k==='photographer'){const fee=node('p',k==='debut'?'亮相秀：免費':k==='talent'?'達人秀：免費':'攝影參加登記：免費');fee.dataset.coserFreeKind=k;section.append(fee);}
   section.append(row('公開名稱（留白使用原名稱）',displayName),row('開放此項',on),row(k==='duo'?'名額（組）':'名額（人）',capacity),row(part?'此項專屬報名規則（唯讀）':'此項完整原始規則（唯讀）',rule));
   let dates=null;
   if(k==='photographer'){
    dates=node('textarea','','co-notes');dates.rows=3;dates.maxLength=350;dates.placeholder='YYYY-MM-DD，每行一天';dates.value=(Array.isArray(option.availableDates)?option.availableDates:[]).join('\n');
    section.append(row('可參加日期（每行一天）',dates));
   }
   box.append(section);fields[k]={on,displayName,capacity,rule,dates,part,originalRule,initialRuleValue};
  }
  box.append(button('儲存報名項目設定',()=>task(async()=>{
   if(!configure())throw Error('目前登入沒有修改報名設定的權限');
   const options={};
   for(const [k,f] of Object.entries(fields)){
    const capacity=f.capacity.value===''?null:Number(f.capacity.value);
    const rule=f.originalRule;
    if(f.rule.value!==f.initialRuleValue)throw Error(names[k]+'：規則與合約須同步更新版本，請由系統管理員協助。');
    if(capacity!==null&&(!Number.isSafeInteger(capacity)||capacity<1||capacity>10000)||f.on.checked&&!(typeof rule==='string'&&rule.trim()))throw Error(names[k]+'：如有設定名額，請填正整數；開放前請填報名規則。');
    options[k]={accepting:f.on.checked,capacity,rule,displayName:f.displayName.value.trim()||null};
    if(f.dates){
     const dates=f.dates.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
     const valid=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
     if(dates.length>31||new Set(dates).size!==dates.length||!dates.every(valid)||f.on.checked&&!dates.length)throw Error('攝影參加登記：請逐行填不重複的有效可參加日期，開放前至少一天。');
     options[k].availableDates=dates;
    }
   }
   if(start.value&&end.value&&start.value>=end.value)throw Error('請填有效的起訖時間。');
   const toIso=x=>x?x+':00+08:00':null;
   const competitionFees=Object.keys(feeFields).length?{}:null;
   for(const [kind,input] of Object.entries(feeFields)){
    const n=Number(input.value);
    if(!/^\d{1,7}$/.test(input.value)||!Number.isSafeInteger(n)||n<0||n>1000000)throw Error('全國賽報名費不可留白，請填寫 0 或正整數。');
    competitionFees[kind]=n;
   }
   const g=await call('coserOrganizerSaveSettings',{revision:config.revision,accepting:accept.checked,startAt:toIso(start.value),endAt:toIso(end.value),options,...(competitionFees?{competitionFees}:{})});
   settingsInputs(g);notice('報名設定已儲存。');if(settingsOnly)void onSettingsSaved?.();
  })),button('重新載入設定',()=>task(async()=>settingsInputs(await call('coserOrganizerSettings')))));
  settingsPanel.replaceChildren(box);
 }
 const loadSettings=()=>task(async()=>{settingsInputs(await call('coserOrganizerSettings'));notice('');});
 if(configure())settingsPanel.append(button(settingsOnly?'重新載入報名項目設定':'設定名額、規則、期間與可參加日期',loadSettings));
 if(settingsOnly){
  pane.prepend(msg);root.replaceChildren(pane);
  await loadSettings();
  return {close(){closed=true;root.replaceChildren();}};
 }
 async function load(){
  const x=await call(onsite?'coserOnsite':'coserAdminRoster');
  rows=(Array.isArray(x.entries)?x.entries:[]).filter(e=>Object.hasOwn(names,e.kind)&&Object.hasOwn(statuses,e.status)&&(!onsite||e.status==='accepted'));
  const dates=Array.from(new Set(rows.flatMap(e=>[...(coserAvailabilityDates(e.availability)||[]),...(e.kind!=='photographer'&&validCoserDate(e.assignedDate)?[e.assignedDate]:[])]))).sort();
  const options=(filter,first,extra=[])=>{const previous=filter.value;filter.replaceChildren(...[[ 'all',first],...extra,...dates.map(d=>[d,d])].map(([v,t])=>new Option(t,v)));filter.value=Array.from(filter.options).some(o=>o.value===previous)?previous:'all';};
  options(availabilityFilter,'全部可參與日期',[['missing','舊件未提供／待確認']]);
  options(assignmentFilter,'全部安排日期',[['unassigned','尚未安排（演出項目）'],['not-applicable','不適用（攝影登記）']]);
  await refreshDatedReady();
 }
 const refresh=button('重新整理',()=>task(async()=>{identityDetails.clear();revokePhotos();await load();notice('已更新名單。');}));
 const dateAttendancePanel=node('section');
 const datedButton=button('實際活動日報到',()=>openDatedAttendance());
 datedButton.style.display='none';
 async function refreshDatedReady(){
  datedReady=false;datedDays=[];datedButton.style.display='none';dateAttendancePanel.replaceChildren();
  if(mode!=='admin'&&mode!=='onsite')return;
  try{
   const a=await call('agreementSigningAdminAvailability');
   datedReady=a?.coserNativeAttendanceAvailable===true&&Array.isArray(a.activityDates)&&a.activityDates.length>0&&a.activityDates.every(validCoserDate);
   if(datedReady){datedDays=Array.from(new Set(a.activityDates)).sort();datedButton.style.display='';}
  }catch{/* Existing protected check-in works until authoritative dated mode enabled. */}
 }
 function isDatedRow(r,day){
  return r?.activityDate===day&&typeof r.registrationId==='string'&&/^REG-COSER-[0-9a-f]{32}-(?:solo|duo|talent|debut|photographer)$/i.test(r.registrationId)&&receiptId.test(r.receipt)&&Object.hasOwn(names,r.kind)&&
   (r.kind==='duo'?['duo-1','duo-2'].includes(r.role):r.role===r.kind)&&
   r.registrationId.toLowerCase()==='reg-coser-'+r.receipt.replaceAll('-','').toLowerCase()+'-'+r.kind&&
   typeof r.checkedIn==='boolean'&&(r.attendanceRevision===null||typeof r.attendanceRevision==='string'&&receiptId.test(r.attendanceRevision));
 }
 async function confirmedNamesForDay(day){
  const namesByRow=new Map(),seen=new Set();let cursor=null;
  do{
   const x=await call('agreementSigningOnsiteRoster',{activityDate:day,cursor,limit:100});
   if(!Array.isArray(x.rows)||x.rows.length>100)throw Error('無法取得實際報名姓名');
   for(const row of x.rows){
    if(row.tenant!=='tuibile'||row.sessionId!==COSER_WORKSPACE||row.activityDate!==day||typeof row.registrationId!=='string'||typeof row.role!=='string'||!['signed','paper','unsigned'].includes(row.agreementState))continue;
    const rep=duoRepresentativeConsentValid(row),physicalOnly=rep&&row.role==='duo-2';
    if(typeof row.signer?.label!=='string'||!row.signer.label.trim()||row.signer.label.length>200)continue;
    if(rep&&(!['duo-1','duo-2'].includes(row.role)||row.agreementState!=='unsigned'))continue;
    const key=row.registrationId+'\0'+row.role;
    if(namesByRow.has(key))throw Error('人員名單有重複，未顯示操作');
    namesByRow.set(key,{name:row.signer.label,state:row.agreementState,physicalOnly,representativeConsent:rep&&row.role==='duo-1',requiresGuardian:row.paperRequiredReason==='guardian'||row.requiresGuardian===true||row.guardianRequiredForRole===true,groupGuardian:rep&&row.duoRepresentativeConsent.guardianPaperRequired===true});
   }
   cursor=x.nextCursor??null;
   if(cursor!==null){if(typeof cursor!=='string'||!cursor||seen.has(cursor)||seen.size>100)throw Error('姓名分頁異常');seen.add(cursor);}
  }while(cursor!==null);
  return namesByRow;
 }
 function openDatedAttendance(){
  if(!datedReady||!safe())return;
  const initial=session(),sameOwner=()=>{const a=session();return safe()&&a.tenant===initial.tenant&&a.token===initial.token&&a.email===initial.email&&a.authorization===initial.authorization&&a.nativeRole===initial.nativeRole;};
  dateAttendancePanel.replaceChildren(node('h3','實際活動日報到'),node('p','只顯示主辦已確認的演出／攝影工作日期；報到及電子合約獨立記錄。'));
  const daySelect=select('實際報到日期',datedDays.map(d=>[d,d]));
  const resultPane=node('div'),loadButton=button('讀取本日實際名單',()=>loadDay(daySelect.value));
  dateAttendancePanel.append(daySelect,loadButton,resultPane);
  let generation=0;
  daySelect.onchange=()=>{generation++;resultPane.replaceChildren();};
  async function loadDay(day){
   if(!datedReady||!sameOwner()||!datedDays.includes(day))return;
   const current=++generation;loadButton.disabled=true;resultPane.textContent='正在讀取本日名單…';
   try{
    const data=await call('coserNativeDateRoster',{activityDate:day});
    if(!Array.isArray(data.rows)||!data.rows.every(r=>isDatedRow(r,day)))throw Error('本日實際名單格式無法確認');
    const keys=new Set();
    for(const r of data.rows){const k=r.registrationId+'\0'+r.role;if(keys.has(k))throw Error('本日人員有重複');keys.add(k);}
    const namesByRow=await confirmedNamesForDay(day).catch(()=>new Map());
    if(current!==generation||closed||!sameOwner()||daySelect.value!==day)return;
    resultPane.replaceChildren(node('p','本日 '+Number(data.personCount||0)+' 人｜已報到 '+Number(data.checkedInCount||0)+' 人'));
    if(Number(data.unassignedPersonCount)>0)resultPane.append(node('p','尚有 '+Number(data.unassignedPersonCount)+' 人的實際日期待主辦確認，未列入本日。'));
    if(!data.rows.length)resultPane.append(node('p','本日沒有已確認實際日期的人員。'));
    for(const r of data.rows){
     const item=node('article'),label=namesByRow.get(r.registrationId+'\0'+r.role);
     item.append(node('h4',names[r.kind]+(r.role==='duo-1'?'｜選手 1':r.role==='duo-2'?'｜選手 2':'')),node('p','報名編號 '+r.registrationId),node('p',label?.name||'姓名尚未核實'),node('p','本日：'+(r.checkedIn?'已報到':'未報到')+'｜'+(label?.representativeConsent?'代表人已勾選同意（非電子簽署）':label?.physicalOnly?'隊友由代表填寫；本人現場核對親簽':r.registrationAgreementConsentAccepted===true?'報名時已勾選同意（非電子簽署）':'電子合約：'+(label?.state==='signed'?'已簽署':label?.state==='paper'?'紙本待核':'尚未核實／未簽署'))),node('p','整筆報到：'+(r.overallCheckedIn===true?'已完成':'尚未完成')));
     const required=r.kind==='solo'||r.kind==='duo';
     const repSlot=label?.representativeConsent===true||label?.physicalOnly===true, checkboxConsent=r.registrationAgreementConsentAccepted===true, guardianRequired=r.guardianRequiredForRole===true, ageUnknown=checkboxConsent&&r.guardianAgeUnconfirmed===true;
     const guardianScopeKnown=(!repSlot&&!checkboxConsent||typeof r.guardianRequiredForRole==='boolean'&&typeof r.guardianPaperVerified==='boolean')&&(!checkboxConsent||typeof r.guardianPaperRequired==='boolean'&&typeof r.guardianAgeUnconfirmed==='boolean'&&guardianRequired===(r.guardianPaperRequired||r.guardianAgeUnconfirmed))&&(!guardianRequired||!r.checkedIn||r.guardianPaperVerified===true);
     if(label?.physicalOnly)item.append(node('p','請由實際隊友本人到場，核對已登記姓名、身分與紙本親簽；不在現場名單顯示年齡、電話等資料。'));
     if(ageUnknown)item.append(node('p','報名未確認年齡，請現場核對；未滿18歲須確認家長／法定代理人同意文件。'));
     else if(guardianRequired||label?.requiresGuardian)item.append(node('p','此人需家長／法定代理人同意文件，請現場核對。'));
     else if(label?.groupGuardian)item.append(node('p','本組有需家長／法定代理人同意的成員，請現場依實際人員核對。'));
     const idBox=node('input'),paperBox=node('input'),guardianBox=node('input');
     if(!r.checkedIn){for(const [field,txt] of [...(required?[[idBox,'已當面核對本人身分'],[paperBox,'已當面核對本人親簽']]:[]),...(guardianRequired?[[guardianBox,ageUnknown?'已核對年齡；未滿18歲已核對家長／法定代理人同意文件':'已核對家長／法定代理人同意文件']]:[])]){field.type='checkbox';const l=node('label',txt,'co-flow');l.prepend(field);item.append(l);}}
     const mark=button(r.checkedIn?'撤銷本日報到':'確認本日報到',async()=>{
      if(current!==generation||daySelect.value!==day||!datedReady||!sameOwner()||!label||!guardianScopeKnown)return;
      if(!r.checkedIn&&((required&&!(idBox.checked&&paperBox.checked))||(guardianRequired&&!guardianBox.checked)))return;
      mark.disabled=true;
      try{
       const out=await call('coserNativeMarkArrival',{registrationId:r.registrationId,role:r.role,activityDate:day,checked:!r.checkedIn,expectedRevision:r.attendanceRevision,identityVerified:r.checkedIn?r.identityVerified===true:required&&idBox.checked,onsiteSignatureVerified:r.checkedIn?r.onsiteSignatureVerified===true:required&&paperBox.checked,guardianVerified:r.checkedIn?r.guardianPaperVerified===true:guardianRequired&&guardianBox.checked});
       if(out.checkedIn!==!r.checkedIn)throw Error('未取得明確報到確認；請重新讀取。');
       if(current===generation&&sameOwner())await loadDay(day);
      }catch(e){if(current===generation)notice(e.message,true);}
      finally{mark.disabled=false;}
     });
     const update=()=>mark.disabled=!label||!guardianScopeKnown||(!r.checkedIn&&(r.feeReady!==true||(required&&!(idBox.checked&&paperBox.checked))||(guardianRequired&&!guardianBox.checked)));
     idBox.addEventListener('change',update);paperBox.addEventListener('change',update);guardianBox.addEventListener('change',update);update();
     if(!guardianScopeKnown)item.append(node('p','此人的年齡／家長同意核對範圍尚未確認，請重新讀取。'));
     if(!label)item.append(node('p','缺少可核實的姓名，請主辦確認後再操作。'));
     if(!r.checkedIn&&r.feeReady!==true)item.append(node('p','付款狀態尚未符合報到條件。'));
     item.append(mark);resultPane.append(item);
    }
   }catch(e){if(current===generation)resultPane.textContent=e.message||'未能取得本日名單';}
   finally{loadButton.disabled=false;}
  }
 }

 async function openPhoto(target,badgePhoto=false){
  if(!safe())throw Error('目前登入沒有這個場次的權限');
  const auth=session(),u=new URL(endpoint);u.searchParams.set('action','coserReviewPhoto');
  const res=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:COSER_WORKSPACE,email:auth.email,token:auth.token,...target}),cache:'no-store',redirect:'error'});
  if(!res.ok){const result=await res.json().catch(()=>null);throw Error(result?.error||'暫時無法讀取照片');}
  if(res.headers.get('content-type')?.startsWith('application/json')){
   if(badgePhoto)throw Error('攝影證照片必須由私密附件讀取');
   const data=await res.json(), url=data?.ok===true?httpsPhotoLink(data.externalPhotoUrl):'';
   if(!url)throw Error('照片連結格式不正確');
   if(!closed){revokePhotos();photoViews.set(target.kind+':'+target.receipt,{external:url});}
   return;
  }
  const img=await res.blob();
  if(!['image/jpeg','image/png'].includes(img.type)||!img.size||img.size>2097152)throw Error('照片格式不正確');
  if(!closed&&safe()&&session().token===auth.token&&session().email===auth.email&&session().authorization===auth.authorization){revokePhotos();photoViews.set(target.kind+':'+target.receipt,{blob:URL.createObjectURL(img),supplementalPhotoUrl:optionalStagePhotoLink(res,badgePhoto)});}
 }
 async function download(kind){await task(async()=>{
  await downloadCoserStaffWorkbook({mode,endpoint,session,kind});
  notice(kind==='all'?'已下載含總覽與各項分頁的 Excel。':'已產出此項目 Excel。');
 });}
 async function downloadFull(){await task(async()=>{
  const result=await downloadCoserFullStaffWorkbook({endpoint,session,kind:'all'});
  notice('完整可取得報名資料已下載（共 '+result.total+' 項'+(result.partialCount?'；'+result.partialCount+' 筆舊件缺漏已明確標示':'')+'）。');
 });}

 function attendanceContext(){
  const x=session();return {tenant:x.tenant,role:x.nativeRole,email:x.email,token:x.token,authorization:x.authorization};
 }
 function canPrintAttendanceHere(){
  const x=attendanceContext(),a=x.authorization;
  return !!x.email&&!!x.token&&a?.role===x.role&&['platform_super_admin','organizer_owner','organizer_admin','onsite_staff','session_coordinator'].includes(x.role)&&(a.capabilities?.canManageRegistrations===true||a.capabilities?.canManageOnsite===true)&&(a.allowedSessionIds===null||a.allowedSessionIds?.includes(COSER_WORKSPACE));
 }
 async function openCoserAttendancePicker(){
  if(!canPrintAttendanceHere())return;
  try{
   const m=await import('./attendance-roster.mjs');
   await m.chooseAttendanceDate({endpoint,getAuth:attendanceContext,sessionId:COSER_WORKSPACE,sessionName:'幻日祭',notify:(msg)=>notice(msg,true),onChoose:day=>{
    const win=window.open('','_blank');if(!win){notice('請允許此網站開啟列印視窗',true);return;}
    win.opener=null;win.document.write('<!doctype html><meta charset="utf-8"><title>準備簽到表</title><p>正核對日期及名單…</p>');
    m.printAttendanceSheet({win,endpoint,getAuth:attendanceContext,sessionId:COSER_WORKSPACE,sessionName:'幻日祭',activityDate:day}).catch(e=>{if(!win.closed)win.close();notice(e.message,true);});
   }});
  }catch(e){notice(e.message,true);}
 }

 header.append(refresh,datedButton,button(onsite?'下載錄取報到 Excel':'下載審核摘要 Excel',()=>download('all')));
 if(canPrintAttendanceHere())header.append(button('列印本場簽到表',openCoserAttendancePicker));
 if(mode==='admin'&&authForCoserFullExport(session()))header.append(button('下載完整報名 Excel（含舊件缺漏標示）',downloadFull));
 header.append(button('下載所選項目 Excel',()=>{
  if(kinds.value==='all'){notice('先選一個項目再下載。',true);return;}
  return download(kinds.value);
 }));
 bar.append(kinds,...(onsite?[]:[states,availabilityFilter]),assignmentFilter,search);
 pane.append(header,dateAttendancePanel,bar,total,...(onsite?[]:[photoStats,photoLegacyStats]),msg,list);
 root.replaceChildren(pane);
 for(const field of [kinds,states,availabilityFilter,assignmentFilter,search])field.addEventListener(field===search?'input':'change',render);
 function render(){
  if(closed)return;
  if(!onsite){const photoCounts=photographerAttendanceStats(rows);photoStats.textContent=photoStatsLabel(photoCounts);photoLegacyStats.textContent='攝影歷史紀錄 '+photoCounts.historical+' 筆（不列入預計到場人數）'+(photoCounts.unverified?'｜另有 '+photoCounts.unverified+' 筆日期或報名編號待核對，未列入統計':'');}
  total.textContent=onsite?'錄取 '+rows.length+' 項｜已報到 '+rows.filter(x=>x.checkedInAt).length+' 項':Object.entries(names).filter(([k])=>k!=='photographer').map(([k,v])=>v+' '+rows.filter(x=>x.kind===k).length+' 筆').join('｜');
  const q=search.value.trim().toLowerCase();
  const show=rows.filter(e=>(kinds.value==='all'||kinds.value===e.kind)&&(onsite||states.value==='all'||(states.value==='signaturePending'?submissionHeld(e):!submissionHeld(e)&&states.value===e.status))&&(onsite||availabilityFilter.value==='all'||(availabilityFilter.value==='missing'?!(coserAvailabilityDates(e.availability)||[]).length:(coserAvailabilityDates(e.availability)||[]).includes(availabilityFilter.value)))&&(assignmentFilter.value==='all'||(assignmentFilter.value==='not-applicable'?e.kind==='photographer':e.kind!=='photographer'&&(assignmentFilter.value==='unassigned'?!validCoserDate(e.assignedDate):e.assignedDate===assignmentFilter.value)))&&(!q||String(e.receipt+' '+e.summary).toLowerCase().includes(q)));
  if(onsite)show.sort((a,b)=>(a.stageOrder??Infinity)-(b.stageOrder??Infinity)||(a.sequence??Infinity)-(b.sequence??Infinity));
  list.replaceChildren();
  if(!show.length)list.append(node('p','沒有符合條件的名單。'));
  for(const row of show){
   const card=node('article');card.dataset.coserKind=row.kind;
   const meta=(row.kind==='photographer'?photoRecordName(row):names[row.kind])+'｜'+(submissionHeld(row)?submissionHoldText(row):photoStatus(row))+(onsite?(row.checkedInAt?'｜已報到':'｜未報到'):'');
   card.append(node('div',meta),node('h3',photoAttendance(row)?'攝影參加日期登記':row.summary||(row.kind==='photographer'?'攝影歷史紀錄':'未填演出摘要')),node('p','收件編號 '+row.receipt));
   if(!onsite&&['solo','duo'].includes(row.kind)&&Number.isSafeInteger(row.contestFeeTwd)&&row.contestFeeTwd>=0&&row.contestFeeTwd<=1000000)
    card.append(node('p',row.contestFeeTwd===0?'報名費：免費':'報名費：NT$ '+row.contestFeeTwd.toLocaleString('zh-TW')+'（收件金額，不代表已付款）'));
   if(row.kind==='photographer'){
    if(!photoAttendance(row)&&!onsite&&typeof row.experience==='string'&&row.experience)card.append(node('p','攝影經歷：'+row.experience));

   }else card.append(node('p',row.stageOrder?'上台順序 '+row.stageOrder:'上台順序尚未安排'));
   const preferences=coserAvailabilityDates(row.availability),assigned=row.kind!=='photographer'&&validCoserDate(row.assignedDate)?row.assignedDate:null;
   card.append(node('p','本人可參與日期：'+(preferences?.length?preferences.join('、'):'舊件未提供／待確認')),...(photoAttendance(row)?[node('p','此為免費參加日期登記，請核對製證用本人照片；投稿方式及時間另公告。')]:[node('p','主辦已安排日期：'+(row.kind==='photographer'?'攝影歷史安排':assigned||'尚未安排'))]));
   if(row.kind==='photographer')card.append(node('p',(photoAttendance(row)?'主辦確認到場日期：':'歷史攝影安排日期：')+(coserAvailabilityDates(row.workDates)?.join('、')||'尚未確認')));
   const target={receipt:row.receipt,kind:row.kind};
   if(!onsite&&duoRepresentativeConsentValid(row))card.append(node('p','代表人已勾選同意（非電子簽署）｜隊友基本資料由代表人填寫，活動現場由本人核對及親簽。不另寄簽署邀請。'));
   if(!onsite&&!duoRepresentativeConsentValid(row)&&row.submissionState==='finalized'&&Number.isSafeInteger(row.itemRequiredCount)&&row.itemRequiredCount>0&&Number.isSafeInteger(row.itemConfirmedCount)&&row.itemConfirmedCount>=0&&Number.isSafeInteger(row.itemRemainingCount)&&row.itemRemainingCount>=0&&row.itemRequiredCount===row.itemConfirmedCount+row.itemRemainingCount)card.append(node('p','本項已確認 '+row.itemConfirmedCount+'/'+row.itemRequiredCount+' 位'));
   const nativeLinked=typeof resolveNativeId!=='function'||(typeof row.registrationId==='string'&&!!row.registrationId&&resolveNativeId(target.receipt,target.kind)===row.registrationId);
   if(mode==='admin'&&safe()&&nativeLinked&&typeof onRegistrationMail==='function'&&receiptId.test(target.receipt)&&Object.hasOwn(names,target.kind)){
    const mail=button('寄信／補件',()=>{if(safe()&&mail.isConnected)onRegistrationMail(mail,target.receipt,target.kind,row.registrationId);});card.append(mail);
   }
   if(!duoRepresentativeConsentValid(row)&&(submissionHeld(row)||row.submissionState==='finalized')&&!onsite&&safe()&&nativeLinked&&typeof onSubmissionReview==='function'&&typeof canReviewSubmission==='function'&&canReviewSubmission()&&typeof row.registrationId==='string'&&row.registrationId){
      const review=button(submissionHeld(row)?'查看簽署進度／核對紙本':'查看簽署進度',()=>{if(!safe()||!review.isConnected||!canReviewSubmission())return;onSubmissionReview(review,target.receipt,target.kind,row.registrationId,async()=>{rows=[];await load();notice('簽署進度已重新讀取。');});});card.append(review);
   }
   if(submissionHeld(row)){
    card.append(node('p','簽署全部確認後才可審核、付款、排程或報到。'));list.append(card);continue;
   }
   if(onsite){
    if(datedReady){card.append(node('p','請由「實際活動日報到」辦理本日報到；舊整筆狀態不能當作本日報到。'));list.append(card);continue;}
    if(duoRepresentativeConsentValid(row)){card.append(node('p','這筆為代表人勾選同意、隊友現場親簽的新雙人組；請由實際活動日報到辦理，不使用舊兩位姓名資料核對流程。'));list.append(card);continue;}
    if(row.kind==='photographer'){card.append(node('p','攝影參加日期登記請使用實際活動日名單核對。'));list.append(card);continue;}
    if(row.kind==='duo'){
     card.append(node('p','請兩位選手各自出示本人證件，由工作人員核對，並由兩位本人各自親簽。勿輸入證件號碼、拍照或留存影本。未成年選手依主辦通知處理家長或法定代理人同意。'));
     const details=identityDetails.get(row.receipt);
     card.append(button(details?'隱藏現場核對資料':'查看現場核對資料',()=>task(async()=>{
      if(details){identityDetails.delete(row.receipt);notice('已隱藏核對資料。');return;}
      const x=await call('coserDuoDoorDetails',target);
      if(closed)return;
      identityDetails.clear();identityDetails.set(row.receipt,x.players);notice('');
     })));
     if(details)for(const [player,flag] of [[1,'player1Verified'],[2,'player2Verified']]){
      const done=row.door?.[flag]===true, detail=details['player'+player];
      const group=node('fieldset');group.append(node('legend','選手 '+player),node('p',detail.name+(detail.minor?'｜未成年，請核對家長或法定代理人同意文件':'｜成年')));
      const id=node('input'), sign=node('input');
      group.append(node('p',done?'證件核對及本人簽名已確認。':''));
      if(!done){
       for(const [box,label] of [[id,'已當面核對本人證件'],[sign,'已本人親簽紙本同意書']]){
        box.type='checkbox';const l=node('label','選手 '+player+'：'+label,'co-flow');l.prepend(box);group.append(l);
       }
      }
      const confirm=button(done?'撤銷選手 '+player+' 核對與簽名':'儲存選手 '+player+' 核對與簽名',()=>task(async()=>{
       if(!done&&!(id.checked&&sign.checked)){notice('請先完成該選手的兩項確認。',true);return;}
       await call('coserDuoDoorConfirm',{...target,player,verified:!done,idChecked:id.checked,paperSigned:sign.checked});rows=[];
       try{await load();notice(done?'已取消本位選手核對；整組報到也已撤銷。':'本位選手核對與簽名已確認。');}catch{throw Error('已收到更新確認，但讀回失敗；請先重新整理。')}
      }));
      if(!done){
       const allow=()=>confirm.disabled=!(id.checked&&sign.checked);
       id.addEventListener('change',allow);sign.addEventListener('change',allow);allow();
      }
      group.append(confirm);card.append(group);
     }
    }
    let soloId,soloSign;
    const soloDetails=row.kind==='solo'?identityDetails.get(row.receipt):null;
    if(row.kind==='solo'){
     card.append(button(soloDetails?'隱藏單人核對資料':'查看單人核對資料',()=>task(async()=>{
      if(soloDetails){identityDetails.delete(row.receipt);notice('已隱藏核對資料。');return;}
      const x=await call('coserSoloDoorDetails',target);
      if(closed)return;
      identityDetails.clear();identityDetails.set(row.receipt,x.player);notice('');
     })));
     if(soloDetails)card.append(node('p',soloDetails.name+(soloDetails.minor?'｜未成年，依主辦通知核對家長或法定代理人同意':'｜成年')));
    }
    if(row.kind==='solo'&&!row.checkedInAt){
     card.append(node('p','請核對選手本人證件並請本人親簽。不要輸入或留存證件號碼或影本。'));
     soloId=node('input');soloSign=node('input');
     for(const [field,label] of [[soloId,'已當面核對本人證件'],[soloSign,'已確認本人親簽']]){
      field.type='checkbox';const line=node('label',label,'co-flow');line.prepend(field);card.append(line);
     }
    }
    const checkin=button(row.checkedInAt?'撤銷報到':'確認報到',()=>task(async()=>{
     const soloConfirm=row.kind==='solo'?{idChecked:soloId?.checked===true,paperSigned:soloSign?.checked===true}:{};
     if(row.kind==='solo'&&!row.checkedInAt&&!(soloDetails&&soloConfirm.idChecked&&soloConfirm.paperSigned)){notice('請先確認證件及本人簽名。',true);return;}
     await call('coserCheckin',{...target,checked:!row.checkedInAt,...soloConfirm});rows=[];
     try{await load();notice(row.checkedInAt?'已撤銷報到。':'已報到。');}catch{throw Error('已收到更新確認，但讀回失敗；請先重新整理。')}
    }));
    checkin.disabled=row.kind==='duo'&&!row.checkedInAt&&!(row.door?.player1Verified&&row.door?.player2Verified);
    if(soloId&&soloSign){
     const update=()=>checkin.disabled=!(soloDetails&&soloId.checked&&soloSign.checked);
     soloId.addEventListener('change',update);soloSign.addEventListener('change',update);update();
    }
    if(row.kind==='duo'&&checkin.disabled) card.append(node('p','兩位選手都完成核對與親簽後，才能確認整組報到。'));
    card.append(checkin);
   }else{
    if(mode==='admin'&&['pending','supplement','accepted'].includes(row.status)&&typeof window.coserReviewThumb==='function')card.insertAdjacentHTML('beforeend',window.coserReviewThumb(row));
    const photo=photoViews.get(target.kind+':'+target.receipt);
    if(photoAttendance(row)&&row.badgePhotoProvided!==true)card.append(node('p','製證用本人照片狀態待核對。'));
    if((!photoAttendance(row)||row.badgePhotoProvided===true)&&['pending','supplement','accepted'].includes(row.status))card.append(button(photoAttendance(row)?(photo?'關閉攝影證照片':'查看製證用本人照片'):row.kind==='photographer'?(photo?'關閉歷史附件':'查看攝影歷史附件'):(photo?'關閉出角照':'查看出角照'),()=>task(async()=>{
     if(photo){revokePhotos();notice('');return;}
     await openPhoto(target,photoAttendance(row));notice('');
    })));
    if(photo?.external){const a=node('a',row.kind==='photographer'?'開啟攝影歷史附件':'開啟報名者提供的照片連結');a.href=photo.external;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';card.append(a);}
    if(photo?.supplementalPhotoUrl){const a=node('a','補充作品／相簿連結');a.href=photo.supplementalPhotoUrl;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';card.append(a);}
    if(photo?.blob){const img=node('img');img.src=photo.blob;img.alt=photoAttendance(row)?'攝影證製作用本人照片（限授權主辦查看）':'本項報名提供的出角照';img.style.cssText='max-width:100%;max-height:320px;object-fit:contain';card.append(img);}
    if(!nativeLinked){card.append(node('p','尚未連結原系統報名，僅供查看。'));list.append(card);continue;}
    const edit=select('更新此項審核狀態',Object.entries(photoAttendance(row)?{pending:'待確認',supplement:'待補件',accepted:'已確認',rejected:'未確認',cancelled:'已取消'}:statuses)),note=node('textarea','','co-notes'),controls=node('div','','co-flow');
    edit.value=row.status;note.maxLength=300;note.placeholder='審核備註（勿填個資）';note.setAttribute('aria-label','審核備註');
    controls.append(edit,button('儲存此項審核',()=>task(async()=>{
      const review=await call('coserReview',{...target,expectedStatus:row.status,status:edit.value,note:note.value.trim()});revokePhotos();rows=[];
      const delivery=review?.notification?.status;
      const msg=delivery==='accepted'?'通知已交由寄送服務。':delivery==='pending'?'通知待寄送。':delivery==='rejected'?'通知寄送未成功，請查看通知紀錄。':delivery==='not-applicable'?'':'通知狀態尚未確認。';
      try{await load();notice('此項審核已更新。'+msg);}catch{throw Error('已收到更新確認，但讀回失敗；請先重新整理。')}
    })));
    card.append(controls,note);
    if(row.kind==='photographer'&&row.status==='accepted'&&preferences?.length&&Object.hasOwn(row,'workDates')&&Object.hasOwn(row,'workRevision')){
     const dates=coserAvailabilityDates(row.workDates),rev=row.workRevision;
     if(Array.isArray(dates)&&(rev===null||typeof rev==='string'&&receiptId.test(rev))){
      const group=node('fieldset');group.append(node('legend',photoAttendance(row)?'確認到場日期（可複選）':'歷史攝影安排日期（可複選）'),node('p',photoAttendance(row)?'在登記人勾選的日期中確認預計到場日。':'保留此筆歷史安排，不影響報名費。'));
      const choices=preferences.map(day=>{const box=node('input');box.type='checkbox';box.checked=dates.includes(day);const l=node('label',day,'co-flow');l.prepend(box);group.append(l);return {day,box};});
      group.append(button(photoAttendance(row)?'儲存確認到場日期':'儲存歷史安排日期',()=>task(async()=>{
       const workDates=choices.filter(x=>x.box.checked).map(x=>x.day);
       if(JSON.stringify(workDates)===JSON.stringify(dates)){notice('確認日期沒有變更。');return;}
       const result=await call('coserNativePhotoWorkdays',{registrationId:row.registrationId,workDates,expectedRevision:rev});
       if(!Array.isArray(result?.workDates)||JSON.stringify(result.workDates)!==JSON.stringify(workDates))throw Error('未取得安排日期的明確確認，請重新整理。');
       rows=[];try{await load();notice('已儲存確認日期：'+(workDates.join('、')||'尚未安排'));}catch{throw Error('已收到更新確認，但讀回失敗；請重新整理。')}
      })));
      card.append(group);
     }
    }
    if(row.kind!=='photographer'&&row.status==='accepted'&&preferences?.length&&Object.hasOwn(row,'assignedDate')&&(row.assignedDate===null||validCoserDate(row.assignedDate))){
     const dateOptions=[['','尚未安排'],...preferences.map(d=>[d,d])];
     if(assigned&&!preferences.includes(assigned))dateOptions.push([assigned,assigned+'（原安排，待確認）']);
     const dateSelect=select('主辦安排日期',dateOptions);dateSelect.value=assigned||'';
     const assignment=node('div','','co-flow');assignment.append(node('p','實際日期由主辦安排，不影響報名費。'));
     const dateSave=button('儲存安排日期',()=>task(async()=>{
      const chosen=dateSelect.value||null;
      if(chosen===assigned){notice('安排日期沒有變更。');return;}
      if(chosen!==null&&!preferences.includes(chosen))throw Error('請選擇報名者可參與的日期。');
      const result=await call('coserAssignDate',{...target,assignedDate:chosen,expectedAssignedDate:assigned});
      if(result?.assignedDate!==chosen)throw Error('尚未取得明確的安排確認，請重新整理。');
      rows=[];try{await load();notice(chosen?'已儲存主辦安排日期：'+chosen:'已取消日期安排。');}catch{throw Error('已收到儲存確認，但讀回失敗；請重新整理。')}
     }));
     if(row.checkedInAt){dateSelect.disabled=true;dateSave.disabled=true;assignment.append(node('p','已報到，不可更改日期。'));}
     assignment.append(dateSelect,dateSave);card.append(assignment);
    }
    if(row.kind!=='photographer'&&row.status==='accepted'){
     const order=node('input');order.type='number';order.min='1';order.max='10000';order.step='1';order.placeholder='未分配';order.value=row.stageOrder??'';order.setAttribute('aria-label','上台順序');
     const stages=node('div','','co-flow');stages.append(order,button('儲存上台順序',()=>task(async()=>{
       const x=order.value===''?null:Number(order.value);
       if(x!==null&&(!Number.isSafeInteger(x)||x<1||x>10000))throw Error('請填 1 至 10000 的整數或留空。');
       await call('coserStage',{...target,stageOrder:x});rows=[];
       try{await load();notice('上台順序已更新。');}catch{throw Error('已收到更新確認，但讀回失敗；請先重新整理。')}
     })));
     card.append(stages);
    }
   }
   list.append(card);
  }
 }
 await task(async()=>{await load();notice('');});
 return {close(){closed=true;rows=[];identityDetails.clear();revokePhotos();root.replaceChildren();}};
}
