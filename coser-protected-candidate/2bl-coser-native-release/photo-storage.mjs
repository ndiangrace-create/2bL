// Server-only private upload for native 2BL Coser photos; never returns a bucket link to the browser.
const liveProject='douhmxipedgpfbvfynbq';
const bucket='coser-application-photos';
const tenant='tuibile';
const kinds=new Set(['duo','debut','talent']);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const exact=x=>typeof x==='string'&&/^SES_[0-9A-Za-z_-]{1,56}$/.test(x);
const secured=(s,session)=>s?.tenant===tenant&&s.sessionId===session&&uuid(s.requestId)&&kinds.has(s.kind)&&typeof s.memberId==='string'&&s.memberId.length>0&&s.memberId.length<=160;
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),i=>i.toString(16).padStart(2,'0')).join('');
const size=2097152;
export async function makeNativePhotoStorage(env,{dbRpc,sessionId,validateImage,fetcher=fetch,evaluateExpiry,testProject}){
 const test=env.COSER_NATIVE_MODE==='test';
 const ref=test?testProject:liveProject;
 if(!exact(sessionId)||!ref||!test&&env.COSER_NATIVE_MODE!=='configured'||typeof validateImage!=='function'||typeof dbRpc!=='function'||typeof evaluateExpiry!=='function')throw Error('Coser Storage is not configured');
 const given=new URL(env.SUPABASE_URL);
 if(given.origin!=='https://'+ref+'.supabase.co'||given.pathname!=='/'||given.search||given.hash||given.username||given.password)throw Error('Wrong 2BL database');
 const service=env.SUPABASE_SERVICE_ROLE_KEY;
 if(typeof service!=='string'||!service.trim())throw Error('Coser Storage credential missing');
 const root=given.origin+'/storage/v1';
 const auth={Authorization:'Bearer '+service,apikey:service};
 const requests=(path,init={})=>fetcher(root+path,{...init,redirect:'error',headers:{...auth,...init.headers}});
 const p=s=>({p_t:s.tenant,p_s:s.sessionId,p_m:s.memberId,p_req:s.requestId,p_kind:s.kind});
 const verifyRef=async(s,photoRef)=>(secured(s,sessionId)&&uuid(photoRef)?await dbRpc(env,'coser_native_photo_verify',{...p(s),p_ref:photoRef}):null);
 async function uploadPhoto(s){
  if(!secured(s,sessionId)||!['image/jpeg','image/png'].includes(s.mediaType)||!(s.bytes instanceof Uint8Array)||s.bytes.length<8||s.bytes.length>size)return null;
  // This dependency must fully decode and re-encode an image or reject, not merely inspect a file extension.
  const clean=await validateImage(s.bytes,s.mediaType);
  if(!(clean?.bytes instanceof Uint8Array)||clean.bytes.length<8||clean.bytes.length>size||!['image/jpeg','image/png'].includes(clean.mediaType))return null;
  const sha=await digest(clean.bytes),expiration=await evaluateExpiry(s);
  if(!Number.isSafeInteger(expiration)||expiration<=Date.now())return null;
  // First record the pending object: abandoned and ambiguous uploads remain discoverable by the janitor.
  const init=await dbRpc(env,'coser_native_photo_reserve',{...p(s),p_sha:sha,p_mime:clean.mediaType,p_exp:new Date(expiration).toISOString()});
  const photoRef=init?.ref, path=tenant+'/'+sessionId+'/'+photoRef;
  if(!uuid(photoRef)||!['ready','pending'].includes(init?.state))return null;
  if(init.state==='ready')return {photoRef};
  const dest='/object/'+bucket+'/'+path;
  let result;
  try{result=await requests(dest,{method:'POST',headers:{'Content-Type':clean.mediaType,'x-upsert':'false','Cache-Control':'no-store'},body:clean.bytes});}catch{}
  if(!result?.ok){
   // Conflict/timeout may be a prior successful upload. Verify exact size and digest by private destination.
   const existing=await requests('/object/authenticated/'+bucket+'/'+path,{method:'GET',headers:{'Cache-Control':'no-store'}});
   const n=Number(existing.headers.get('content-length'));
   if(!existing.ok||!Number.isSafeInteger(n)||n!==clean.bytes.length)return null;
   const b=new Uint8Array(await existing.arrayBuffer());
   if(b.length!==n||await digest(b)!==sha)return null;
  }
  const done=await dbRpc(env,'coser_native_photo_ready',{...p(s),p_ref:photoRef,p_sha:sha});
  return done===photoRef?{photoRef}:null;
 }
 async function readForReviewer({ref:photoRef,checksum,mime}={}){
  if(!uuid(photoRef)||typeof checksum!=='string'||!/^[a-f0-9]{64}$/.test(checksum)||!['image/jpeg','image/png'].includes(mime))return null;
  const r=await requests('/object/authenticated/'+bucket+'/'+tenant+'/'+sessionId+'/'+photoRef,{method:'GET',headers:{'Cache-Control':'no-store'}});
  const n=Number(r.headers.get('content-length'));
  if(!r.ok||!Number.isSafeInteger(n)||n<8||n>size)return null;
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(bytes.length!==n||await digest(bytes)!==checksum)return null;
  return {bytes,mime};
 }
 async function reapExpired(){
  const scope={t:tenant,s:sessionId},batch=await dbRpc(env,'coser_expired_photo_claim',{...scope,qty:10});
  if(!Array.isArray(batch)||batch.length>10||batch.some(ref=>!uuid(ref)))throw Error('No valid 2BL Coser retention batch');
  let removed=0;
  for(const photoRef of batch){
   try{
    const prefix=tenant+'/'+sessionId+'/'+photoRef;
    const gone=await requests('/object/'+bucket,{method:'DELETE',headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({prefixes:[prefix]})});
    if(!gone.ok)continue;
    if(await dbRpc(env,'coser_expired_photo_removed',{...scope,r:photoRef})===photoRef)removed++;
   }catch{/* Retry on the next ordinary maintenance run. */}
  }
  return removed;
 }
 return {uploadPhoto,verifyRef,readForReviewer,reapExpired,async verifyAssets(s){
  const ref=s.refs?.photo;
  return await verifyRef(s,ref)===ref&&uuid(ref)?{refs:{photo:ref}}:null;
 }};
}
