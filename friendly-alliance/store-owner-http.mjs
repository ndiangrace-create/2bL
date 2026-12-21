import {previewFriendlySocialDraft,saveFriendlySocialDraft} from './social-preview-api.mjs';
import {previewFriendlySocialSchedule,scheduleFriendlySocialDraft,readFriendlySocialScheduleOptions} from './social-review-schedule-api.mjs';
import {readFriendlyStoreAdmin,previewFriendlyStorePhoto,uploadFriendlyStorePhoto,readFriendlyPhotoUploadAttempts,readFriendlyPhotoUploadOverview,inspectFriendlyPhotoUpload,retryFriendlyPhotoCleanup,readFriendlyApplicationPhoto,purgeFriendlyApplicationPhoto} from './store-admin-read-api.mjs';
import {addFriendlyStoreRows} from './store-admin-intake-api.mjs';
import {reviewFriendlyStore} from './store-review-api.mjs';

const ownerOrigin='https://2b-love.com';
const tenantId='tuibile';
const ownerHandlers=Object.freeze({readFriendlyStoreAdmin,previewFriendlyStorePhoto,uploadFriendlyStorePhoto,readFriendlyPhotoUploadAttempts,readFriendlyPhotoUploadOverview,inspectFriendlyPhotoUpload,retryFriendlyPhotoCleanup,readFriendlyApplicationPhoto,purgeFriendlyApplicationPhoto,addFriendlyStoreRows,reviewFriendlyStore,previewFriendlySocialDraft,saveFriendlySocialDraft,previewFriendlySocialSchedule,scheduleFriendlySocialDraft,readFriendlySocialScheduleOptions});
const bodyLimit=325000;

async function readOwnerRequest(request){
  const reader=request.body?.getReader();
  if(!reader)throw new Error('invalid body');
  const length=Number(request.headers.get('Content-Length'));
  if(Number.isFinite(length)&&length>bodyLimit){await reader.cancel();throw new RangeError('body limit');}
  let size=0;
  const chunks=[];
  try {
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>bodyLimit){await reader.cancel();throw new RangeError('body limit');}
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes=new Uint8Array(size);
  let offset=0;
  for(const a of chunks){bytes.set(a,offset);offset+=a.byteLength;}
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('invalid body');
  return value;
}

// No CORS reflection or cached admin data; called by the reviewed Worker on a
// dedicated path. Even syntactically valid requests require existing 2BL auth.
export async function handleFriendlyOwner({env,request,loadFreshAdminAuthorization,dbRpc,dbGet,resolvePhoto,readManagedPhoto,writeManagedPhoto,removeUnregisteredPhoto}){
  const headers={'Cache-Control':'no-store, max-age=0','Content-Type':'application/json;charset=utf-8','Vary':'Origin',
    'X-Content-Type-Options':'nosniff'};
  const reply=(body,status)=>new Response(JSON.stringify(body),{headers,status});
  if(request.headers.get('Origin')!==ownerOrigin)return reply({ok:false,error:'沒有店家管理權限'},403);
  headers['Access-Control-Allow-Origin']=ownerOrigin;
  if(request.method==='OPTIONS'){
    if(request.headers.get('Access-Control-Request-Method')!=='POST'||
        (request.headers.get('Access-Control-Request-Headers')??'').split(',').some(h=>h.trim()&&h.trim().toLowerCase()!=='content-type'))
      return reply({ok:false,error:'不支援此方式'},405);
    headers['Access-Control-Allow-Methods']='POST, OPTIONS';
    headers['Access-Control-Allow-Headers']='Content-Type';
    return new Response(null,{headers,status:204});
  }
  if(request.method!=='POST')return reply({ok:false,error:'不支援此方式'},405);
  if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return reply({ok:false,error:'請使用正確的資料格式'},415);
  let data;
  try{data=await readOwnerRequest(request);}
  catch(e){return e instanceof RangeError?reply({ok:false,error:'資料超過大小限制'},413):reply({ok:false,error:'無法讀取資料'},400);}
  const url=new URL(request.url);
  if([...url.searchParams.keys()].length!==1||url.searchParams.get('tenant')!==tenantId)
    return reply({ok:false,error:'找不到店家後台'},404);
  const {action,email,token,payload}=data;
  if(typeof action!=='string'||!Object.hasOwn(ownerHandlers,action)||typeof email!=='string'||email.length>254||
    typeof token!=='string'||token.length>4096||!payload||typeof payload!=='object'||Array.isArray(payload))
    return reply({ok:false,error:'請重新確認管理資料'},400);
  if(Object.keys(data).some(k=>!['action','email','token','payload'].includes(k)))
    return reply({ok:false,error:'請重新確認管理資料'},400);
  if(!token.split('.').every(Boolean)||token.split('.').length!==3)
    return reply({ok:false,error:'請重新登入 2BL 後台'},403);
  const result=await ownerHandlers[action]({env,body:{...payload,_tenantId:tenantId,email,token},loadFreshAdminAuthorization,dbRpc,dbGet,resolvePhoto,readManagedPhoto,writeManagedPhoto,removeUnregisteredPhoto});
  return reply(result,result.status);
}
