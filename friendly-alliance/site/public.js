import {API,CITIES,TENANT,node,readData,safeURL} from './core.js';
import {KINDS,mapResult,queryUrl} from './public-map-client.mjs';
import {marketQuery,marketResult} from './market-map-client.mjs';
const $=id=>document.getElementById(id), city=$('city'),mode=$('mode'),goods=$('goods'),cards=$('cards'),message=$('message'),more=$('more'),view=$('mapView'),eventCards=$('eventCards'),eventMessage=$('eventMessage'),eventMore=$('eventMore'),range=$('eventRange');
let shops=[],after=null,events=[],eventAfter=null,lf=null,shopLayer=null,eventLayer=null;
let activeRequest,eventRequest,shopFilters,eventFilters;
const motion=matchMedia('(prefers-reduced-motion: reduce)').matches;
const query=$('query'),slug=new URL(location.href).searchParams.get('shop')||'';
const wantsShops=()=>!!slug||view.value!=='events',wantsEvents=()=>!slug&&view.value!=='shops';
function mapInit(){
 if(!window.L){$('map').textContent='地圖暫時無法載入，可從卡片開啟導航。';return;}
 lf=L.map('map',{scrollWheelZoom:false}).setView([23.75,120.95],7);
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer">OpenStreetMap</a>'}).addTo(lf);
 shopLayer=L.layerGroup().addTo(lf);
 eventLayer=L.layerGroup().addTo(lf);
}
function link(txt,url,cls){const a=node('a',txt,cls);a.href=url;a.rel='noopener noreferrer';return a;}
const nav=x=>'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(x.lat+','+x.lng);
for(const name of CITIES)city.add(new Option(name,name));
for(const [kind,label] of Object.entries(KINDS))mode.add(new Option(label,kind));
function marker(x,card,container,kind){
 const layer=kind==='event'?eventLayer:shopLayer;
 if(!layer)return;const pos=[x.lat,x.lng];if(!pos.every(Number.isFinite))return;
 const pin=L.marker(pos,{title:x.name,alt:x.name,icon:L.divIcon({className:'map-target '+(kind==='event'?'market-event-pin':''),iconSize:[19,19]})});
 pin.addTo(layer).bindTooltip(node('span',x.name)).on('click',()=>{
  pin.openTooltip();container.scrollTo({left:card.getBoundingClientRect().left-container.getBoundingClientRect().left+container.scrollLeft,behavior:motion?'auto':'smooth'});
 });
}
function render(kind='all'){
 // Keep the unaffected list, photo elements, scroll position and map markers alive.
 if(kind!=='events'){
 cards.replaceChildren();shopLayer?.clearLayers();
 if(wantsShops())for(const shop of shops){
  const d=shop.details,card=node('article',undefined,'card'),photo=node('div',undefined,'photos'),detail=node('div',undefined,'card-content');card.id='shop-'+shop.id;
  for(const url of d.photos.map(safeURL).filter(Boolean)){
   const img=node('img');img.alt=shop.name+'店面／展示照片';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.src=url;
   img.addEventListener('error',()=>{img.remove();if(!photo.children.length)photo.append(node('div','尚無店面照片'));},{once:true});photo.append(img);
  }
  if(!photo.children.length)photo.append(node('div','尚無店面照片'));
  detail.append(node('h3',shop.name),node('p',shop.city+'｜'+shop.address));
  if(d.hours)detail.append(node('p','營業時間：'+d.hours));if(d.modes.length)detail.append(node('p',d.modes.join(' ・ ')));
  if(d.intro)detail.append(node('p',d.intro));if(d.goods.length)detail.append(node('p','商品類別：'+d.goods.join('、')));
  if(d.offer)detail.append(node('p','團友優惠：'+d.offer,'notice'));
  detail.append(link('導航',nav(shop),'action'));if(d.website)detail.append(link('店家網站',d.website));for(const x of d.applications)detail.append(link(x.label,x.url));
  card.append(photo,detail);cards.append(card);marker(shop,card,cards,'shop');
 }
 }
 if(kind!=='shops'){
 eventCards.replaceChildren();eventLayer?.clearLayers();
 if(wantsEvents())for(const e of events){
  const card=node('article',undefined,'card'),detail=node('div',undefined,'card-content');card.id='event-'+e.id;
  detail.append(node('p','外部市集活動','eyebrow'),node('h3',e.name),node('p',e.start+(e.end===e.start?'':' ～ '+e.end)),node('p',e.city+'｜'+e.address));
  if(e.organizer)detail.append(node('p','主辦：'+e.organizer));
  detail.append(node('p',({open:'招募中',closed:'招募已關閉',unknown:'招募狀態未確認'})[e.recruitment]));
  if(e.deadline)detail.append(node('p','招募截止：'+e.deadline));
  if(e.fee)detail.append(node('p','費用：'+e.fee));if(e.categories.length)detail.append(node('p',e.categories.join('、')));
  if(e.recruitment!=='closed')detail.append(link('原主辦報名網址',e.application,'action'));
  detail.append(link('原始公告',e.source),link('導航',nav(e)));
  card.append(detail);eventCards.append(card);marker(e,card,eventCards,'event');
 }
 }
 const bounds=[...(wantsShops()?shops:[]),...(wantsEvents()?events:[])].map(x=>[x.lat,x.lng]).filter(p=>p.every(Number.isFinite));
 if(lf&&bounds.length)lf.fitBounds(bounds,{maxZoom:12,padding:[22,22],animate:false});
}
function shopStatus(){message.textContent=shops.length?'顯示 '+shops.length+' 間店家'+(after?'（還有更多）':''):((shopFilters?.city||shopFilters?.kind||shopFilters?.category||shopFilters?.q)&&!slug)?'目前篩選條件沒有符合的店家。':'目前尚無公開店家。';}
async function load(append=false,reuseFilters=false){
 if(!wantsShops()||(append&&(activeRequest||!after)))return;
 activeRequest?.abort();const request=new AbortController();activeRequest=request;more.disabled=true;
 if(!append){shops=[];after=null;more.hidden=true;delete more.dataset.retry;if(!reuseFilters||!shopFilters)shopFilters=slug?{slug}:{city:city.value,kind:mode.value,category:goods.value,q:query.value};render('shops');}message.textContent='載入聯盟店家…';
 const filters={...shopFilters,after:append?after:''};
 try{
  const out=mapResult(await readData(queryUrl(filters),{signal:request.signal}),filters.after);
  if(activeRequest!==request)return;
  shops=[...shops,...out.shops];after=out.after;
  delete more.dataset.retry;more.hidden=!after;more.textContent='載入更多店家';render('shops');shopStatus();
 }catch{
  if(activeRequest!==request)return;
  // A failed page cannot certify that previously loaded shops remain public.
  shops=[];after=null;render('shops');
  message.textContent='目前無法讀取店家。';more.hidden=false;more.textContent='重新載入';more.dataset.retry='1';
 }finally{if(activeRequest===request){activeRequest=null;more.disabled=false;}}
}
async function loadEvents(append=false,reuseFilters=false){
 if(!wantsEvents()||(append&&(eventRequest||!eventAfter)))return;
 eventRequest?.abort();const request=new AbortController();eventRequest=request;eventMore.disabled=true;
 if(!append){events=[];eventAfter=null;eventMore.hidden=true;delete eventMore.dataset.retry;if(!reuseFilters||!eventFilters)eventFilters={kind:range.value,from:$('eventFrom').value,to:$('eventTo').value,recruiting:$('eventRecruiting').checked};render('events');}eventMessage.textContent='載入市集活動…';
 let url;
 try{url=marketQuery({...eventFilters,after:append?eventAfter:''});}
 catch{eventMessage.textContent='請確認日期區間。';eventMore.hidden=true;eventMore.disabled=false;eventRequest=null;return;}
 try{
  const out=marketResult(await readData(url,{signal:request.signal}),append?eventAfter:'');if(eventRequest!==request)return;
  events=[...events,...out.events];eventAfter=out.after;
  delete eventMore.dataset.retry;eventMore.hidden=!eventAfter;eventMore.textContent='載入更多市集';
  render('events');eventMessage.textContent=events.length?'顯示 '+events.length+' 場市集'+(eventAfter?'（還有更多）':''):'此日期區間目前沒有公開市集。';
 }catch{
  if(eventRequest!==request)return;
  // Never retain an old public snapshot after a failed refresh.
  events=[];eventAfter=null;render('events');
  eventMessage.textContent='目前無法讀取市集活動。';eventMore.hidden=false;eventMore.textContent='重新載入市集';eventMore.dataset.retry='1';
 }finally{if(eventRequest===request){eventRequest=null;eventMore.disabled=false;}}
}
function syncView(){
 activeRequest?.abort();eventRequest?.abort();activeRequest=eventRequest=null;shops=[];events=[];after=eventAfter=null;
 $('shopFilters').hidden=!!slug||!wantsShops();$('shopResults').hidden=message.hidden=!wantsShops();
 $('eventFilters').hidden=$('eventResults').hidden=eventMessage.hidden=!wantsEvents();$('mapViewLabel').hidden=!!slug;
 more.hidden=eventMore.hidden=true;render();
 const toggle=$('toggleMap');toggle.textContent=$('map').hidden?'顯示地圖':wantsEvents()?'只看列表':'只看店家列表';
 if(wantsShops())void load();if(wantsEvents())void loadEvents();
}
view.addEventListener('change',syncView);
[city,mode].forEach(x=>x.addEventListener('change',()=>load()));
[goods,query].forEach(x=>x.addEventListener('keydown',event=>{if(event.key==='Enter')load();}));
$('filterGo').addEventListener('click',()=>load());
range.addEventListener('change',()=>{$('eventFromLabel').hidden=$('eventToLabel').hidden=range.value!=='custom';void loadEvents();});
$('eventRecruiting').addEventListener('change',()=>loadEvents());
$('eventGo').addEventListener('click',()=>loadEvents());
$('toggleMap').addEventListener('click',event=>{const el=event.currentTarget,hide=!$('map').hidden;$('map').hidden=hide;el.textContent=hide?'顯示地圖':wantsEvents()?'只看列表':'只看店家列表';el.setAttribute('aria-pressed',String(hide));if(!hide)lf?.invalidateSize();});
more.addEventListener('click',()=>{if(more.dataset.retry)load();else load(true);});
eventMore.addEventListener('click',()=>loadEvents(!eventMore.dataset.retry));
// A restored browser tab or back/forward-cache entry must not keep a stale public snapshot.
function refreshVisibleSnapshot(){
 if(document.visibilityState!=='visible')return;
 if(wantsShops()&&shopFilters)void load(false,true);
 if(wantsEvents()&&eventFilters)void loadEvents(false,true);
}
document.addEventListener('visibilitychange',refreshVisibleSnapshot);
window.addEventListener('pageshow',event=>{if(event.persisted)refreshVisibleSnapshot();});
mapInit();syncView();
readData(API+'/apply-config?'+new URLSearchParams({tenant:TENANT})).then(o=>{if(o.ready===true)$('applyLink').hidden=false;}).catch(()=>{});
