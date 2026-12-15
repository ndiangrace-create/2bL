// Candidate projection of current 2BL sessions, not external inbox imports.
// Caller must read current server-side session and separately verified tenant location.
import {dateOnly,taipeiDay} from './event-contract.mjs';
const tenant='tuibile',statuses=new Set(['報名中','開放中']);
const cities=new Set('台北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 台中市 彰化縣 南投縣 嘉義市 嘉義縣 雲林縣 台南市 高雄市 屏東縣 宜蘭縣 花蓮縣 台東縣 澎湖縣 金門縣 連江縣'.split(' '));
const text=(v,n)=>typeof v==='string'&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():'';
const sid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
export function ownSessionDates(raw){
 let rows;try{rows=typeof raw==='string'?JSON.parse(raw):raw;}catch{return [];}
 if(!Array.isArray(rows)||!rows.length||rows.length>366)return [];
 const dates=[];
 for(const row of rows){
  const v=typeof row==='string'?row:row&&typeof row==='object'?(row.date||row.value||row.key):null;
  const d=dateOnly(v);if(!d)return [];
  dates.push(d);
 }
 return [...new Set(dates)].sort();
}
export function projectOwnSession({session:s,location:l,registrationOpen,now=new Date(),range=null,recruiting=false}={}){
 if(!s||!l||s.tenant_id!==tenant||l.tenant_id!==tenant||!sid(s.id)||l.session_id!==s.id||!statuses.has(s.status)||(s.force_cancel!==false&&s.force_cancel!=null))return null;
 if(l.verified!==true||l.enabled!==true||typeof s.venue!=='string'||!text(s.venue,240)||typeof s.region!=='string'||l.verified_venue!==s.venue||l.verified_region!==s.region)return null;
 const city=text(l.city,10).replaceAll('臺','台'),address=text(l.address,240),name=text(s.name,160);
 if(!cities.has(city)||!address||!name||!Number.isFinite(l.latitude)||!Number.isFinite(l.longitude)||l.latitude<20||l.latitude>27||l.longitude<117||l.longitude>125)return null;
 const all=ownSessionDates(s.dates_json),today=taipeiDay(now);
 if(range!==null&&(!Array.isArray(range)||range.length!==2||!dateOnly(range[0])||!dateOnly(range[1])||range[0]>range[1]))return null;
 // Non-consecutive sessions match actual dates rather than a continuous min/max interval.
 const dates=all.filter(d=>d>=today&&(!range||(d>=range[0]&&d<=range[1])));
 if(!dates.length||typeof recruiting!=='boolean'||(recruiting&&registrationOpen!==true))return null;
 return {id:s.id,resource_type:'own_market_session',origin:'2bl',name,organizer:text(s.organizer,120),city,address,venue:text(s.venue,240),dates,start_date:dates[0],end_date:dates.at(-1),latitude:l.latitude,longitude:l.longitude,recruitment_status:registrationOpen===true?'open':registrationOpen===false?'closed':'unknown',application_url:'https://2b-love.com/?page=session&ses='+encodeURIComponent(s.id)};
}
