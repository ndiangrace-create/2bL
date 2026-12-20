import {API,CITIES,TENANT,readData,split} from './core.js';
const id=x=>document.getElementById(x);
const form=id('applyForm'), fields=id('fields'), submit=id('send'), status=id('formStatus');
const verification=id('challenge'), notice=id('readyNotice'), retry=id('reload'),resetProof=id('resetProof');
const element=n=>form.elements.namedItem(n);
const key=()=>new URLSearchParams({tenant:TENANT});
const contact=['phone','email','line_id'];
const texts=['name','city','address','store_type','hours','description','website','owner_name','phone','email','line_id','private_terms'];
const tsScript='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=twoBlFriendlyProofReady';
let widget, proof='', busy=false, delivered=false, attempt, starting=false, submitError=false, uncertain=false,photoEnabled=false;
for(const city of CITIES)element('city').add(new Option(city,city));
function message(text,error=false,focus=false){
  status.textContent=text;status.classList.toggle('error',error);
  if(focus)status.focus({preventScroll:true});
}
function sync(){
  fields.disabled=busy||uncertain;
  id('uncertainNotice').hidden=!uncertain||delivered;
  submit.disabled=busy||delivered||!proof;
}
function consignment(){
  const selected=form.querySelector('[name=kinds][value=consignment]').checked;
  element('consignment_url').disabled=!selected;
  id('consignmentField').hidden=!selected;
}
id('kinds').addEventListener('change',consignment);
function loadWidget(){
  if(typeof window.turnstile?.render==='function')return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const finish=(error)=>{
      clearTimeout(timer);
      delete window.twoBlFriendlyProofReady;
      if(error){script.remove();reject(error);}else resolve();
    };
    const timer=setTimeout(()=>finish(new Error('timeout')),14000);
    window.twoBlFriendlyProofReady=()=>{
      finish(typeof window.turnstile?.render==='function'?null:new Error('unavailable'));
    };
    script.src=tsScript;script.async=true;
    script.addEventListener('error',()=>finish(new Error('unavailable')),{once:true});
    document.head.append(script);
  });
}
function onProofError(text){
  proof='';resetProof.hidden=false;sync();
  // An in-flight request already holds its proof. Keep its visible result intact.
  if(!busy&&!delivered)message(text,true);
}
function validConfig(cfg){
  return cfg?.ready===true&&cfg.action==='friendly_store_application'&&typeof cfg.site_key==='string'&&/^[a-z0-9_-]{8,150}$/i.test(cfg.site_key);
}
let widgetSiteKey,widgetGeneration=0;
async function start(){
  if(starting||busy||delivered)return;
  const generation=++widgetGeneration;
  starting=true;retry.hidden=true;resetProof.hidden=true;form.hidden=true;proof='';sync();
  notice.hidden=false;notice.textContent='正在確認是否開放申請…';
  try{
    const cfg=await readData(API+'/apply-config?'+key(),{signal:AbortSignal.timeout(12000)});
    if(cfg.ready!==true){notice.textContent='店家申請暫未開放。';retry.hidden=false;return;}
    if(!validConfig(cfg))throw new Error('invalid config');
    form.hidden=false;
    photoEnabled=cfg.photo_enabled===true;id('applicationPhotoField').hidden=!photoEnabled;element('application_photo').disabled=!photoEnabled;
    notice.textContent='正在載入送出驗證…';
    await loadWidget();
    if(widget!==undefined){window.turnstile.remove(widget);widget=undefined;}
    widgetSiteKey=cfg.site_key;
    // A removed widget can still deliver a queued callback. Never let it
    // restore a proof or overwrite the current widget's state after rotation.
    const current=()=>generation===widgetGeneration&&!delivered;
    widget=window.turnstile.render(verification,{
            sitekey:cfg.site_key,action:cfg.action,size:'compact','response-field':false,
            callback:token=>{if(!current())return;proof=token;resetProof.hidden=true;sync();if(!busy&&!delivered&&!submitError)message('驗證完成，可以送出。');},
            'expired-callback':()=>{if(current())onProofError('驗證逾時，請重新驗證。');},
            'error-callback':()=>{if(current())onProofError('暫時無法驗證，請稍後再試。');return true;},
            'timeout-callback':()=>{if(current())onProofError('驗證逾時，請重新驗證。');},
            'unsupported-callback':()=>{if(!current())return;onProofError('此瀏覽器無法驗證，請換瀏覽器再試。');retry.hidden=false;}
    });
    notice.hidden=true;
  }catch{
    widgetGeneration++;proof='';sync();
    notice.textContent=form.hidden?'暫時無法載入申請表。請稍後再試。':'暫時無法載入送出驗證。你可以先填資料，再重試驗證。';retry.hidden=false;
  }finally{starting=false;}
}
retry.addEventListener('click',start);
// A failed reset leaves the widget's state unknown. Revoke its callbacks
// and offer a full reconnect instead of trapping applicants on this form.
function resetVerification(){
  try{window.turnstile.reset(widget);return true;}
  catch{
    widgetGeneration++;proof='';resetProof.hidden=true;retry.hidden=false;sync();
    return false;
  }
}
resetProof.addEventListener('click',()=>{
  if(busy||delivered)return;
  proof='';sync();message('正在重新驗證…');
  if(!resetVerification())message('暫時無法重新驗證，資料仍保留。請重試連線。',true,true);
});
// PostgreSQL jsonb::text adds one space after each colon and comma.
// All application values here are validated scalars or arrays of strings.
function applicationJsonbBytes(a){
  const text='{'+Object.entries(a).map(([k,v])=>JSON.stringify(k)+': '+(Array.isArray(v)?'['+v.map(x=>JSON.stringify(x)).join(', ')+']':JSON.stringify(v))).join(', ')+'}';
  return new TextEncoder().encode(text).byteLength;
}
function validate(){
  const fd=new FormData(form);
  const a=Object.fromEntries(texts.map(key=>[key,String(fd.get(key)??'').trim()]));
  if(!a.name||!a.address||!a.owner_name){
    message('店名、地址與聯絡人不可只填空白。',true,true);return null;
  }
  if(!contact.some(k=>a[k])){
    message('電話、電子郵件或 LINE，請至少留一種聯絡方式。',true,true);return null;
  }
  a.kinds=fd.getAll('kinds');
  if(!a.kinds.length){message('請至少勾選一種合作方式。',true,true);return null;}
  a.categories=split(fd.get('categories'));
  if(a.categories.length>12||a.categories.some(c=>Array.from(c).length>40)){
    message('商品類別最多填 12 項，每項最多 40 字。',true,true);return null;
  }
  const link=String(fd.get('consignment_url')??'').trim();
  if(a.kinds.includes('consignment')&&link)a.consignment_url=link;
  if([a.website,a.consignment_url].some(x=>x&&!x.startsWith('https://'))){
    message('請填寫以 https:// 開頭的連結。',true,true);return null;
  }
  const photo=String(fd.get('venue_photo_url')??'').trim();
  if(photo){
    const x=photo;
    if(!/^https:\/\/[a-z\d-]+(?:\.[a-z\d-]+)+(?:[/?#][^\s\x00-\x1F\x7F\\]*)?$/i.test(x)||Array.from(x).length>1500){message('場地照片連結請填寫有效 HTTPS 網址，不可含登入資訊。',true,true);return null;}
    a.venue_photo_url=photo;
  }
  const consent=fd.get('public_consent');
  if(!['yes','no'].includes(consent)){message('請選擇是否同意刊登。',true,true);return null;}
  a.public_consent=consent==='yes';
  if(applicationJsonbBytes(a)>14000){message('申請資料總量過大，請縮短簡介、合作條件或照片連結後再送出。',true,true);return null;}
  return a;
}
async function prepareApplicationPhoto(){
 const chosen=element('application_photo').files?.[0];if(!chosen)return null;
 if(!photoEnabled||!['image/jpeg','image/png','image/webp'].includes(chosen.type)||chosen.size>10000000)throw Error('photo');
 let image;try{
  image=await createImageBitmap(chosen);if(!image.width||!image.height||image.width*image.height>25000000)throw Error('dimensions');
  const ratio=Math.min(1,1280/Math.max(image.width,image.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  let blob;for(const quality of [0.82,0.65,0.48,0.32]){blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));if(blob?.type==='image/webp'&&blob.size<=200000)break;}
  if(!blob||blob.type!=='image/webp'||blob.size>200000)throw Error('compression');
  const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);
 }finally{image?.close();}
}
// Only structured rejections known to happen before the intake RPC can
// release an initial attempt. A prior ambiguous attempt remains locked even
// when a later retry is rejected by validation, verification or rate limits.
async function postApplication(payload){
  const res=await fetch(API+'/apply?'+key(),{method:'POST',cache:'no-store',credentials:'omit',
    referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(18000)});
  const data=await res.json().catch(()=>null);
  if(res.status===202&&data?.accepted===true)return;
  const error=new Error(typeof data?.error==='string'?data.error:'尚未收到送出確認，資料仍保留在這頁。請驗證後再試。');
  error.definiteRejection=[400,403,404,405,413,415,422,429].includes(res.status)&&data?.ok===false&&typeof data.error==='string';
  throw error;
}
form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy||delivered||!proof)return;
  // Disabled fieldsets are excluded from FormData. Retry an uncertain
  // submission from its exact in-memory snapshot, not a new form read.
  const application=uncertain?attempt.application:validate();
  if(!application)return;
  const turnstile_token=proof;
  let postStarted=false;
  submitError=false;busy=true;sync();message('送出中…');
  try{
    let photo;
    try{photo=uncertain?attempt.photo:await prepareApplicationPhoto();}catch{message('照片無法轉檔，請改用較小的 JPG、PNG 或 WebP。',true,true);return;}
    const identity=JSON.stringify([application,photo]);
    if(!attempt||attempt.identity!==identity)attempt={identity,id:crypto.randomUUID(),application,photo};
    // Recheck readiness for long-lived direct form visits before sending any
    // personal fields. The Worker still enforces readiness at POST time.
    let cfg;
    try{cfg=await readData(API+'/apply-config?'+key(),{signal:AbortSignal.timeout(12000)});}
    catch{message('暫時無法確認申請是否開放，資料仍保留。請稍後再試。',true,true);return;}
    if(cfg.ready!==true){message('店家申請暫未開放，資料仍保留。開放後可再試。',true,true);return;}
    if(!validConfig(cfg)||cfg.site_key!==widgetSiteKey){
      widgetGeneration++;proof='';resetProof.hidden=true;retry.hidden=false;message('申請驗證設定已變更，資料仍保留。請重試連線。',true,true);return;
    }
    if(attempt.photo&&cfg.photo_enabled!==true){message('照片送件暫未開放，請保留本頁並重試。',true,true);return;}
    if(proof!==turnstile_token){message('驗證已變更，請重新確認後送出。',true,true);return;}
    postStarted=true;
    await postApplication({request_id:attempt.id,turnstile_token,application:attempt.application,...(attempt.photo?{photo_base64:attempt.photo}:{})});
    delivered=true;uncertain=false;attempt=null;form.reset();form.hidden=true;
    id('received').hidden=false;id('received').focus();
  }catch(error){
    submitError=true;proof='';
    if(postStarted&&!error.definiteRejection)uncertain=true;
    const fallback='尚未收到送出確認，資料仍保留在這頁。請驗證後再試。';
    resetProof.hidden=false;
    resetVerification();
    message(error.definiteRejection?error.message:fallback,true,true);
  }finally{busy=false;sync();}
});
start();
