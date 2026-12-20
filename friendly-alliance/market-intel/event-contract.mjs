// External information only: no registration, payment, or organizer account.
export function dateOnly(s) {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)||s<'2000-01-01'||s>'2099-12-31')return null;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s?s:null;
}
export const taipeiDay=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
function add(s,n){const d=new Date(s+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function month(s){const a=s.slice(0,7)+'-01',d=new Date(a+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);return [a,add(d.toISOString().slice(0,10),-1)];}
export function eventRange(kind,now=new Date(),from,to){
  const today=taipeiDay(now);
  if(kind==='today')return [today,today];
  if(kind==='week'){const start=add(today,-((new Date(today+'T00:00:00Z').getUTCDay()+6)%7));return [start,add(start,6)];}
  if(kind==='month')return month(today);
  if(kind==='nextMonth')return month(add(month(today)[1],1));
  if(kind==='custom'&&dateOnly(from)&&dateOnly(to)&&from<=to)return [from,to];
  throw Error('invalid date range');
}
const clean=(v,max)=>typeof v==='string'&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():'';
function link(s){if(typeof s!=='string'||s.length>2048||/[\u0000-\u0020\u007f]/.test(s))return null;try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function thread(s){const v=link(s);if(!v)return null;const u=new URL(v);return ['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname)&&!u.port&&/^\/groups\/[^/]+\/(?:posts|permalink)\/[^/]+\/?$/.test(u.pathname)?u.href:null;}
const identity=v=>v.normalize('NFKC').toLowerCase().replaceAll('臺','台').replace(/[\s\p{P}]+/gu,'');
export const eventKey=r=>JSON.stringify([identity(r.name),r.start_date,r.end_date,identity(r.city),identity(r.address)]);
const cities='台北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 台中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣 台南市 高雄市 屏東縣 宜蘭縣 花蓮縣 台東縣 澎湖縣 金門縣 連江縣'.split(' ');
export function splitPastedMonth(source){
 const bytes=s=>new TextEncoder().encode(s).length;
 if(typeof source!=='string'||!source.trim()||source.length>40000||bytes(source)>40000)throw Error('batch limit');
 // Only split on a literal empty line before a nonempty line. Keep every
 // character, including additional line breaks and whitespace.
 const parts=source.split(/\n\n(?=[^\n]*\S)/);
 if(parts.some(p=>!p.trim()||bytes(p)>12000))throw Error('segment limit');
 const groups=[];
 for(const p of parts){
  const last=groups.at(-1);
  if(last&&bytes(last.join('\n\n'))+2+bytes(p)<=12000)last.push(p);
  else groups.push([p]);
 }
 if(groups.length>4)throw Error('segment count');
 // Prefer separate passages for the manual fallback when capacity permits.
 while(groups.length<Math.min(4,parts.length)){
  const i=groups.findIndex(g=>g.length>1);
  if(i<0)break;
  const tail=groups[i].pop();
  groups.splice(i+1,0,[tail]);
 }
 const chunks=groups.map(g=>g.join('\n\n'));
 if(chunks.join('\n\n')!==source)throw Error('source changed');
 return chunks;
}
export function planPastedMonth(source){
 const bytes=s=>new TextEncoder().encode(s).length;
 if(typeof source!=='string'||!source.trim()||source.length>240000||bytes(source)>240000)throw Error('month limit');
 const parts=source.split(/\n\n(?=[^\n]*\S)/);
 const chunks=[];let chunk='',size=0;
 for(const p of parts){
  const n=bytes(p);
  if(!p.trim()||n>12000)throw Error('segment limit');
  if(chunk&&size+2+n>12000){chunks.push(chunk);chunk='';size=0;}
  if(chunk){chunk+='\n\n';size+=2;}
  chunk+=p;size+=n;
 }
 if(chunk)chunks.push(chunk);
 const batches=[];let current=[],total=0;
 for(const c of chunks){
  const n=bytes(c);
  if(current.length===4||total+(current.length?2:0)+n>40000){batches.push(current);current=[];total=0;}
  total+=(current.length?2:0)+n;current.push(c);
 }
 if(current.length)batches.push(current);
 if(batches.flat().join('\n\n')!==source)throw Error('source changed');
 return batches;
}
// Deterministic local fallback. No guessed dates, locations, links or auto-approval.
export function manualDrafts(chunks){
 const labels=new Map([['活動名稱','name'],['市集名稱','name'],['主辦單位','organizer'],['縣市','city'],['地址','address'],['活動地址','address'],['開始日期','start_date'],['結束日期','end_date'],['招募截止','deadline'],['原報名網址','application_url'],['報名網址','application_url'],['費用','fee'],['攤位費','fee'],['類別','categories']]);
 const field=line=>{const m=/^\s*(?:[-•]\s*)?([^：:\r\n]+)[：:]\s*(.*?)\s*$/.exec(line);return m&&labels.has(m[1].trim())?[labels.get(m[1].trim()),m[2]]:null;};
 const rows=[];
 for(const chunk of chunks){
  if(typeof chunk!=='string'||!chunk.trim())continue;
  const lines=chunk.trim().split(/(?<=\n)/);
  const starts=lines.map((line,i)=>field(line.replace(/\r?\n$/,''))?.[0]==='name'?i:-1).filter(i=>i>=0);
  // Keep all leading material. With unclear multi-event boundaries do not mix fields.
  const uncertain=starts.length>1&&starts[0]!==0;
  const blocks=starts[0]===0?starts.map((start,i)=>lines.slice(start,starts[i+1]??lines.length).join('').trim()):[chunk.trim()];
  for(const block of blocks){
   if(rows.length>=100)throw Error('too many manual drafts');
   const row={evidence:block.length<=4000?block:''};
   if(uncertain){rows.push(row);continue;}
   const values=new Map(),ambiguous=new Set();
   for(const line of block.split(/\r?\n/)){
    const pair=field(line);if(!pair)continue;
    const [key,value]=pair;if(values.has(key)&&values.get(key)!==value)ambiguous.add(key);values.set(key,value);
   }
   for(const [key,value] of values){
    if(!value||ambiguous.has(key))continue;
    if(['start_date','end_date','deadline'].includes(key)){
     const m=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
     const date=m&&dateOnly(m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'));
     if(date)row[key]=date;
    }else if(key==='application_url'){
     if(link(value))row[key]=value;
    }else if(key==='city'){
     if(cities.includes(value.replaceAll('臺','台')))row[key]=value.replaceAll('臺','台');
    }else if(key==='categories'){
     const categories=value.split(/[,，、]/).map(v=>clean(v,60)).filter(Boolean);
     if(categories.length<=20)row[key]=[...new Set(categories)];
    }else{
     const v=clean(value,{name:160,organizer:120,address:240,fee:120}[key]);
     if(v)row[key]=v;
    }
   }
   rows.push(row);
  }
 }
 return rows;
}
export function previewBatch(input,existingKeys=[]){
  if(!input||!Array.isArray(input.events)||!input.events.length||input.events.length>100||typeof input.source_text!=='string'||input.source_text.length>200000||!input.source_text.trim()||!['original','ai_summary'].includes(input.source_kind)||typeof input.thread_month!=='string'||!dateOnly(input.thread_month+'-01')||!thread(input.thread_url))throw Error('invalid batch');
  const seen=new Set(existingKeys),rows=[];
  for(const item of input.events){
    const e=item&&typeof item==='object'?item:{};
    const name=clean(e.name,160),organizer=clean(e.organizer,120),city=clean(e.city,10).replaceAll('臺','台'),address=clean(e.address,240),start=dateOnly(e.start_date),end=dateOnly(e.end_date),deadline=dateOnly(e.deadline),application=link(e.application_url),evidence=typeof e.evidence==='string'&&e.evidence.length<=4000?e.evidence.trim():'';
    const issues=[];
    if(!name||!organizer||!address||!cities.includes(city))issues.push('missing_identity_or_location');
    if(!start||!end||end<start)issues.push('invalid_event_dates');
    if(start&&end&&(start.slice(0,7)!==end.slice(0,7)||start.slice(0,7)!==input.thread_month))issues.push('month_confirmation');
    if((e.deadline!=null&&e.deadline!==''&&!deadline)||(deadline&&end&&deadline>end))issues.push('deadline_confirmation');
    if(!application)issues.push('application_url_confirmation');
    if(!evidence||!input.source_text.includes(evidence))issues.push('evidence_missing');
    if(input.source_kind==='ai_summary')issues.push('verify_original_comment');
    const source=thread(input.thread_url),comment=thread(e.comment_url);
    const canonical=v=>new URL(v).pathname.replace(/\/$/,'').replace('/permalink/','/posts/');
    const same=comment&&canonical(comment)===canonical(source);
    if(e.comment_url&&!same)issues.push('comment_thread_mismatch');
    const categories=Array.isArray(e.categories)?[...new Set(e.categories.slice(0,20).map(v=>clean(v,60)).filter(Boolean))]:[];
    const record={tenant_id:'tuibile',origin:'external_facebook',name,organizer,city,address,start_date:start,end_date:end,deadline,application_url:application,categories,fee:clean(e.fee,120),source_url:same?comment:source,source_kind:input.source_kind,evidence,status:'pending'};
    const key=eventKey(record);if(seen.has(key))issues.push('possible_duplicate');seen.add(key);
    rows.push({record,key,issues});
  }
  return rows;
}
// Only persisted, reviewed records may reach the public map. Never trust AI flags.
export function publicEvent(row,now=new Date(),range=null,recruiting=false){
  const today=taipeiDay(now);
  if(!row||row.tenant_id!=='tuibile'||row.origin!=='external_facebook'||row.status!=='active'||row.public_consent!==true||row.location_verified!==true||row.source_verified!==true||row.application_verified_url!==row.application_url)return null;
  const start=dateOnly(row.start_date),end=dateOnly(row.end_date),deadline=dateOnly(row.deadline);
  if(!start||!end||end<start||end<today||!Number.isFinite(row.latitude)||!Number.isFinite(row.longitude)||row.latitude<20||row.latitude>27||row.longitude<117||row.longitude>125)return null;
  if(range&&(!Array.isArray(range)||range.length!==2||!dateOnly(range[0])||!dateOnly(range[1])||range[0]>range[1]||start>range[1]||end<range[0]))return null;
  const source=thread(row.source_url),application=link(row.application_url);
  if(!source||!application||!clean(row.name,160)||!clean(row.organizer,120)||!clean(row.address,240)||!cities.includes(row.city)||!clean(row.id,120))return null;
  const recruitment=row.recruitment_status==='open'&&deadline&&deadline>=today?'open':row.recruitment_status==='closed'||(deadline&&deadline<today)?'closed':'unknown';
  if(recruiting&&recruitment!=='open')return null;
  return {id:row.id,resource_type:'market_event',origin:row.origin,name:row.name,organizer:row.organizer,city:row.city,address:row.address,start_date:start,end_date:end,deadline,recruitment_status:recruitment,latitude:row.latitude,longitude:row.longitude,application_url:application,source_url:source,categories:Array.isArray(row.categories)?row.categories.slice(0,20).map(v=>clean(v,60)).filter(Boolean):[],fee:clean(row.fee,120)};
}
