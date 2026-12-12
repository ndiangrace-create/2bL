// Shared public map helpers. Server must scope rows to the alliance tenant.
export const kinds = Object.freeze({consignment:'商品寄賣',rental:'格位出租',residency:'品牌進駐',popup:'快閃展售',workshop:'手作課程',cross_promotion:'異業合作'});
export function httpsUrl(value) {
  try { const u=new URL(value); return u.protocol==='https:' && !u.username && !u.password ? u.href : null; } catch { return null; }
}
export function publicStore(row, today=new Date().toISOString().slice(0,10)) {
  if(row.status!=='active'||row.public_consent!==true||!Number.isFinite(row.latitude)||!Number.isFinite(row.longitude)||Math.abs(row.latitude)>90||Math.abs(row.longitude)>180) return null;
  return {id:row.id,slug:row.slug,name:row.name,city:row.city,address:row.address,latitude:row.latitude,longitude:row.longitude,hours:row.hours,store_type:row.store_type,description:row.description,website:httpsUrl(row.website),product_categories:Array.isArray(row.product_categories)?row.product_categories:[],
    offers:(row.offers||[]).filter(o=>Object.hasOwn(kinds,o.kind)).map(o=>({kind:o.kind,application_url:httpsUrl(o.application_url),public_terms:o.public_terms,benefit:(!o.benefit_start||o.benefit_start<=today)&&(!o.benefit_end||o.benefit_end>=today)?o.benefit:null})).filter(o=>o.kind!=='consignment'||o.application_url),
    photos:(row.photos||[]).filter(p=>p.public_consent===true).sort((a,b)=>a.sort_order-b.sort_order).map(p=>httpsUrl(p.public_url)).filter(Boolean)};
}
export function filterStores(stores,{city='',kind='',category='',query=''}={}) {
  const q=query.trim().toLocaleLowerCase();
  return stores.filter(s=>(!city||s.city===city)&&(!kind||s.offers.some(o=>o.kind===kind))&&(!category||s.product_categories.includes(category))&&(!q||[s.name,s.city,s.address,s.description,...s.product_categories].join(' ').toLocaleLowerCase().includes(q)));
}
export function navigationUrl(s) {
  return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(s.latitude+','+s.longitude);
}
