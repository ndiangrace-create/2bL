import {extractMarketPreview} from './ai-preview.mjs';
import {stageMarketBatch} from './stage-api.mjs';
import {readOwnLocation,reviewOwnLocation,listPublicOwnSessions} from './own-location-api.mjs';
import {listMarketInbox,reviewMarketEvent,listPublicMarketEvents} from './review-api.mjs';

// Separate namespace, no changes to legacy action dispatch or public registration.
const prefix='/market-intel/';
const owners=new Set(['https://2b-love.com']);
const postRoutes={preview:extractMarketPreview,stage:stageMarketBatch,inbox:listMarketInbox,review:reviewMarketEvent,'own-location-read':readOwnLocation,'own-location-review':reviewOwnLocation};
const maxBytes=1024*1024;
const bad=(status,error)=>({ok:false,status,error});
function headers(origin,publicRoute){
 const h={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'};
 if(publicRoute)h['Access-Control-Allow-Origin']='*';
 else if(owners.has(origin))h['Access-Control-Allow-Origin']=origin;
 return h;
}
const respond=(result,h)=>new Response(JSON.stringify(result),{status:result.status,headers:h});
async function bodyJson(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))throw 415;
 const len=request.headers.get('Content-Length');
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>maxBytes))throw 413;
 if(!request.body)throw 400;
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let n=0,raw='';
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;
   if(n>maxBytes){await reader.cancel();throw 413;}
   raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
  const b=JSON.parse(raw);
  if(!b||typeof b!=='object'||Array.isArray(b))throw 400;
  return b;
 }catch(e){throw e===413?413:400;}finally{reader.releaseLock();}
}
function queryParams(url,own=false){
 const out=Object.create(null), allowed=new Set(['kind','from','to','after','limit','recruiting']);
 for(const [k,v] of url.searchParams){
  if(!allowed.has(k)||Object.hasOwn(out,k)||v.length>(own&&k==='after'?120:100))throw 400;
  out[k]=v;
 }
 if(Object.hasOwn(out,'limit')){if(!/^\d{1,3}$/.test(out.limit))throw 400;out.limit=Number(out.limit);}
 if(Object.hasOwn(out,'recruiting')){if(!['true','false'].includes(out.recruiting))throw 400;out.recruiting=out.recruiting==='true';}
 if((out.from!==undefined||out.to!==undefined)&&out.kind!=='custom')throw 400;
 return out;
}
export async function handleMarketIntel({request,env,loadFreshAdminAuthorization,dbRpc,workersAIJson,registrationAvailability,now}){
 const url=new URL(request.url);
 if(url.pathname!=='/market-intel'&&!url.pathname.startsWith(prefix))return null;
 const route=url.pathname.slice(prefix.length), publicRoute=route==='public'||route==='own-public';
 const h=headers(request.headers.get('Origin'),publicRoute);
 if(!publicRoute&&!Object.hasOwn(postRoutes,route))return respond(bad(404,'找不到市集情報服務'),h);
 if(!publicRoute&&!owners.has(request.headers.get('Origin')))return respond(bad(403,'不允許此管理來源'),h);
 if(request.method==='OPTIONS'){
  const method=publicRoute?'GET':'POST';
  if(request.headers.get('Access-Control-Request-Method')!==method)return respond(bad(405,'不支援此方法'),h);
  return new Response(null,{status:204,headers:{...h,'Access-Control-Allow-Methods':method+', OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Access-Control-Max-Age':'600'}});
 }
 const method=publicRoute?'GET':'POST';
 if(request.method!==method)return respond(bad(405,'不支援此方法'),{...h,Allow:method+', OPTIONS'});
 try{
  if(publicRoute){const own=route==='own-public';return respond(await (own?listPublicOwnSessions:listPublicMarketEvents)({env,dbRpc,registrationAvailability,query:queryParams(url,own),now}),h);}
  if(url.search)throw 400; // Never accept credentials or actions in the query string.
  const body=await bodyJson(request);
  return respond(await postRoutes[route]({env,body,loadFreshAdminAuthorization,dbRpc,workersAIJson}),h);
 }catch(e){
  const result=e===413?bad(413,'資料過大，請分批送出'):e===415?bad(415,'請使用 JSON 格式'):e===400?bad(400,'請確認送出內容'):bad(503,'市集情報暫時無法使用');
  return respond(result,h);
 }
}
