import {API,CITIES,TENANT,node,readData,safeURL} from './core.js';
import {KINDS,mapResult,queryUrl} from './public-map-client.mjs';
import {marketQuery,marketResult,ownMarketQuery,ownMarketResult} from './market-map-client.mjs';
const $=id=>document.getElementById(id), city=$('city'),mode=$('mode'),goods=$('goods'),cards=$('cards'),message=$('message'),more=$('more'),view=$('mapView'),eventCards=$('eventCards'),eventMessage=$('eventMessage'),eventMore=$('eventMore'),range=$('eventRange');
let shops=[],after=null,events=[],eventAfter=null,lf=null,shopLayer=null,eventLayer=null;
let activeRequest,eventRequest,applyRequest,shopFilters,eventFilters,shopPages=0,eventPages=0;
const shopEntries=new Map(),eventEntries=new Map();
// Both visibilitychange and persisted pageshow may fire for the same return.
// Coalesce only in-flight restore reads from the current visibility epoch.
const restoreRequests=new WeakMap(),backgroundRequests=new WeakSet();let visibilityEpoch=0;
const restoring=request=>request&&restoreRequests.get(request)===visibilityEpoch;
const REFRESH_INTERVAL_MS=120000,REQUEST_TIMEOUT_MS=20000;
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
 return pin;
}
// Reconcile only validated public snapshots. Withdrawn/changed entries are
// removed first; unchanged card/photo/marker nodes survive pagination and refresh.
function reconcile(rows,entries,container,layer,create){
 const next=new Map(rows.map(row=>[row.id,JSON.stringify(row)]));
 for(const [id,entry] of entries){
  if(next.get(id)===entry.signature)continue;
  entry.card.remove();if(entry.pin)layer?.removeLayer(entry.pin);entries.delete(id);
 }
 let cursor=container.firstElementChild;
 for(const row of rows){
  let entry=entries.get(row.id);
  if(!entry){entry={...create(row),signature:next.get(row.id)};entries.set(row.id,entry);}
  if(entry.card!==cursor)container.insertBefore(entry.card,cursor);
  cursor=entry.card.nextElementSibling;
 }
}
function render(kind='all',fit=true){
 // Keep unaffected lists and unchanged nodes alive, including lazy photos.
 if(kind!=='events'){
 reconcile(wantsShops()?shops:[],shopEntries,cards,shopLayer,shop=>{
  const d=shop.details,card=node('article',undefined,'card'),photo=node('div',undefined,'photos'),detail=node('div',undefined,'card-content');card.id='shop-'+shop.id;
  for(const url of d.photos.map(safeURL).filter(Boolean)){
   const img=node('img');img.alt=shop.name+'店面／展示照片';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.src=url;
   img.addEventListener('error',()=>{img.remove();if(!photo.children.length)photo.append(node('div','尚無店面照片'));},{once:true});photo.append(img);
  }
  if(!photo.children.length)photo.append(node('div','尚無店面照片'));
  detail.append(node('h3',shop.name),node('p',shop.city+'｜'+shop.address));
  if(d.hours)detail.append(node('p','營業時間：'+d.hours));if(d.modes.length)detail.append(node('p',d.modes.join(' ・ ')));
  if(d.intro)detail.append(node('p',d.intro));if(d.goods.length)detail.append(node('p','商品類別：'+d.goods.join('、')));
  for(const o of d.collaborationDetails||[]){if(o.terms)detail.append(node('p',o.label+'：'+o.terms));if(o.benefit)detail.append(node('p',o.label+'團友優惠：'+o.benefit,'notice'));}
  detail.append(link('導航',nav(shop),'action'));if(d.website)detail.append(link('店家網站',d.website));for(const x of d.applications)detail.append(link(x.label,x.url));
  card.append(photo,detail);return {card,pin:marker(shop,card,cards,'shop')};
 });
 }
 if(kind!=='shops'){
 reconcile(wantsEvents()?events:[],eventEntries,eventCards,eventLayer,e=>{
  const card=node('article',undefined,'card'),detail=node('div',undefined,'card-content');card.id='event-'+e.id;
  detail.append(node('p',e.own?'兔彼樂主辦活動':'外部市集活動','eyebrow'),node('h3',e.name),node('p',e.own?e.dates.join('、'):e.start+(e.end===e.start?'':' ～ '+e.end)),node('p',e.city+'｜'+e.address));
  if(e.organizer)detail.append(node('p','主辦：'+e.organizer));
  detail.append(node('p',({open:'招募中',closed:'招募已關閉',unknown:'招募狀態未確認'})[e.recruitment]));
  if(e.deadline)detail.append(node('p','招募截止：'+e.deadline));
  if(e.fee)detail.append(node('p','費用：'+e.fee));if(e.categories.length)detail.append(node('p',e.categories.join('、')));
  if(e.own)detail.append(link('兔彼樂活動詳情',e.application,'action'));
  else{if(e.recruitment!=='closed')detail.append(link('原主辦報名網址',e.application,'action'));detail.append(link('原始公告',e.source));}
  detail.append(link('導航',nav(e)));
  card.append(detail);return {card,pin:marker(e,card,eventCards,'event')};
 });
 }
 if(!fit)return;
 const bounds=[...(wantsShops()?shops:[]),...(wantsEvents()?events:[])].map(x=>[x.lat,x.lng]).filter(p=>p.every(Number.isFinite));
 if(lf&&bounds.length)lf.fitBounds(bounds,{maxZoom:12,padding:[22,22],animate:false});
}
function shopStatus(){message.textContent=shops.length?'顯示 '+shops.length+' 間店家'+(after?'（還有更多）':''):((shopFilters?.city||shopFilters?.kind||shopFilters?.category||shopFilters?.q)&&!slug)?'目前篩選條件沒有符合的店家。':'目前尚無公開店家。';}
// Revalidate the loaded prefix from the first cursor, including one extra
// page on load-more. Never append to a potentially withdrawn public snapshot.
async function readSnapshot(count,readPage,key,signal){
 let cursor='',rows=[],pages=0;
 do {
  if(signal.aborted)throw Error('Public snapshot cancelled');
  const page=await readPage(cursor);
  if(signal.aborted)throw Error('Public snapshot cancelled');
  rows.push(...page[key]);cursor=page.after;pages++;
 } while(cursor&&pages<count);
 return {rows,after:cursor,pages};
}
async function load(append=false,reuseFilters=false,background=false,restore=false){
 if((restore&&restoring(activeRequest))||!wantsShops()||(append&&(activeRequest||!after))||(background&&(activeRequest||!shopPages)))return;
 activeRequest?.abort();const request=new AbortController();activeRequest=request;if(restore)restoreRequests.set(request,visibilityEpoch);if(background)backgroundRequests.add(request);more.disabled=true;
 const timeout=setTimeout(()=>request.abort(),REQUEST_TIMEOUT_MS);
 if(!append&&!background){shops=[];after=null;if(!restore)shopPages=0;more.hidden=true;delete more.dataset.retry;if(!reuseFilters||!shopFilters)shopFilters=slug?{slug}:{city:city.value,kind:mode.value,category:goods.value,q:query.value};render('shops',!restore);}if(!background)message.textContent='載入聯盟店家…';
 const filters={...shopFilters};
 const count=background?shopPages:append?shopPages+1:restore?Math.max(1,shopPages):1;
 try{
  const readPage=async cursor=>mapResult(await readData(queryUrl({...filters,after:cursor}),{signal:request.signal}),cursor);
  const out=await readSnapshot(count,readPage,'shops',request.signal);
  if(activeRequest!==request)return;
  const next=out.rows,changed=JSON.stringify(shops)!==JSON.stringify(next);
  shops=next;after=out.after;shopPages=out.pages;
  delete more.dataset.retry;more.hidden=!after;more.textContent='載入更多店家';if(!background||changed)render('shops',!background&&!restore);shopStatus();
 }catch{
  if(activeRequest!==request)return;
  // A failed page cannot certify that previously loaded shops remain public.
  // Retain only the requested depth so the next visible refresh or retry
  // can recover the prefix without retaining unverified public data.
  shops=[];after=null;shopPages=count;render('shops',!background&&!restore);
  message.textContent='目前無法讀取店家。';more.hidden=false;more.textContent='重新載入';more.dataset.retry='1';
 }finally{clearTimeout(timeout);if(activeRequest===request){activeRequest=null;more.disabled=false;}}
}
async function loadEvents(append=false,reuseFilters=false,background=false,restore=false){
 if((restore&&restoring(eventRequest))||!wantsEvents()||(append&&(eventRequest||!eventAfter))||(background&&(eventRequest||!eventPages)))return;
 eventRequest?.abort();const request=new AbortController();eventRequest=request;if(restore)restoreRequests.set(request,visibilityEpoch);if(background)backgroundRequests.add(request);eventMore.disabled=true;
 const timeout=setTimeout(()=>request.abort(),REQUEST_TIMEOUT_MS);
 if(!append&&!background){events=[];eventAfter=null;if(!restore)eventPages=0;eventMore.hidden=true;delete eventMore.dataset.retry;if(!reuseFilters||!eventFilters)eventFilters={kind:range.value,from:$('eventFrom').value,to:$('eventTo').value,recruiting:$('eventRecruiting').checked};/* Clear stale event cards without fitting to the remaining shop layer; fit only after a validated event result. */render('events',false);}if(!background)eventMessage.textContent='載入市集活動…';
 const filters={...eventFilters};
 try{marketQuery({...filters,after:''});}
 catch{clearTimeout(timeout);eventMessage.textContent='請確認日期區間。';eventMore.hidden=true;eventMore.disabled=false;eventRequest=null;return;}
 const count=background?eventPages:append?eventPages+1:restore?Math.max(1,eventPages):1;
 try{
  const readPage=(query,result)=>async cursor=>result(await readData(query({...filters,after:cursor}),{signal:request.signal}),cursor);
  // Revalidate each source independently; a failed source must lose its old
  // cards without hiding a successfully validated source. Both share filters.
  let settledSources=0,partialShown=false;
  const readSource=async(own,query,result)=>{
   try{
    const snapshot=await readSnapshot(count,readPage(query,result),'events',request.signal);
    // A validated source can revoke or change existing public entries before
    // its peer settles. Keep only unchanged entries; additions and updates
    // are applied in the final ordered merge, without refitting the map.
    if(eventRequest===request){
     const verified=new Map(snapshot.rows.map(e=>[e.id,JSON.stringify(e)]));
     const remaining=events.filter(e=>Boolean(e.own)!==own||verified.get(e.id)===JSON.stringify(e));
     if(remaining.length!==events.length){events=remaining;render('events',false);}
     // On a fresh search, show the first fully validated source immediately.
     // Its peer may be slow or unavailable. Pagination and background/restore
     // refreshes retain the existing prefix reconciliation semantics.
     if(!append&&!background&&!restore&&settledSources===0&&snapshot.rows.length){
      // Fit the validated partial result as well: a stale viewport from the
      // previous filter must not hide the new marker while its peer waits.
      events=snapshot.rows;partialShown=true;render('events',true);
      eventMessage.textContent='部分市集已載入，另一來源查核中…';
     }
    }
    return snapshot;
   }
   catch(error){
    // A known failed source must disappear immediately, even if its peer
    // is still waiting for the shared timeout. Ignore superseded requests.
    if(eventRequest===request){
     const remaining=events.filter(e=>Boolean(e.own)!==own);
     if(remaining.length!==events.length){events=remaining;render('events',false);}
     eventMessage.textContent='一個市集來源查核失敗，另一來源查核中…';
    }
    throw error;
   }finally{settledSources++;}
  };
  const results=await Promise.allSettled([
   readSource(false,marketQuery,marketResult),
   readSource(true,ownMarketQuery,ownMarketResult)
  ]);
  if(eventRequest!==request)return;
  if(results.every(x=>x.status==='rejected'))throw Error('市集來源無法讀取');
  const [external,own]=results.map(x=>x.status==='fulfilled'?x.value:{rows:[],after:null,pages:0});
  const next=[...own.rows,...external.rows],changed=JSON.stringify(events)!==JSON.stringify(next);
  const failed=results.some(x=>x.status==='rejected');
  // A partial outage must not stop periodic validation of the healthy feed.
  // Retain the requested prefix depth until the failed feed can recover.
  events=next;eventAfter=Boolean(external.after||own.after);
  eventPages=Math.max(external.pages,own.pages,failed?count:0);
  delete eventMore.dataset.retry;eventMore.hidden=!eventAfter&&!failed;eventMore.textContent=failed?'重新載入市集':'載入更多市集';
  if(failed)eventMore.dataset.retry='1';
  // If the peer added nothing, do not move the already usable map again.
  if(!background||changed)render('events',!background&&!restore&&(!partialShown||changed));
  const status=events.length?'顯示 '+events.length+' 場市集'+(eventAfter?'（還有更多）':''):eventAfter?'本批次沒有符合活動，可載入更多市集。':'此日期區間目前沒有公開市集。';
  eventMessage.textContent=failed?(results[0].status==='rejected'?'外部市集':'兔彼樂場次')+'暫時無法讀取。'+(events.length?status:'') : status;
 }catch{
  if(eventRequest!==request)return;
  // Never retain an old public snapshot after a failed refresh.
  // Keep only the requested depth (not data), so a total outage can recover
  // on the next visible refresh or explicit retry without losing loaded pages.
  events=[];eventAfter=null;eventPages=count;render('events',!background&&!restore);
  eventMessage.textContent='目前無法讀取市集活動。';eventMore.hidden=false;eventMore.textContent='重新載入市集';eventMore.dataset.retry='1';
 }finally{clearTimeout(timeout);if(eventRequest===request){eventRequest=null;eventMore.disabled=false;}}
}
function syncView(){
 activeRequest?.abort();eventRequest?.abort();activeRequest=eventRequest=null;shops=[];events=[];after=eventAfter=null;shopPages=eventPages=0;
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
more.addEventListener('click',()=>{if(more.dataset.retry)load(false,true,false,true);else load(true);});
eventMore.addEventListener('click',()=>{if(eventMore.dataset.retry)loadEvents(false,true,false,true);else loadEvents(true);});
// A restored browser tab or back/forward-cache entry must not keep a stale public snapshot.
// Clear old cards immediately, then revalidate the previously loaded prefix
// with applied filters, without fitting the map to a partial layer.
// Recruitment readiness is a public, fail-closed setting, independent of
// the map feeds. Recheck while visible and on restore; never keep a confirmed
// closed or failed setting visible, or accept a superseded response.
async function refreshApplyLink(restore=false){
 const el=$('applyLink');
 if(document.visibilityState!=='visible')return;
 if(applyRequest){
  if(!restore||restoring(applyRequest))return;
  applyRequest.abort();
 }
 if(restore)el.hidden=true;
 const request=new AbortController();applyRequest=request;
 if(restore)restoreRequests.set(request,visibilityEpoch);
 const timeout=setTimeout(()=>request.abort(),REQUEST_TIMEOUT_MS);
 try{
  const cfg=await readData(API+'/apply-config?'+new URLSearchParams({tenant:TENANT}),{signal:request.signal});
  if(applyRequest!==request||request.signal.aborted)return;
  el.hidden=!(cfg.ready===true&&cfg.action==='friendly_store_application'&&typeof cfg.site_key==='string'&&/^[a-z0-9_-]{8,150}$/i.test(cfg.site_key));
 }catch{if(applyRequest===request)el.hidden=true;}
 finally{clearTimeout(timeout);if(applyRequest===request){if(request.signal.aborted)el.hidden=true;applyRequest=null;}}
}
function refreshVisibleSnapshot(){
 if(document.visibilityState!=='visible')return;
 void refreshApplyLink(true);
 if(wantsShops()&&shopFilters)void load(false,true,false,true);
 if(wantsEvents()&&eventFilters)void loadEvents(false,true,false,true);
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState!=='visible'){
  visibilityEpoch++;
  if(applyRequest){const stale=applyRequest;applyRequest=null;stale.abort();}
  // Stop idle polling already in flight when the tab becomes hidden. Keep
  // applied filters and loaded depth; the visible restore clears and reads
  // the prefix again. Explicit foreground actions are not interrupted.
  if(activeRequest&&backgroundRequests.has(activeRequest)){
   const stale=activeRequest;activeRequest=null;stale.abort();more.disabled=false;
  }
  if(eventRequest&&backgroundRequests.has(eventRequest)){
   const stale=eventRequest;eventRequest=null;stale.abort();eventMore.disabled=false;
  }
  return;
 }
 refreshVisibleSnapshot();
});
window.addEventListener('pageshow',event=>{if(event.persisted)refreshVisibleSnapshot();});
// Visible idle tabs also revalidate previously loaded pages. Unchanged cards
// and pins are kept intact; an active user request always takes precedence.
setInterval(()=>{
 if(document.visibilityState!=='visible')return;
 void refreshApplyLink();
 if(wantsShops()&&shopFilters)void load(false,true,true);
 if(wantsEvents()&&eventFilters)void loadEvents(false,true,true);
},REFRESH_INTERVAL_MS);
// Homepage links can select a public map layer without changing the default
// for existing shared store URLs. Reject duplicate or unrecognized values.
const requestedView=new URL(location.href).searchParams.getAll('view');
if(!slug&&requestedView.length===1&&['all','events','shops'].includes(requestedView[0]))view.value=requestedView[0];
mapInit();syncView();
void refreshApplyLink();
