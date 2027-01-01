// Dedicated GET dispatch before the original Worker handler. No cookies, CORS, logs or writes.
const endpoint='https://2bl-v7.ndiangrace.workers.dev';
const action='getRosterForIntegration';
const tenant='tuibile';
const paid=new Set(['已繳費','已付款','付款完成','付款成功','paid','confirmed_paid','payment_confirmed']);
const reply=(status,data={error:'denied'})=>Response.json(data,{status,headers:{
 'Cache-Control':'private, no-store, max-age=0','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
}});
async function valid(secret,input){
 if(![secret,input].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))return false;
 const enc=new TextEncoder();
 const h=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
 const sig=await crypto.subtle.sign('HMAC',h,enc.encode(secret));
 return crypto.subtle.verify('HMAC',h,sig,enc.encode(input));
}
async function read(env,table,columns,filters,sort='id'){
 const base=new URL(env.SUPABASE_URL);
 if(base.protocol!=='https:'||!env.SUPABASE_SERVICE_ROLE_KEY&&!env.SUPABASE_KEY)throw Error('R1');
 const key=env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_KEY;
 let rows=[],count;
 for(let i=0;i<100;i++){
  const url=new URL('/rest/v1/'+table,base);
  url.search=new URLSearchParams({select:'tenant_id,'+columns,tenant_id:'eq.'+tenant,...filters,order:sort+'.asc',offset:String(rows.length),limit:'500'});
  let r;try{r=await fetch(url,{method:'GET',redirect:'manual',cache:'no-store',headers:{apikey:key,Authorization:'Bearer '+key,Prefer:'count=exact'}})}catch{throw Error('R13-'+table)}
  if(!r.ok)throw Error('R2-'+table+'-'+r.status);
  const range=r.headers.get('content-range')?.match(/^(?:([0-9]+)-([0-9]+)|\*)\/(\d+)$/);
  const page=await r.json();
  if(!range||!Array.isArray(page)||page.some(x=>x.tenant_id!==tenant))throw Error('R3');
  count??=Number(range[3]);
  if(count!==Number(range[3])||page.length&&(Number(range[1])!==rows.length||Number(range[2])!==rows.length+page.length-1))throw Error('R4');
  rows.push(...page);
  if(rows.length===count)return rows;
  if(!page.length||rows.length>count)throw Error('R5');
 }
 throw Error('R6');
}
function list(x){
 if(x==null||x==='')return [];
 if(typeof x==='string')x=JSON.parse(x);
 if(!Array.isArray(x))throw Error('R7');
 return x.map(v=>typeof v==='string'?v:v?.date||v?.key||v?.value||'').map(v=>v.slice(0,10)).filter(v=>/^\d{4}-\d\d-\d\d$/.test(v));
}
function eligibility(r){
 if(r.review_status!=='已錄取'||String(r.transfer_status??'').trim()||!(Number(r.stall_count)>0))return null;
 if(paid.has(r.payment_status))return 'paid';
 if(r.payment_status==='免費'&&r.total_amount!=null&&String(r.total_amount).trim()!==''&&Number(r.total_amount)===0)return 'free';
 return null;
}
async function snapshot(env){
 const sessions=await read(env,'sessions','id,type,status,dates_json',{type:'eq.市集場次'});
 const groups=new Map(),active=[],seen=new Set(),sessionIds=new Set();
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 for(const s of sessions){
  if(s.type!=='市集場次'||!s.id||sessionIds.has(s.id))throw Error('R8');
  const g={id:s.id,sessionId:s.id,registrations:[]};
  sessionIds.add(s.id);
  if(!s.status||/取消|封存|結束|延期|暫停|停辦|cancel|archive/i.test(s.status))continue;
  const days=new Set(list(s.dates_json).filter(d=>d>=today));
  if(!days.size)continue;
  groups.set(s.id,g);
  const regs=await read(env,'registrations','id,session_id,member_id,review_status,payment_status,transfer_status,total_amount,stall_count,stall_number,selected_dates_json',{session_id:'eq.'+s.id,review_status:'eq.已錄取'});
  for(const r of regs){
   if(r.session_id!==s.id||!r.id||seen.has(r.id))throw Error('R9');
   seen.add(r.id);
   const status=eligibility(r);
   if(!status)continue;
   const dates=[...new Set(list(r.selected_dates_json).filter(d=>days.has(d)))].sort();
   if(!dates.length)continue;
   if(!r.member_id||/[\x00-\x1f]/.test(r.member_id))throw Error('R10');
   active.push({g,r,status,dates});
  }
 }
 const ids=[...new Set(active.map(x=>x.r.member_id))],members=new Map();
 for(let i=0;i<ids.length;i+=30){
  const batch=ids.slice(i,i+30);
  const ms=await read(env,'members','member_id,brand_name,phone',{member_id:'in.('+batch.map(id=>JSON.stringify(id)).join(',')+')'},'member_id');
  for(const m of ms){
   if(!batch.includes(m.member_id)||members.has(m.member_id))throw Error('R11');
   members.set(m.member_id,m);
  }
 }
 for(const {g,r,status,dates} of active){
  const m=members.get(r.member_id);
  const phone=String(m?.phone??'').replace(/[\s()-]/g,'').replace(/^\+?8869/,'09');
  if(!/^09\d{8}$/.test(phone)||!m?.brand_name?.trim())throw Error('R12');
  const entry={brandName:m.brand_name.trim(),phone,status,dates};
  if(r.stall_number!=null&&String(r.stall_number).trim())entry.stallNumber=String(r.stall_number).trim();
  g.registrations.push(entry);
 }
 return {tenant,sessions:[...groups.values()]};
}
export function withRoster(original){
 return {...original,async fetch(req,env,ctx){
  const url=new URL(req.url);
  if(!url.searchParams.getAll('action').includes(action))return original.fetch(req,env,ctx);
  try{
   if(url.origin!==endpoint||url.pathname!=='/'||!await valid(env.ROSTER_INTEGRATION_KEY,req.headers.get('X-Integration-Key')))return reply(403);
   if(req.method!=='GET')return reply(405);
   const params=url.searchParams;
   if(params.getAll('action').length!==1||params.getAll('tenant').length>1||
      (params.has('tenant')&&params.get('tenant')!==tenant)||
      [...params.keys()].some(k=>k!=='action'&&k!=='tenant'))return reply(400);
   const result=await snapshot(env);
   if(req.headers.get('X-Roster-Check')==='counts')return reply(200,{sessions:result.sessions.length,registrations:result.sessions.reduce((n,s)=>n+s.registrations.length,0)});
   return reply(200,result);
   }catch(e){
    const code=/^R\d{1,2}(-(sessions|members|registrations)(-\d{3})?)?$/.test(e?.message)?e.message:'R0';
    return reply(503,{error:'roster_unavailable',...(req.headers.get('X-Roster-Check')==='counts'?{code}:{})})
   }
 }};
}
