// External market information is read-only and separate from 2BL registration.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds=['today','week','month','nextMonth','custom'];
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<'2000-01-01'||v>'2099-12-31')return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;}
function https(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
const str=(v,n=240)=>typeof v==='string'?v.slice(0,n):'';
export function marketQuery({kind='month',from='',to='',recruiting=false,after=''}={}){
 if(!kinds.includes(kind)||typeof recruiting!=='boolean'||(after&&!uuid.test(after)))throw Error('請確認活動篩選');
 if(kind==='custom'&&(!date(from)||!date(to)||from>to))throw Error('請確認日期區間');
 const u=new URL('https://2bl-v7.ndiangrace.workers.dev/market-intel/public');
 u.search=new URLSearchParams({kind,recruiting:String(recruiting),limit:'30'});
 if(kind==='custom'){u.searchParams.set('from',from);u.searchParams.set('to',to);}
 if(after)u.searchParams.set('after',after);
 return u.href;
}
export function marketResult(result,after=''){
 if(typeof after!=='string'||(after&&!uuid.test(after)))throw Error('無效分頁游標');
 if(result?.ok!==true||!Array.isArray(result.rows)||result.rows.length>30||(result.next!=null&&!uuid.test(result.next)))throw Error('市集活動回傳格式不符');
 // Reject overlapping, reversed or skipped-cursor pages rather than silently merging them.
 let previous=after.toLowerCase();
 for(const row of result.rows){
  if(typeof row?.id!=='string'||!uuid.test(row.id)||row.id.toLowerCase()<=previous)throw Error('分頁順序不符');
  previous=row.id.toLowerCase();
 }
 if(result.next!=null&&(typeof result.next!=='string'||!result.rows.length||result.next.toLowerCase()!==previous))throw Error('分頁游標不符');
 const events=[];
 for(const r of result.rows){
  if(!r||!uuid.test(r.id)||r.resource_type!=='market_event'||r.origin!=='external_facebook'||!str(r.name)||!str(r.city)||!str(r.address)||!date(r.start_date)||!date(r.end_date)||r.start_date>r.end_date||!Number.isFinite(r.latitude)||!Number.isFinite(r.longitude)||r.latitude<20||r.latitude>27||r.longitude<117||r.longitude>125||!https(r.application_url)||!https(r.source_url))throw Error('市集活動資料不符');
  events.push({id:r.id,name:str(r.name,160),city:str(r.city,10),address:str(r.address),organizer:str(r.organizer,120),lat:r.latitude,lng:r.longitude,start:r.start_date,end:r.end_date,deadline:date(r.deadline)?r.deadline:null,recruitment:['open','closed','unknown'].includes(r.recruitment_status)?r.recruitment_status:'unknown',application:https(r.application_url),source:https(r.source_url),fee:str(r.fee,120),categories:Array.isArray(r.categories)?r.categories.slice(0,20).map(x=>str(x,60)).filter(Boolean):[]});
 }
 return {events,after:result.next||null};
}
