import {API,CITIES,TENANT,node,readData,safeURL} from './core.js';
import {KINDS,mapResult,queryUrl} from './public-map-client.mjs';
const $=id=>document.getElementById(id), city=$('city'),mode=$('mode'),goods=$('goods'),cards=$('cards'),message=$('message'),more=$('more');
let shops=[],after=null,loading=false,lf=null,markerLayer=null,markers=new Map(),motion=matchMedia('(prefers-reduced-motion: reduce)').matches;
function mapInit(){
 if(!window.L){$('map').textContent='地圖暫時無法載入，可從店家卡片開啟導航。';return;}
 lf=L.map('map',{scrollWheelZoom:false}).setView([23.75,120.95],7);
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer">OpenStreetMap</a>'}).addTo(lf);
 markerLayer=L.layerGroup().addTo(lf);
}
function link(txt,url,cls){const a=node('a',txt,cls);a.href=url;a.rel='noopener noreferrer';return a;}
for(const name of CITIES) city.add(new Option(name,name));
for(const [kind,label] of Object.entries(KINDS)) mode.add(new Option(label,kind));
const query=$('query'),slug=new URL(location.href).searchParams.get('shop')||'';
let activeRequest;
function render(){
  const showing=shops;
  cards.replaceChildren();markerLayer?.clearLayers();markers=new Map();const bounds=[];
  for(const shop of showing){
    const d=shop.details;const card=node('article',undefined,'card');const photo=node('div',undefined,'photos'), detail=node('div',undefined,'card-content');
    card.id='shop-'+shop.id;
    for(const url of d.photos.map(safeURL).filter(Boolean)){
      const img=node('img');img.alt=shop.name+'店面／展示照片';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.src=url;
      img.addEventListener('error',()=>{img.remove();if(!photo.children.length)photo.append(node('div','尚無店面照片'));},{once:true});photo.append(img);
    }
    if(!photo.children.length)photo.append(node('div','尚無店面照片'));
    detail.append(node('h3',shop.name),node('p',shop.city+'｜'+shop.address));
    if(d.hours)detail.append(node('p','營業時間：'+d.hours));if(d.modes.length)detail.append(node('p',d.modes.join(' ・ ')));
    if(d.intro)detail.append(node('p',d.intro));if(d.goods.length)detail.append(node('p','商品類別：'+d.goods.join('、')));
    if(d.offer)detail.append(node('p','團友優惠：'+d.offer,'notice'));
    const mapUrl='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(shop.lat+','+shop.lng);
    detail.append(link('導航',mapUrl,'action'));if(d.website)detail.append(link('店家網站',d.website));for(const x of d.applications)detail.append(link(x.label,x.url));
    card.append(photo,detail);cards.append(card);
    if(markerLayer){
      const pos=[shop.lat,shop.lng];
      if(!pos.every(Number.isFinite))continue;
      const marker=L.marker(pos,{title:shop.name,alt:shop.name,icon:L.divIcon({className:'map-target',iconSize:[19,19]})});
      marker.addTo(markerLayer).bindTooltip(node('span',shop.name)).on('click',()=>{
        marker.openTooltip();cards.scrollTo({left:card.offsetLeft-cards.offsetLeft,behavior:motion?'auto':'smooth'});
      });
      markers.set(shop.id,marker);bounds.push(pos);
    }
  }
  if(lf&&bounds.length)lf.fitBounds(bounds,{maxZoom:12,padding:[22,22],animate:false});
  message.textContent=showing.length?'顯示 '+showing.length+' 間店家'+(after?'（還有更多）':''):((city.value||mode.value||goods.value||query.value)&&!slug)?'目前篩選條件沒有符合的店家。':'目前尚無公開店家。';
}
async function load(append=false){
 if(append&&(loading||!after))return;
 activeRequest?.abort();const request=new AbortController();activeRequest=request;loading=true;more.disabled=true;message.textContent='載入聯盟店家…';
 const filters=slug?{slug}:{city:city.value,kind:mode.value,category:goods.value,q:query.value,after:append?after:''};
 try{
  const out=mapResult(await readData(queryUrl(filters),{signal:request.signal}));
  if(activeRequest!==request)return;
  shops=[...new Map([...(append?shops:[]),...out.shops].map(x=>[x.id,x])).values()];after=out.after;
  delete more.dataset.retry;more.hidden=!after;more.textContent='載入更多店家';render();
 }catch{
  if(activeRequest!==request)return;
  if(!append){shops=[];after=null;render();}
  message.textContent='目前無法讀取店家。';more.hidden=false;more.textContent='重新載入';more.dataset.retry='1';
 }finally{if(activeRequest===request){loading=false;more.disabled=false;}}
}
if(slug){document.querySelector('.filters').hidden=true;}
[city,mode].forEach(x=>x.addEventListener('change',()=>load()));
[goods,query].forEach(x=>x.addEventListener('keydown',event=>{if(event.key==='Enter')load();}));
$('filterGo').addEventListener('click',()=>load());
$('toggleMap').addEventListener('click',event=>{const el=event.currentTarget;const hide=!$('map').hidden;$('map').hidden=hide;el.textContent=hide?'顯示地圖':'只看店家列表';el.setAttribute('aria-pressed',String(hide));if(!hide)lf?.invalidateSize();});
more.addEventListener('click',()=>{if(more.dataset.retry){delete more.dataset.retry;load(Boolean(after));}else load(true);});mapInit();load();

readData(API+'/apply-config?'+new URLSearchParams({tenant:TENANT})).then(o=>{if(o.ready===true)$('applyLink').hidden=false;}).catch(()=>{});
