// Read-only reconciliation for the existing scheduler. No remote calls or retry.
const tenant='tuibile', origin='https://2b-love.com';
const platforms=['facebook','instagram','threads'];
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const states=['processing','unknown','failed','published'];
const safeTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const safeRemote=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(v)?v:null;
async function body(request){
 const reader=request.body?.getReader(); if(!reader)throw Error('empty');
 let size=0, chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();throw new RangeError('too large');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.byteLength;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export async function handleSocialReconcile({request,env,dbGet,socialRequireOwner}){
 const h={'Cache-Control':'no-store, max-age=0','Vary':'Origin','X-Content-Type-Options':'nosniff'};
 const reply=(status,data)=>Response.json(data,{status,headers:h});
 if(request.headers.get('Origin')!==origin)return reply(403,{ok:false,error:'沒有社群管理權限'});
 h['Access-Control-Allow-Origin']=origin;
 if(request.method==='OPTIONS'){
  if(request.headers.get('Access-Control-Request-Method')!=='POST'||(request.headers.get('Access-Control-Request-Headers')||'').split(',').some(x=>x.trim()&&x.trim().toLowerCase()!=='content-type'))return reply(405,{ok:false,error:'不支援此方式'});
  h['Access-Control-Allow-Methods']='POST, OPTIONS';h['Access-Control-Allow-Headers']='Content-Type';
  return new Response(null,{status:204,headers:h});
 }
 if(request.method!=='POST')return reply(405,{ok:false,error:'此入口僅供對帳讀取'});
 if(new URL(request.url).search)return reply(400,{ok:false,error:'請使用正確入口'});
 if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')return reply(415,{ok:false,error:'資料格式錯誤'});
 let input;
 try{input=await body(request);}catch(e){return reply(e instanceof RangeError?413:400,{ok:false,error:'無法讀取對帳請求'});}
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['email','token','postId','tenant'].includes(k))||input.tenant!==tenant||typeof input.email!=='string'||!input.email||input.email.length>254||typeof input.token!=='string'||input.token.length>4096||!input.token||!validId(input.postId))return reply(400,{ok:false,error:'對帳資料不正確'});
 const auth={_tenantId:tenant,email:input.email,token:input.token};
 try{
  if(!await socialRequireOwner(env,auth))return reply(403,{ok:false,error:'沒有社群管理權限'});
  const postFilter='tenant_id=eq.'+tenant+'&id=eq.'+input.postId+'&select=id,tenant_id,campaign_id,status,platforms,revision,scheduled_at&limit=2';
  const postRows=await dbGet(env,'social_posts',postFilter);
  if(!Array.isArray(postRows))throw Error('invalid posts');
  if(!postRows.length)return reply(404,{ok:false,error:'找不到貼文'});
  if(postRows.length!==1)throw Error('duplicate post');
  const p=postRows[0];const wanted=typeof p.platforms==='string'?JSON.parse(p.platforms):p.platforms;
  if(p.tenant_id!==tenant||p.id!==input.postId||!validId(p.campaign_id)||!['draft','scheduled','publishing','published','failed','cancelled'].includes(p.status)||!Number.isSafeInteger(p.revision)||p.revision<1||!Array.isArray(wanted)||!wanted.length||new Set(wanted).size!==wanted.length||wanted.some(x=>!platforms.includes(x)))throw Error('invalid post');
  const attempts=await dbGet(env,'social_publish_attempts','tenant_id=eq.'+tenant+'&post_id=eq.'+p.id+'&select=tenant_id,post_id,platform,status,attempt_count,remote_id,started_at,completed_at&limit=4');
  if(!Array.isArray(attempts)||attempts.length>3||new Set(attempts.map(a=>a.platform)).size!==attempts.length||attempts.some(a=>a.tenant_id!==tenant||a.post_id!==p.id||!platforms.includes(a.platform)||!states.includes(a.status)||!Number.isSafeInteger(a.attempt_count)||a.attempt_count<1))throw Error('invalid attempts');
  // Recheck post and live authorization after the second read. Never expose raw errors,
  // token fields, text, or provider data. This is an observation, not an atomic snapshot.
  const current=await dbGet(env,'social_posts',postFilter);
  if(!Array.isArray(current)||current.length!==1||JSON.stringify(current[0])!==JSON.stringify(p))return reply(409,{ok:false,error:'貼文狀態已變更，請重新核對'});
  if(!await socialRequireOwner(env,auth))return reply(403,{ok:false,error:'沒有社群管理權限'});
  const rows=platforms.filter(x=>wanted.includes(x)||attempts.some(a=>a.platform===x)).map(platform=>{
   const a=attempts.find(x=>x.platform===platform);
   return {platform,requested:wanted.includes(platform),status:a?.status||'not_recorded',attemptCount:a?.attempt_count||0,remoteId:safeRemote(a?.remote_id),startedAt:safeTime(a?.started_at),completedAt:safeTime(a?.completed_at)};
  });
  return reply(200,{ok:true,postId:p.id,status:p.status,revision:p.revision,scheduledAt:safeTime(p.scheduled_at),rows,requiresManualCheck:rows.some(a=>a.status!=='published'||!a.remoteId)});
 }catch{return reply(503,{ok:false,error:'無法安全核對發布紀錄，請稍後重新查詢'});}
}
