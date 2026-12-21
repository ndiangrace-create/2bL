import {authorizeFriendlyStoreOwner} from './store-review-api.mjs';
import {validStaticWebPBase64} from './store-photo-validation.mjs';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const states=new Set(['pending','discussing','active','paused']);
const sources=new Set(['application','manual','import']);
const bad={ok:false,status:400,error:'請重新確認店家查詢條件'};
const unavailable={ok:false,status:503,error:'暫時無法讀取店家資料'};

export async function readFriendlyStoreAdmin({env,body,loadFreshAdminAuthorization,dbRpc}) {
  const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!auth.ok) return auth;
  const state=body.storeStatus??'pending', after=body.after??null, id=body.storeId??null, limit=body.limit??20;
  if(!states.has(state)||!Number.isInteger(limit)||limit<1||limit>50||
     (after!==null&&(typeof after!=='string'||!uuid.test(after)))||
     (id!==null&&(typeof id!=='string'||!uuid.test(id)||after!==null))) return bad;
  try {
    const r=await dbRpc(env,'friendly_store_admin_read',{
      p_tenant:'tuibile',p_actor:auth.staffId,p_status:state,p_after:after,p_limit:id?1:limit+1,p_id:id
    });
    if(id!==null) {
      if(r?.store===null) return {ok:false,status:404,error:'查無此店家'};
      if(r?.store?.id!==id.toLowerCase()||!states.has(r.store.status)||!Number.isInteger(r.store.revision))return unavailable;
      return {ok:true,status:200,store:r.store};
    }
    if(!Array.isArray(r?.rows)||r.rows.length>limit+1) return unavailable;
    let previous=after?.toLowerCase()??'';
    const rows=[];
    for(const row of r.rows) {
      if(typeof row?.id!=='string'||!uuid.test(row.id)||row.id<=previous||row.status!==state||
         !sources.has(row.source)||!Number.isInteger(row.revision)) return unavailable;
      previous=row.id;
      rows.push({id:row.id,name:row.name,city:row.city,source:row.source,status:row.status,
        revision:row.revision,consent:row.consent===true,created_at:row.created_at});
    }
    return {ok:true,status:200,rows:rows.slice(0,limit),nextCursor:rows.length>limit?rows[limit-1].id:null};
  } catch(e){
    return e?.code==='22023'?bad:unavailable;
  }
}

 // Owner-only preview. Never accept a client-supplied storage key or URL.
export async function previewFriendlyStorePhoto({env,body,loadFreshAdminAuthorization,dbRpc,readManagedPhoto}){
  const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!auth.ok)return auth;
  if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||typeof body.photoId!=='string'||!uuid.test(body.photoId)||
    !Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=2147483647||
    Object.keys(body).some(k=>!['_tenantId','email','token','storeId','photoId','revision'].includes(k)))return bad;
  const missing={ok:false,status:404,error:'查無此店家照片'};
  const stale={ok:false,status:409,error:'資料已更新，請重新讀取店家'};
  const storeId=body.storeId.toLowerCase(),photoId=body.photoId.toLowerCase();
  if(typeof readManagedPhoto!=='function'||env.FRIENDLY_PHOTOS_ENABLED!=='true')return unavailable;
  const check=async()=>{
    const result=await readFriendlyStoreAdmin({env,body:{...body,storeId},loadFreshAdminAuthorization,dbRpc});
    if(!result.ok)return result;
    if(result.store.revision!==body.revision)return stale;
    return Array.isArray(result.store.photos)&&result.store.photos.some(p=>p.id===photoId)?{ok:true}:missing;
  };
  try{
    const first=await check();if(!first.ok)return first;
    const bytes=await readManagedPhoto('tuibile/'+storeId+'/'+photoId+'.webp');
    if(!(bytes instanceof Uint8Array)||bytes.length<20||bytes.length>2000000)return missing;
    const last=await check();if(!last.ok)return last;
    let binary='';
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return {ok:true,status:200,photoId,revision:body.revision,base64:btoa(binary)};
  }catch{return unavailable;}
}

// Read-only owner journal: never exposes keys, actors or deletion actions.
export async function readFriendlyPhotoUploadAttempts({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 const paged=Object.hasOwn(body,'pendingAfter'),after=body.pendingAfter;
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||
  (paged&&after!==null&&(typeof after!=='string'||!uuid.test(after)))||
  Object.keys(body).some(k=>!['_tenantId','email','token','storeId','pendingAfter'].includes(k)))return bad;
 try{
  const params={p_tenant:'tuibile',p_store:body.storeId.toLowerCase()};
  const r=paged?await dbRpc(env,'friendly_pending_photo_upload_page',{...params,p_after:after?.toLowerCase()??null}):
   await dbRpc(env,'friendly_photo_upload_attempts',params);
  if(r?.outcome==='not_found')return {ok:false,status:404,error:'查無此店家'};
  if(r?.outcome!=='found'||!Number.isSafeInteger(r.pending)||r.pending<0||!Array.isArray(r.rows)||r.rows.length>(paged?51:50))return unavailable;
  const rows=[];let previous=after?.toLowerCase()??'';
  for(const x of r.rows){
   if(typeof x?.photo_id!=='string'||!uuid.test(x.photo_id)||!['pending','registered','removed'].includes(x.state)||
      typeof x.created_at!=='string'||(x.state==='pending'?x.resolved_at!==null:typeof x.resolved_at!=='string'))return unavailable;
   if(paged&&(x.state!=='pending'||x.photo_id<=previous))return unavailable;
   previous=x.photo_id;
   rows.push({photoId:x.photo_id,state:x.state,createdAt:x.created_at,resolvedAt:x.resolved_at});
  }
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!fresh.ok)return fresh;
  return paged?{ok:true,status:200,pending:r.pending,rows:rows.slice(0,50),nextCursor:rows.length>50?rows[49].photoId:null}:
   {ok:true,status:200,pending:r.pending,rows};
 }catch{return unavailable;}
}

// Exact observation only. A failed read is not proof of absence.
export async function inspectFriendlyPhotoUpload({env,body,loadFreshAdminAuthorization,dbRpc,readManagedPhoto}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||typeof body.photoId!=='string'||!uuid.test(body.photoId)||
  Object.keys(body).some(k=>!['_tenantId','email','token','storeId','photoId'].includes(k)))return bad;
 if(env.FRIENDLY_PHOTOS_ENABLED!=='true'||typeof readManagedPhoto!=='function')return unavailable;
 const storeId=body.storeId.toLowerCase(),photoId=body.photoId.toLowerCase();
 const lookup=()=>dbRpc(env,'friendly_inspect_photo_upload',{p_tenant:'tuibile',p_store:storeId,p_photo:photoId});
 const valid=r=>r?.outcome==='found'&&['pending','registered','removed'].includes(r.state)&&typeof r.store_exists==='boolean'&&typeof r.linked==='boolean';
 try{
  const first=await lookup();
  if(first?.outcome==='not_found')return {ok:false,status:404,error:'查無此照片入庫紀錄'};
  if(!valid(first))return unavailable;
  let storage='unconfirmed';
  try{
   const bytes=await readManagedPhoto('tuibile/'+storeId+'/'+photoId+'.webp');
   if(bytes instanceof Uint8Array&&bytes.length>=20&&bytes.length<=2000000)storage='readable';
  }catch{}
  const last=await lookup();
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!fresh.ok)return fresh;
  if(!valid(last)||first.state!==last.state||first.store_exists!==last.store_exists||first.linked!==last.linked||first.cleanup_ready!==last.cleanup_ready)
   return {ok:false,status:409,error:'核對期間資料已更新，請重新讀取紀錄'};
  return {ok:true,status:200,photoId,state:last.state,storeExists:last.store_exists,linked:last.linked,storage,
   ...(env.FRIENDLY_PHOTO_CLEANUP_ENABLED==='true'&&last.cleanup_ready===true&&!last.linked&&last.state==='pending'?{cleanupReady:true}:{})};
 }catch{return unavailable;}
}

// Retry only an already fenced compensation, never an arbitrary pending journal.
export async function retryFriendlyPhotoCleanup({env,body,loadFreshAdminAuthorization,dbRpc,removeUnregisteredPhoto}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||typeof body.photoId!=='string'||!uuid.test(body.photoId)||
  typeof body.note!=='string'||!body.note.trim()||body.note.length>760||body.confirmed!==true||
  Object.keys(body).some(k=>!['_tenantId','email','token','storeId','photoId','note','confirmed'].includes(k)))return bad;
 const failed={ok:false,status:503,error:'補償未確認，保留待核對紀錄；請重新讀取'};
 if(env.FRIENDLY_PHOTOS_ENABLED!=='true'||env.FRIENDLY_PHOTO_CLEANUP_ENABLED!=='true'||typeof removeUnregisteredPhoto!=='function')return failed;
 const storeId=body.storeId.toLowerCase(),photoId=body.photoId.toLowerCase();
 const params={p_tenant:'tuibile',p_store:storeId,p_photo:photoId};
 try{
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!fresh.ok)return fresh;
  const ready=await dbRpc(env,'friendly_prepare_photo_upload_cleanup',{...params,p_actor:fresh.staffId,p_note:body.note.trim(),p_retry:true});
  if(ready?.outcome==='ineligible')return {ok:false,status:409,error:'此紀錄不符合安全補償條件，禁止刪除'};
  if(ready?.outcome!=='ready')return failed;
  if(!await removeUnregisteredPhoto('tuibile/'+storeId+'/'+photoId+'.webp'))return failed;
  const marked=await dbRpc(env,'friendly_mark_photo_upload_removed',params);
  return marked?.outcome==='removed'?{ok:true,status:200,photoId,state:'removed'}:failed;
 }catch{return failed;}
}

// Owner-only cross-store pending journal; paginated, read-only.
export async function readFriendlyPhotoUploadOverview({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 const after=body.after??null,limit=body.limit??20;
 if((after!==null&&(typeof after!=='string'||!uuid.test(after)))||!Number.isInteger(limit)||limit<1||limit>50||
  Object.keys(body).some(k=>!['_tenantId','email','token','after','limit'].includes(k)))return bad;
 try{
  const r=await dbRpc(env,'friendly_photo_upload_overview',{p_tenant:'tuibile',p_after:after?.toLowerCase()??null,p_limit:limit+1});
  if(!Array.isArray(r?.rows)||r.rows.length>limit+1)return unavailable;
  const rows=[];let previous=after?.toLowerCase()??'';
  for(const x of r.rows){
   if(typeof x?.store_id!=='string'||!uuid.test(x.store_id)||x.store_id<=previous||
    !Number.isSafeInteger(x.pending)||x.pending<1||typeof x.oldest_at!=='string'||!Number.isFinite(Date.parse(x.oldest_at))||
    (x.status===null?x.name!==null:(!states.has(x.status)||typeof x.name!=='string')))return unavailable;
   previous=x.store_id;
   rows.push({storeId:x.store_id,name:x.name,storeStatus:x.status,pending:x.pending,oldestAt:x.oldest_at});
  }
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!fresh.ok)return fresh;
  return {ok:true,status:200,rows:rows.slice(0,limit),nextCursor:rows.length>limit?rows[limit-1].storeId:null};
 }catch{return unavailable;}
}

// Owner-only upload, never a public grant or client-provided storage path.
export async function uploadFriendlyStorePhoto({env,body,loadFreshAdminAuthorization,dbRpc,readManagedPhoto,writeManagedPhoto,removeUnregisteredPhoto}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
 if(!auth.ok)return auth;
 const invalid={ok:false,status:400,error:'請確認照片格式及入庫備註'};
 const failed={ok:false,status:503,error:'無法確認照片入庫，請重新讀取店家並核對紀錄'};
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||!Number.isSafeInteger(body.revision)||
  body.revision<0||body.revision>=2147483647||body.confirmed!==true||typeof body.note!=='string'||
  !body.note.trim()||body.note.length>760||typeof body.base64!=='string'||body.base64.length>266668||
  !/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64)||
  Object.keys(body).some(k=>!['_tenantId','email','token','storeId','revision','note','confirmed','base64'].includes(k)))return invalid;
 if(!validStaticWebPBase64(body.base64))return invalid;
 const bytes=Uint8Array.from(atob(body.base64),c=>c.charCodeAt(0));
 if(env.FRIENDLY_PHOTOS_ENABLED!=='true'||env.FRIENDLY_PHOTO_UPLOAD_ENABLED!=='true'||
  typeof writeManagedPhoto!=='function'||typeof readManagedPhoto!=='function'||typeof removeUnregisteredPhoto!=='function')return failed;
 const storeId=body.storeId.toLowerCase(),stale={ok:false,status:409,error:'資料已更新，請重新讀取店家'};
 const check=async()=>{
  const r=await readFriendlyStoreAdmin({env,body:{...body,storeId},loadFreshAdminAuthorization,dbRpc});
  if(!r.ok)return r;
  if(r.store.revision!==body.revision)return stale;
  if(r.store.status==='active')return {ok:false,status:409,error:'請先暫停店家再新增私人照片'};
  if(!Array.isArray(r.store.photos)||r.store.photos.length>=12)return {ok:false,status:422,error:'每間店家最多12張入庫照片'};
  return {ok:true};
 };
 let key=null,id=null,confirmedWrite=false,registrationStarted=false;
 // Only this request's newly created, immutable key is eligible for compensation.
 // Never remove after an unknown write result or unknown SQL commit result.
 const compensate=async result=>{
  if(!confirmedWrite||!key)return result;
  try{
   const ready=await dbRpc(env,'friendly_prepare_photo_upload_cleanup',{p_tenant:'tuibile',p_store:storeId,p_photo:id,
    p_actor:auth.staffId,p_note:'Confirmed new write; registration not started or explicitly rejected',p_retry:false});
   if(ready?.outcome!=='ready')return failed;
   if(await removeUnregisteredPhoto(key)){
    const marked=await dbRpc(env,'friendly_mark_photo_upload_removed',{p_tenant:'tuibile',p_store:storeId,p_photo:id});
    if(marked?.outcome==='removed')return result;
   }
  }catch{}
  return failed;
 };
 try{
  const first=await check();if(!first.ok)return first;
  id=crypto.randomUUID();key='tuibile/'+storeId+'/'+id+'.webp';
  // An ambiguous start response never writes an object.
  const started=await dbRpc(env,'friendly_begin_photo_upload',{p_tenant:'tuibile',p_actor:auth.staffId,p_store:storeId,
    p_expected_revision:body.revision,p_photo:id});
  if(started?.outcome==='stale')return stale;
  if(started?.outcome==='not_found')return {ok:false,status:404,error:'查無此店家'};
  if(started?.outcome==='photo_limit')return {ok:false,status:422,error:'每間店家最多12張入庫照片'};
  if(started?.outcome!=='started'||started.photo_id!==id)return failed;
  if(!await writeManagedPhoto(key,bytes))return failed;
  confirmedWrite=true;
  const read=await readManagedPhoto(key);
  if(!(read instanceof Uint8Array)||read.length!==bytes.length||!read.every((b,i)=>b===bytes[i]))return compensate(failed);
  const last=await check();if(!last.ok)return compensate(last);
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!fresh.ok)return compensate(fresh);
  registrationStarted=true;
  // The RPC's documented rejection outcomes imply no photo was registered.
  const r=await dbRpc(env,'friendly_register_private_photo',{p_tenant:'tuibile',p_actor:fresh.staffId,p_store:storeId,
    p_expected_revision:body.revision,p_photo:id,p_note:body.note.trim()});
  if(r?.outcome==='saved'&&r.photo_id===id&&states.has(r.status)&&r.revision===body.revision+1)
   return {ok:true,status:200,storeStatus:r.status,revision:r.revision,photoId:id};
  if(r?.outcome==='stale'||r?.outcome==='invalid_transition')return compensate(stale);
  if(r?.outcome==='not_found')return compensate({ok:false,status:404,error:'查無此店家'});
  if(r?.outcome==='photo_limit')return compensate({ok:false,status:422,error:'每間店家最多12張入庫照片'});
  return failed;
 }catch{return registrationStarted?failed:compensate(failed);}
}

// Staged public application attachment: private preview/download only.
// A fresh owner check before and after the read is required.
export async function readFriendlyApplicationPhoto({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});if(!auth.ok)return auth;
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||!Number.isSafeInteger(body.revision)||body.revision<0||
 Object.keys(body).some(k=>!['_tenantId','email','token','storeId','revision'].includes(k)))return bad;
 // Intake may be disabled while administrators still need to review earlier attachments.
 try{
  const result=await dbRpc(env,'friendly_read_application_photo',{p_tenant:'tuibile',p_store:body.storeId.toLowerCase(),p_revision:body.revision});
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});if(!fresh.ok)return fresh;
  if(result?.outcome==='empty')return {ok:true,status:200,found:false};
  if(result?.outcome==='purged')return {ok:true,status:200,found:false,purged:true};
  if(result?.outcome==='not_found')return {ok:false,status:404,error:'查無此店家'};
  if(result?.outcome==='stale')return {ok:false,status:409,error:'資料已更新，請重新讀取店家'};
  if(result?.outcome!=='found'||result.revision!==body.revision||typeof result.base64!=='string'||result.base64.length>266668||!/^[A-Za-z0-9+/]+={0,2}$/.test(result.base64))return unavailable;
  return {ok:true,status:200,found:true,base64:result.base64,revision:result.revision,...(env.FRIENDLY_APPLICATION_PHOTO_PURGE_ENABLED==='true'&&result.purge_eligible===true?{purgeEligible:true}:{})};
 }catch{return unavailable;}
}

// Separate feature gate; no scheduled or automatic purge.
export async function purgeFriendlyApplicationPhoto({env,body,loadFreshAdminAuthorization,dbRpc}){
 const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});if(!auth.ok)return auth;
 if(env.FRIENDLY_APPLICATION_PHOTO_PURGE_ENABLED!=='true')return {ok:false,status:503,error:'申請附檔清理尚未開放'};
 if(typeof body.storeId!=='string'||!uuid.test(body.storeId)||!Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=2147483647||
 body.confirmed!==true||typeof body.note!=='string'||!body.note.trim()||Array.from(body.note.trim()).length>760||
 Object.keys(body).some(k=>!['_tenantId','email','token','storeId','revision','confirmed','note'].includes(k)))return bad;
 try{
  const fresh=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});if(!fresh.ok)return fresh;
  const r=await dbRpc(env,'friendly_purge_application_photo',{p_tenant:'tuibile',p_actor:fresh.staffId,p_store:body.storeId.toLowerCase(),p_revision:body.revision,p_note:body.note.trim()});
  if(r?.outcome==='purged')return {ok:true,status:200,purged:true};
  if(r?.outcome==='not_found')return {ok:false,status:404,error:'查無申請附檔'};
  if(r?.outcome==='stale')return {ok:false,status:409,error:'資料已更新，請重新讀取店家'};
  if(r?.outcome==='ineligible')return {ok:false,status:409,error:'僅能清理暫停且保存滿90日的申請附檔'};
 }catch{}
 return {ok:false,status:503,error:'未能確認清理結果，請重新讀取申請附檔'};
}
