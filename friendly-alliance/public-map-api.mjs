// Candidate route adapter for existing Worker dbRpc/jsonOk/jsonErr; not a second backend.
import {publicStore,kinds,httpsUrl} from './public-map.mjs';
const tenant='tuibile';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cities=new Set('台北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 台中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣 台南市 高雄市 屏東縣 宜蘭縣 花蓮縣 台東縣 澎湖縣 金門縣 連江縣'.split(' '));
function field(p,k,max){const v=p[k];if(v==null)return '';if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v))throw new Error('invalid query');return v.trim();}
export function mapQuery(p){
  if(!p||p._tenantId!==tenant)throw new Error('invalid tenant');
  const city=field(p,'city',10).replaceAll('臺','台'),kind=field(p,'kind',30),category=field(p,'category',60),query=field(p,'q',100),slug=field(p,'slug',120),after=field(p,'after',36);
  const raw=p.limit??'50',limit=typeof raw==='number'?raw:typeof raw==='string'&&/^\d{1,3}$/.test(raw)?Number(raw):NaN;
  if((city&&!cities.has(city))||(kind&&!Object.hasOwn(kinds,kind))||(after&&!uuid.test(after))||!Number.isInteger(limit)||limit<1||limit>100||(slug&&(after||city||kind||category||query)))throw new Error('invalid query');
  return {limit:slug?1:limit,rpc:{p_city:city,p_kind:kind,p_category:category,p_query:query,p_slug:slug,p_after:after||null,p_limit:slug?2:limit+1}};
}
// resolvePhoto is a trusted authorization-aware Worker resolver, never a request callback.
// Until storage access and revocation are verified, omit photos rather than expose object paths.
export async function readFriendlyMap({env,p,dbRpc,resolvePhoto,now=new Date()}){
  let q;try{q=mapQuery(p);}catch{return {ok:false,status:400,error:'店家搜尋條件不正確'};}
  try{
    const rows=await dbRpc(env,'friendly_map_page',q.rpc);
    if(!Array.isArray(rows)||rows.length>q.rpc.p_limit)throw new Error('invalid RPC data');
    let previous=q.rpc.p_after?.toLowerCase()||'';
    const today=now.toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
    const stores=rows.map(row=>{
      if(row?.tenant_id!==tenant||typeof row.id!=='string'||!uuid.test(row.id)||row.id.toLowerCase()<=previous||(q.rpc.p_slug&&row.slug!==q.rpc.p_slug))throw new Error('invalid row');
      previous=row.id.toLowerCase();
      const photos=typeof resolvePhoto==='function'?(row.photos||[]).filter(x=>x.public_consent===true&&typeof x.object_path==='string'&&x.object_path).map(x=>({public_consent:true,sort_order:x.sort_order,public_url:httpsUrl(resolvePhoto(x.object_path,row.id,tenant))})).filter(x=>x.public_url):[];
      const s=publicStore({...row,photos},today);
      if(!s)throw new Error('invalid public row');
      return s;
    });
    if(q.rpc.p_slug){if(stores.length>1)throw new Error('duplicate slug');if(!stores.length)return {ok:false,status:404,error:'找不到公開店家'};}
    const page=stores.slice(0,q.limit);
    return {ok:true,stores:page,next_cursor:stores.length>q.limit?page.at(-1).id:null};
  }catch{return {ok:false,status:503,error:'店家資料暫時無法載入'};}
}
export async function friendlyMapHandler(env,p,{dbRpc,jsonOk,jsonErr,resolvePhoto}){
  const result=await readFriendlyMap({env,p,dbRpc,resolvePhoto});
  return result.ok?jsonOk(result):jsonErr(result.error,result.status);
}
