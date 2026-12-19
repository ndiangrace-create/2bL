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
export function mapResult(result,after=''){
 if(typeof after!=='string'||(after&&!uuid.test(after)))throw Error('無效分頁游標');
  if(result?.ok!==true||!Array.isArray(result.stores)||result.stores.length>30||(result.next_cursor!=null&&!uuid.test(result.next_cursor)))throw Error('地圖回傳資料格式不符');
 // Reject overlapping, reversed or skipped-cursor pages rather than silently merging them.
 let previous=after.toLowerCase();
 for(const row of result.stores){
  if(typeof row?.id!=='string'||!uuid.test(row.id)||row.id.toLowerCase()<=previous)throw Error('分頁順序不符');
  previous=row.id.toLowerCase();
 }
 if(result.next_cursor!=null&&(typeof result.next_cursor!=='string'||!result.stores.length||result.next_cursor.toLowerCase()!==previous))throw Error('分頁游標不符');
  const shops=[];
  for(const s of result.stores){
    if(!s||!uuid.test(s.id)||typeof s.name!=='string'||!Number.isFinite(s.latitude)||!Number.isFinite(s.longitude)||Math.abs(s.latitude)>90||Math.abs(s.longitude)>180)throw Error('店家位置無法確認');
    const offers=arr(s.offers).filter(x=>x&&Object.hasOwn(KINDS,x.kind));
    shops.push({id:s.id,slug:s.slug,name:s.name,city:s.city,address:s.address,lat:s.latitude,lng:s.longitude,details:{photos:arr(s.photos).map(https).filter(Boolean),hours:s.hours,modes:offers.map(x=>KINDS[x.kind]),intro:s.description,goods:arr(s.product_categories),offer:[...new Set(offers.map(x=>x.benefit).filter(Boolean))].join('／'),collaborationDetails:offers.map(x=>({label:KINDS[x.kind],terms:typeof x.public_terms==='string'?x.public_terms:'',benefit:typeof x.benefit==='string'?x.benefit:''})),website:https(s.website),applications:offers.map(x=>({label:KINDS[x.kind]+'申請',url:https(x.application_url)})).filter(x=>x.url)}});
  }
  return {shops,after:result.next_cursor||null};
}
