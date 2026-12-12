// Paired with friendly_map_page and readFriendlyMap; do not use a second data source.
const KINDS=Object.freeze({consignment:'商品寄賣',rental:'格位出租',residency:'品牌進駐',popup:'快閃展售',workshop:'手作課程',cross_promotion:'異業合作'});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export {KINDS};
export function queryUrl({city='',kind='',category='',q='',slug='',after=''}={}){
  const u=new URL('https://2bl-v7.ndiangrace.workers.dev/');
  u.search=new URLSearchParams({tenant:'tuibile',action:'getFriendlyMap',limit:'30'});
  for(const [key,value] of Object.entries({city,kind,category,q,slug,after})) if(typeof value==='string'&&value.trim())u.searchParams.set(key,value.trim());
  return u.href;
}
function arr(v){return Array.isArray(v)?v:[];}
function https(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
export function mapResult(result){
  if(result?.ok!==true||!Array.isArray(result.stores)||result.stores.length>30||(result.next_cursor!=null&&!uuid.test(result.next_cursor)))throw Error('地圖回傳資料格式不符');
  const shops=[];
  for(const s of result.stores){
    if(!s||!uuid.test(s.id)||typeof s.name!=='string'||!Number.isFinite(s.latitude)||!Number.isFinite(s.longitude)||Math.abs(s.latitude)>90||Math.abs(s.longitude)>180)throw Error('店家位置無法確認');
    const offers=arr(s.offers).filter(x=>x&&Object.hasOwn(KINDS,x.kind));
    shops.push({id:s.id,slug:s.slug,name:s.name,city:s.city,address:s.address,lat:s.latitude,lng:s.longitude,details:{photos:arr(s.photos).map(https).filter(Boolean),hours:s.hours,modes:offers.map(x=>KINDS[x.kind]),intro:s.description,goods:arr(s.product_categories),offer:[...new Set(offers.map(x=>x.benefit).filter(Boolean))].join('／'),website:https(s.website),applications:offers.map(x=>({label:KINDS[x.kind]+'申請',url:https(x.application_url)})).filter(x=>x.url)}});
  }
  return {shops,after:result.next_cursor||null};
}
