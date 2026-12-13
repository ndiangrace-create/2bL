import {API,CITIES,TENANT,readData,split} from './core.js';
const id=x=>document.getElementById(x);
const form=id('applyForm'), fields=id('fields'), submit=id('send'), status=id('formStatus');
const verification=id('challenge'), notice=id('readyNotice'), retry=id('reload'),resetProof=id('resetProof');
const element=n=>form.elements.namedItem(n);
const key=()=>new URLSearchParams({tenant:TENANT});
const contact=['phone','email','line_id'];
const texts=['name','city','address','store_type','hours','description','website','owner_name','phone','email','line_id','private_terms'];
const tsScript='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let widget, proof='', busy=false, delivered=false, attempt, starting=false;
for(const city of CITIES)element('city').add(new Option(city,city));
function message(text,error=false,focus=false){
  status.textContent=text;status.classList.toggle('error',error);
  if(focus)status.focus({preventScroll:true});
}
function sync(){submit.disabled=busy||delivered||!proof;}
function consignment(){
  const selected=form.querySelector('[name=kinds][value=consignment]').checked;
  element('consignment_url').disabled=!selected;
  id('consignmentField').hidden=!selected;
}
id('kinds').addEventListener('change',consignment);
function loadWidget(){
  if(window.turnstile?.ready)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const timer=setTimeout(()=>{script.remove();reject(new Error('timeout'));},12000);
    script.src=tsScript;script.async=true;
    script.addEventListener('load',()=>{clearTimeout(timer);resolve();},{once:true});
    script.addEventListener('error',()=>{clearTimeout(timer);script.remove();reject(new Error('unavailable'));},{once:true});
    document.head.append(script);
  });
}
function onProofError(text){
  proof='';resetProof.hidden=false;sync();
  // An in-flight request already holds its proof. Keep its visible result intact.
  if(!busy&&!delivered)message(text,true);
}
async function start(){
  if(starting)return;
  starting=true;retry.hidden=true;form.hidden=true;
  notice.hidden=false;notice.textContent='正在確認是否開放申請…';
  try{
    const cfg=await readData(API+'/apply-config?'+key(),{signal:AbortSignal.timeout(12000)});
    if(cfg.ready!==true){notice.textContent='店家申請暫未開放。';return;}
    if(!cfg.site_key||cfg.action!=='friendly_store_application')throw new Error('invalid config');
    await loadWidget();
    if(!window.turnstile?.ready||!window.turnstile?.render)throw new Error('unavailable');
    form.hidden=false;
    widget=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('verification timeout')),10000);
      window.turnstile.ready(()=>{
        clearTimeout(timer);
        try{
          resolve(window.turnstile.render(verification,{
            sitekey:cfg.site_key,action:cfg.action,size:'compact','response-field':false,
            callback:token=>{proof=token;resetProof.hidden=true;sync();if(!busy&&!delivered)message('驗證完成，可以送出。');},
            'expired-callback':()=>onProofError('驗證逾時，請重新驗證。'),
            'error-callback':()=>{onProofError('暫時無法驗證，請稍後再試。');return true;},
            'timeout-callback':()=>onProofError('驗證逾時，請重新驗證。'),
            'unsupported-callback':()=>{onProofError('此瀏覽器無法驗證，請換瀏覽器再試。');retry.hidden=false;}
          }));
        }catch(e){reject(e);}
      });
    });
    notice.hidden=true;
  }catch{
    form.hidden=true;notice.textContent='暫時無法載入申請表。請稍後再試。';retry.hidden=false;
  }finally{starting=false;}
}
retry.addEventListener('click',()=>{window.location.reload();});
resetProof.addEventListener('click',()=>{
  if(busy||delivered)return;
  proof='';sync();message('正在重新驗證…');
  try{window.turnstile.reset(widget);}catch{message('暫時無法重新驗證，請稍後再試。',true,true);}
});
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
  const consent=fd.get('public_consent');
  if(!['yes','no'].includes(consent)){message('請選擇是否同意刊登。',true,true);return null;}
  a.public_consent=consent==='yes';
  return a;
}
form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy||delivered||!proof)return;
  const application=validate();
  if(!application)return;
  const identity=JSON.stringify(application);
  if(!attempt||attempt.identity!==identity)attempt={identity,id:crypto.randomUUID()};
  const turnstile_token=proof;
  busy=true;fields.disabled=true;sync();message('送出中…');
  try{
    const data=await readData(API+'/apply?'+key(),{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({request_id:attempt.id,turnstile_token,application}),signal:AbortSignal.timeout(18000)});
    if(data.accepted!==true)throw new Error('沒有收到送出確認，請稍後再試。');
    delivered=true;attempt=null;form.reset();form.hidden=true;
    id('received').hidden=false;id('received').focus();
  }catch(error){
    proof='';
    const fallback='尚未收到送出確認，資料仍保留在這頁。請驗證後再試。';
    resetProof.hidden=false;
    try{window.turnstile.reset(widget);}catch{}
    message(error.name==='AbortError'||error.name==='TimeoutError'||error instanceof TypeError?fallback:error.message,true,true);
  }finally{busy=false;fields.disabled=false;sync();}
});
start();
