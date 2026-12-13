export const TENANT='tuibile';
export const CITIES='臺北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 臺中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣 臺南市 高雄市 屏東縣 宜蘭縣 花蓮縣 臺東縣 澎湖縣 金門縣 連江縣'.split(' ');
export const MODES='寄賣 格位出租 品牌進駐 快閃 手作課程 異業合作'.split(' ');
export const STATUSES={pending:'待審核',in_discussion:'洽談中',active:'合作中・公開',paused:'暫停・下架'};
export const API='https://2bl-v7.ndiangrace.workers.dev/friendly-shops';
export function node(tag,txt,cls){const n=document.createElement(tag); if(txt!==undefined)n.textContent=txt;if(cls)n.className=cls;return n;}
export function safeURL(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
export const split=x=>String(x||'').split(/[；;｜|、\n]/).map(x=>x.trim()).filter(Boolean);
export async function readData(url, options={}){
 const res=await fetch(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',...options});
 const data=await res.json().catch(()=>({}));
 if(!res.ok||data.error)throw Error(data.error||'連線失敗，請稍後重試。');
 return data;
}
