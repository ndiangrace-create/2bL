const applyOrigin='https://2b-love.com';
const applyTenant='tuibile';
const applyAction='friendly_store_application';
const applyConfigPath='/friendly-shops/apply-config';
const applySubmitPath='/friendly-shops/apply';
const maxApplyBytes=16000;
const maxPhotoApplyBytes=285000;
// Browser canvas emits a static WebP. Check container boundaries and the
// coded dimensions, not just RIFF magic. Not a full codec/entropy decoder.
function validApplicationPhoto(value){
 if(typeof value!=='string'||value.length>266668||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
 try{
  const raw=atob(value);
  if(btoa(raw)!==value||raw.length<20||raw.length>200000||raw.slice(0,4)!=='RIFF'||raw.slice(8,12)!=='WEBP')return false;
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0)),d=new DataView(bytes.buffer);
  if(d.getUint32(4,true)!==bytes.length-8)return false;
  const u24=p=>bytes[p]+256*bytes[p+1]+65536*bytes[p+2];
  const bounded=(w,h)=>w>=1&&h>=1&&w<=1280&&h<=1280;
  let canvas=null,alpha=false,icc=false,image=null;
  for(let p=12;p<bytes.length;){
   if(p+8>bytes.length||image)return false;
   const type=raw.slice(p,p+4),n=d.getUint32(p+4,true),s=p+8,end=s+n,next=end+(n&1);
   if(next>bytes.length||(n&1&&bytes[end]!==0))return false;
   if(type==='VP8X'){
    if(p!==12||n!==10||(bytes[s]&~0x30)!==0||bytes[s+1]||bytes[s+2]||bytes[s+3])return false;
    canvas={w:1+u24(s+4),h:1+u24(s+7),alpha:!!(bytes[s]&0x10),icc:!!(bytes[s]&0x20)};
    if(!bounded(canvas.w,canvas.h))return false;
   }else if(type==='ICCP'){
    // Chromium canvas exports a bounded RGB ICC color profile, even for sRGB.
    // Accept it only once, before alpha/image, with a consistent ICC header.
    if(!canvas?.icc||icc||alpha||n<132||n>16384||d.getUint32(s,false)!==n||raw.slice(s+16,s+20)!=='RGB '||raw.slice(s+36,s+40)!=='acsp')return false;
    icc=true;
   }else if(type==='ALPH'){
    if(!canvas?.alpha||alpha||n<2)return false;
    alpha=true;
   }else if(type==='VP8 '){
    if(n<10||(bytes[s]&1)||bytes[s+3]!==0x9d||bytes[s+4]!==0x01||bytes[s+5]!==0x2a)return false;
    image={w:d.getUint16(s+6,true)&0x3fff,h:d.getUint16(s+8,true)&0x3fff};
    if(canvas&&canvas.alpha!==alpha)return false;
   }else if(type==='VP8L'){
    if(alpha||n<5||bytes[s]!==0x2f)return false;
    const bits=d.getUint32(s+1,true);
    if(bits>>>29)return false;
    image={w:1+(bits&0x3fff),h:1+((bits>>>14)&0x3fff)};
    if(canvas&&canvas.alpha!==!!(bits&0x10000000))return false;
   }else return false;
   p=next;
  }
  return !!image&&bounded(image.w,image.h)&&(!canvas||(canvas.w===image.w&&canvas.h===image.h&&canvas.icc===icc));
 }catch{return false;}
}
const uuidV4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scalarFields=new Set('name city address hours store_type description website owner_name phone email line_id consignment_url private_terms venue_photo_url'.split(' '));
const knownKinds=new Set(['consignment','rental','residency','popup','workshop','cross_promotion']);
const cityNames=new Set('臺北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 臺中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣 臺南市 高雄市 屏東縣 宜蘭縣 花蓮縣 臺東縣 澎湖縣 金門縣 連江縣'.split(' '));

function applySettings(env){
  return env.FRIENDLY_APPLICATION_ENABLED==='true' &&
    typeof env.FRIENDLY_TURNSTILE_SITE_KEY==='string' &&
    /^[a-z0-9_-]{8,150}$/i.test(env.FRIENDLY_TURNSTILE_SITE_KEY) &&
    typeof env.FRIENDLY_TURNSTILE_SECRET==='string' && !!env.FRIENDLY_TURNSTILE_SECRET.trim() &&
    typeof env.FRIENDLY_APPLICATION_LIMITER?.limit==='function';
}

async function readApplicationJson(request,maxBytes=maxApplyBytes){
  const reader=request.body?.getReader();
  if(!reader)throw new TypeError('missing body');
  const buf=new Uint8Array(maxBytes);
  let size=0;
  try {
    if(Number(request.headers.get('Content-Length'))>maxBytes){await reader.cancel();throw new RangeError();}
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(size+value.byteLength>maxBytes){await reader.cancel();throw new RangeError();}
      buf.set(value,size);size+=value.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,size)));
  } finally {reader.releaseLock();}
}
// PostgreSQL jsonb::text adds one space after each colon and comma.
// All application values here are validated scalars or arrays of strings.
function applicationJsonbBytes(a){
  const text='{'+Object.entries(a).map(([k,v])=>JSON.stringify(k)+': '+(Array.isArray(v)?'['+v.map(x=>JSON.stringify(x)).join(', ')+']':JSON.stringify(v))).join(', ')+'}';
  return new TextEncoder().encode(text).byteLength;
}
function object(x){return !!x&&typeof x==='object'&&!Array.isArray(x);}
function validApplication(body){
  if(!object(body)||Object.keys(body).some(k=>!['request_id','turnstile_token','application','photo_base64'].includes(k))||typeof body.request_id!=='string'||!uuidV4.test(body.request_id)||
    typeof body.turnstile_token!=='string'||!body.turnstile_token.trim()||body.turnstile_token.length>2048||!object(body.application))return false;
  const a=body.application;
  for(const [key,value] of Object.entries(a)){
    if(['public_consent','kinds','categories'].includes(key))continue;
    const limit=['description','private_terms'].includes(key)?1800:['website','consignment_url','venue_photo_url'].includes(key)?1500:240;
    if(!scalarFields.has(key)||typeof value!=='string'||Array.from(value.trim()).length>limit||value.includes('\0'))return false;
  }
  if(!a.name?.trim()||!a.address?.trim()||!a.owner_name?.trim()||
     !cityNames.has(a.city?.trim().replaceAll('台','臺'))||!(a.phone?.trim()||a.email?.trim()||a.line_id?.trim())||
     typeof a.public_consent!=='boolean'||!Array.isArray(a.kinds)||!a.kinds.length||a.kinds.length>6||
     a.kinds.some(x=>!knownKinds.has(x))|| (a.categories!==undefined&&(!Array.isArray(a.categories)||a.categories.length>12||
       a.categories.some(x=>typeof x!=='string'||!x.trim()||Array.from(x.trim()).length>40||x.includes('\0')))))return false;
  if(a.consignment_url?.trim()&&!a.kinds.includes('consignment'))return false;
  return [a.website,a.consignment_url,a.venue_photo_url].every(x=>!x?.trim()|| /^https:\/\/[a-z\d-]+(?:\.[a-z\d-]+)+(?:[/?#][^\s\x00-\x1F\x7F\\]*)?$/i.test(x.trim()));
}

// The service remains closed until a real verification secret and Cloudflare limiter
// are both configured. Unverified applications never reach the shared database.
export async function handleFriendlyApplication({env,request,dbRpc,verifyFetch=globalThis.fetch}){
  const url=new URL(request.url);
  const headers={'Cache-Control':'no-store, max-age=0','Content-Type':'application/json;charset=utf-8',
    'Vary':'Origin','X-Content-Type-Options':'nosniff'};
  const reply=(body,status)=>Response.json(body,{status,headers});
  if(request.headers.get('Origin')!==applyOrigin)return reply({ok:false,error:'請從兔彼樂官網申請'},403);
  headers['Access-Control-Allow-Origin']=applyOrigin;
  if([...url.searchParams.keys()].length!==1||url.searchParams.get('tenant')!==applyTenant)
    return reply({ok:false,error:'找不到申請入口'},404);
  const ready=applySettings(env),photoReady=env.FRIENDLY_APPLICATION_PHOTO_ENABLED==='true';
  if(url.pathname===applyConfigPath&&request.method==='GET')
    return reply(ready?{ready:true,site_key:env.FRIENDLY_TURNSTILE_SITE_KEY,action:applyAction,...(photoReady?{photo_enabled:true}:{})}:{ready:false},200);
  if(url.pathname===applySubmitPath&&request.method==='OPTIONS'&&request.headers.get('Access-Control-Request-Method')==='POST'&&
     (request.headers.get('Access-Control-Request-Headers')??'').split(',').every(h=>!h.trim()||h.trim().toLowerCase()==='content-type')){
    headers['Access-Control-Allow-Methods']='POST, OPTIONS';
    headers['Access-Control-Allow-Headers']='Content-Type';
    return new Response(null,{status:204,headers});
  }
  if(url.pathname!==applySubmitPath||request.method!=='POST')return reply({ok:false,error:'不支援此操作'},405);
  const unavailable=()=>reply({ok:false,error:'店家申請暫時無法送出，請稍後再試'},503);
  if(!ready)return unavailable();
  if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return reply({ok:false,error:'請使用正確的資料格式'},415);
  const ip=request.headers.get('CF-Connecting-IP');
  if(!ip||!/^[a-f0-9:.]{3,45}$/i.test(ip))return unavailable();
  try{
    const result=await env.FRIENDLY_APPLICATION_LIMITER.limit({key:'friendly-store-application:'+ip});
    if(result?.success===false){headers['Retry-After']='60';return reply({ok:false,error:'送出次數較多，請稍後再試'},429);}
    if(result?.success!==true)return unavailable();
  }catch{return unavailable();}
  let data;
  try{data=await readApplicationJson(request,photoReady?maxPhotoApplyBytes:maxApplyBytes);}
  catch(e){return e instanceof RangeError?reply({ok:false,error:'資料超過大小限制'},413):reply({ok:false,error:'無法讀取資料'},400);}
  if(!validApplication(data))return reply({ok:false,error:'請檢查申請資料欄位'},400);
  const withPhoto=Object.hasOwn(data,'photo_base64');
  if(withPhoto&&(!photoReady||!validApplicationPhoto(data.photo_base64)))return reply({ok:false,error:'照片未開放或格式不符，請重新選擇照片'},400);
  const {photo_base64,...plain}=data;
  if(new TextEncoder().encode(JSON.stringify(plain)).length>maxApplyBytes)return reply({ok:false,error:'資料超過大小限制'},413);
  // The existing intake RPC limits jsonb::text to 14000 bytes. Reject here
  // before verification or intake so the client may safely edit and retry.
  if(applicationJsonbBytes(data.application)>14000)return reply({ok:false,error:'申請資料總量過大，請縮短簡介、合作條件或照片連結後再送出'},413);
  let verdict;
  try{
    const response=await verifyFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
      body:JSON.stringify({secret:env.FRIENDLY_TURNSTILE_SECRET,response:data.turnstile_token,remoteip:ip}),
      signal:AbortSignal.timeout(6000)});
    if(!response.ok)return unavailable();
    verdict=await response.json();
  }catch{return unavailable();}
  if(verdict?.success!==true||verdict.hostname!==new URL(applyOrigin).hostname||verdict.action!==applyAction)
    return reply({ok:false,error:'驗證未通過或已過期，請重新驗證'},422);
  try{
    const result=await dbRpc(env,withPhoto?'friendly_submit_store_application_photo':'friendly_submit_store_application',{
      p_tenant:applyTenant,p_request_id:data.request_id,p_application:data.application,...(withPhoto?{p_photo_base64:photo_base64}:{})});
    if(result?.accepted!==true)return unavailable();
    return reply({accepted:true},202);
  }catch{return unavailable();}
}
