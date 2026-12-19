const publicPhotoOrigin='https://2bl-v7.ndiangrace.workers.dev';
const photoPrefix='/friendly-alliance/photo/';
const photoTenant='tuibile';
const photoBucket='friendly-alliance-photos';
const photoUuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const photoLimit=2_000_000;
const mediaEnabled=env=>env.FRIENDLY_PHOTOS_ENABLED==='true';
function photoKey(objectPath,store,tenant){
  if(tenant!==photoTenant||typeof store!=='string'||!photoUuid.test(store)||typeof objectPath!=='string')return null;
  const prefix=tenant+'/'+store+'/';
  if(!objectPath.startsWith(prefix)||!objectPath.endsWith('.webp'))return null;
  const id=objectPath.slice(prefix.length,-5);
  return photoUuid.test(id)?id:null;
}
function friendlyPhotoResolver(env){
  if(!mediaEnabled(env))return undefined;
  return (path,store,tenant)=>{
    const id=photoKey(path,store,tenant);
    return id?publicPhotoOrigin+photoPrefix+id:'';
  };
}
async function readPrivatePhoto(env,key,secret,requestSignal){
  const root=new URL(env.SUPABASE_URL);
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||
    typeof secret!=='string'||!secret)return null;
  const url=new URL('/storage/v1/object/authenticated/'+photoBucket+'/'+key,root);
  const r=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+secret,apikey:secret},
    redirect:'error',cache:'no-store',signal:AbortSignal.any([requestSignal,AbortSignal.timeout(8000)])});
  if(!r.ok||r.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='image/webp'||!r.body){
    await r.body?.cancel();return null;
  }
  const reader=r.body.getReader(),chunks=[];
  let bytes=0;
  try{
    if(Number(r.headers.get('Content-Length'))>photoLimit){await reader.cancel();return null;}
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>photoLimit){await reader.cancel();return null;}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const data=new Uint8Array(bytes);let start=0;
  for(const chunk of chunks){data.set(chunk,start);start+=chunk.byteLength;}
  if(bytes<20||String.fromCharCode(...data.subarray(0,4))!=='RIFF'||
     String.fromCharCode(...data.subarray(8,12))!=='WEBP'||
     new DataView(data.buffer).getUint32(4,true)!==bytes-8)return null;
  return data;
}
// Server-only immutable upload, never a signed or public URL.
async function writePrivatePhoto(env,key,bytes,secret,requestSignal){
  const root=new URL(env.SUPABASE_URL),parts=key.split('/');
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||
     typeof secret!=='string'||!secret||parts.length!==3||!photoKey(key,parts[1],parts[0])||
     !(bytes instanceof Uint8Array)||bytes.length<20||bytes.length>200000)return false;
  const url=new URL('/storage/v1/object/'+photoBucket+'/'+key,root);
  const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+secret,apikey:secret,'Content-Type':'image/webp','x-upsert':'false','Cache-Control':'max-age=0'},
    body:bytes,redirect:'error',cache:'no-store',signal:AbortSignal.any([requestSignal,AbortSignal.timeout(8000)])});
  await r.body?.cancel();
  return r.ok;
}
// Compensation for an exact, server-generated key only. No bucket-wide or SQL deletion.
// A short independent timeout permits cleanup even if the original client disconnects.
async function removeUnregisteredPrivatePhoto(env,key,secret){
  const root=new URL(env.SUPABASE_URL),parts=key.split('/');
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||
     typeof secret!=='string'||!secret||parts.length!==3||!photoKey(key,parts[1],parts[0]))return false;
  const url=new URL('/storage/v1/object/'+photoBucket+'/'+key,root);
  const r=await fetch(url,{method:'DELETE',headers:{Authorization:'Bearer '+secret,apikey:secret},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
  await r.body?.cancel();
  return r.ok;
}
async function handleFriendlyPhoto({env,request,url,dbRpc,getSecret}){
  const headers={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'cross-origin','Content-Security-Policy':"default-src 'none'"};
  const miss=()=>new Response(null,{status:404,headers});
  if(request.method!=='GET')return new Response(null,{status:405,headers:{...headers,Allow:'GET'}});
  const id=url.pathname.slice(photoPrefix.length);
  // Only a bounded, opaque browser review nonce may bypass the decoded-image cache.
  // It is never an authorization token, storage key, or persisted media URL.
  if(!mediaEnabled(env)||(url.search&&!/^\?review=[a-f0-9]{32}$/.test(url.search))||!photoUuid.test(id))return miss();
  const load=async()=>{
    const p=await dbRpc(env,'friendly_public_photo',{p_photo:id});
    return p?.photo_id===id&&photoKey(p.object_path,p.store_id,photoTenant)===id?p.object_path:null;
  };
  try{
    const path=await load();
    if(!path)return miss();
    const body=await readPrivatePhoto(env,path,getSecret(env),request.signal);
    // Recheck consent after storage retrieval; do not serve if pause or
    // withdrawal was saved while this request was retrieving the bytes.
    if(!body||await load()!==path)return miss();
    return new Response(body,{headers:{...headers,'Content-Type':'image/webp','Content-Length':String(body.length)}});
  }catch{return new Response(null,{status:503,headers});}
}
