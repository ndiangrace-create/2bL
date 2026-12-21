// P0 candidate: Facebook reads public session metadata without incrementing short-link hits.
// Support current frontend /s/session/SES_... links; preserve legacy short links.
const origin='https://2b-love.com';
const tenant='tuibile';
const publicStatus=new Set(['報名中','開放中']);
const bot=/\b(?:facebookexternalhit|facebot|facebookcatalog|meta-externalagent|meta-externalfetcher)\b/i;
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function plain(v,max){
 if(typeof v!=='string')return '';
 return Array.from(v.replace(/<[^>]*>/g,' ').replace(/[\u0000-\u001f\u007f\s]+/g,' ').trim()).slice(0,max).join('');
}
function imageUrl(v){
 if(typeof v!=='string'||v.length>2048||/[\u0000-\u0020\u007f]/.test(v))return '';
 try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.port===''?u.href:'';}catch{return '';}
}
function dateText(raw){
 try{const rows=typeof raw==='string'?JSON.parse(raw):raw;if(!Array.isArray(rows))return '';
 return rows.slice(0,8).map(d=>plain(typeof d==='string'?d:d?.date||d?.value||d?.label,40)).filter(Boolean).join('、');
 }catch{return '';}
}
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store, max-age=0','Vary':'User-Agent','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'"};
function reply(request,status,html){
 return new Response(request.method==='HEAD'?null:html,{status,headers});
}
function error(request,status){
 return reply(request,status,'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>場次暫時無法預覽</title></html>');
}
export async function handleSessionShareOg({request,env,dbGet}){
 const u=new URL(request.url),match=u.pathname.match(/^\/s\/([a-z0-9]{4,16})$/i),direct=u.pathname.match(/^\/s\/session\/(SES_[a-z0-9_-]{1,90})$/i);
 if(u.origin!==origin||(!match&&!direct)||!['GET','HEAD'].includes(request.method))return null;
 const code=match?.[1].toLowerCase(),canonical=direct?origin+'/s/session/'+encodeURIComponent(direct[1]):origin+'/s/'+code;
 if(!bot.test(request.headers.get('User-Agent')||'')){
  if(!direct)return null;
  // A previous tenant in sessionStorage can override the default on the front page.
  return new Response(null,{status:302,headers:{Location:origin+'/?tenant='+tenant+'&page=session&ses='+encodeURIComponent(direct[1]),'Cache-Control':'private, no-store, max-age=0',Vary:'User-Agent','Referrer-Policy':'no-referrer'}});
 }
 try{
  let sid=direct?.[1];
  if(!sid){
   const links=await dbGet(env,'short_links','tenant_id=eq.'+tenant+'&code=eq.'+code+'&select=tenant_id,session_id&limit=2');
   if(!Array.isArray(links)||links.length!==1||links[0].tenant_id!==tenant||typeof links[0].session_id!=='string'||!links[0].session_id)return error(request,404);
   sid=links[0].session_id;
  }
  const rows=await dbGet(env,'sessions','tenant_id=eq.'+tenant+'&id=eq.'+encodeURIComponent(sid)+'&status=in.(報名中,開放中)&select=id,tenant_id,name,status,force_cancel,dates_json,venue,description,cover_url&limit=2');
  if(!Array.isArray(rows)||rows.length!==1)return error(request,404);
  const s=rows[0];
  if(s.id!==sid||s.tenant_id!==tenant||!publicStatus.has(s.status)||s.force_cancel!==false&&s.force_cancel!=null)return error(request,404);
  const title=plain(s.name,120);
  if(!title)return error(request,404);
  const description=plain([dateText(s.dates_json),plain(s.venue,100),plain(s.description,220)].filter(Boolean).join('｜'),300)||title;
  const image=imageUrl(s.cover_url);
  const target=origin+'/?tenant='+tenant+'&page=session&ses='+encodeURIComponent(sid);
  const meta=(name,value)=>'<meta property="'+name+'" content="'+escape(value)+'">';
  const html='<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+escape(title)+'</title><link rel="canonical" href="'+escape(canonical)+'">'+meta('og:type','website')+meta('og:title',title)+meta('og:description',description)+meta('og:url',canonical)+(image?meta('og:image',image)+meta('og:image:secure_url',image):'')+'</head><body><a href="'+escape(target)+'">'+escape(title)+'</a></body></html>';
  return reply(request,200,html);
 }catch{return error(request,503);}
}
