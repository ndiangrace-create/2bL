// Client side, no reliance on third-party script, no public URLs or external fonts.
// Input is the authorized immutable server response from agreementSigningAdminExport.
const html = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleLabel = Object.freeze({solo:'單人組',duo1:'雙人組選手 1',duo2:'雙人組選手 2','duo-1':'雙人組選手 1','duo-2':'雙人組選手 2',member:'報名本人',guardian:'法定代理人',participant:'參與者'});
const required=(v,n,max=200000)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error('簽署證明缺少有效欄位：'+n);return v;};
export const printCSS=`
@page{size:A4 portrait;margin:12mm 14mm 12mm}
*{box-sizing:border-box}
html{font-family:"Noto Sans CJK TC","Microsoft JhengHei","PingFang TC",sans-serif;color:#1d2023}
body{margin:0;font-size:10.5pt;line-height:1.3}
section.contract{break-before:page;page-break-before:always}
section.contract:first-child{break-before:auto;page-break-before:auto}
h1{margin:0 0 3mm;font-size:16pt;line-height:1.25;text-align:center;text-wrap:balance}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:1mm 4mm;border-top:1px solid #495463;border-bottom:1px solid #495463;padding:2mm 0;margin:0 0 3mm}
.meta span{overflow-wrap:anywhere}
.clause{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 1.9mm;widows:2;orphans:2;break-inside:auto}
.clauseTitle{font-weight:700;break-after:avoid;page-break-after:avoid}
.signatures{break-inside:avoid;page-break-inside:avoid;border:1px solid #596576;padding:3mm;margin-top:3mm}
.signatures h2{font-size:12pt;margin:0 0 2mm}
.signgrid{display:grid;grid-template-columns:1fr 1fr;gap:4mm}
.signbox{min-height:33mm;border:1px solid #a5aeb5;padding:2mm;overflow:hidden}
.signbox svg{display:block;width:100%;height:25mm}
.signbox .onsite{height:25mm;border-bottom:1px solid #888}
.verify{font:8pt/1.25 "Noto Sans CJK TC","Microsoft JhengHei",sans-serif;overflow-wrap:anywhere;margin:2mm 0 0}
@media screen{body{max-width:210mm;margin:4mm auto;padding:10mm;background:white}.contract{margin-bottom:10mm;border-bottom:2px dashed #888;padding-bottom:8mm}}
@media print{header{display:none}.contract{margin:0;padding:0}}
`;
function signatureSVG(s){
 if(s?.width!==600||s?.height!==200||!Array.isArray(s.strokes)||!s.strokes.length||s.strokes.length>100)throw Error('電子簽名無效');
 let pointCount=0;
 const paths=s.strokes.map(stroke=>{
  if(!Array.isArray(stroke)||!stroke.length)throw Error('電子簽名筆畫無效');
  pointCount+=stroke.length;if(pointCount>10000)throw Error('電子簽名太大');
  const coords=stroke.map(p=>{
   if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||p[0]<0||p[0]>600||p[1]<0||p[1]>200)throw Error('電子簽名座標無效');
   return p.map(x=>Number(x.toFixed(2))).join(' ');
  });
  const d=coords.length===1?'M '+coords[0]+' l .05 0':'M '+coords.join(' L ');
  return '<path d="'+d+'"/>';
 });
 return '<svg role="img" aria-label="已保存之電子手寫簽名" viewBox="0 0 600 200" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="#1d2023" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">'+paths.join('')+'</svg>';
}
function safeContract(r,sessionId){
 if(r?.sessionId!==sessionId||r?.mode!=='electronic'||r?.consentElectronic!==true)throw Error('資料不是該場已簽署電子合約');
 const id=required(r.id,'證明編號',180), registration=required(r.registrationId,'報名編號',180), signer=required(r.signer?.label,'簽署人',180);
 const title=required(r.agreement?.title,'合約名稱',500),content=required(r.agreement?.content,'合約全文'),version=required(r.agreement?.version,'合約版本',250);
 const revision=required(r.agreement?.revision,'合約修訂',250);
 const proof=required(r.proofDigest,'證明摘要',250);if(!/^[a-f0-9]{64}$/i.test(proof))throw Error('證明摘要格式無效');
 const time=Date.parse(required(r.createdAt,'簽署時間',80));if(!Number.isFinite(time))throw Error('簽署日期無效');
 const signed=new Intl.DateTimeFormat('zh-TW',{dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Taipei'}).format(new Date(time));
 const consent=required(r.consentText,'同意聲明',10000);
 const noticeTitle=required(r.agreement?.privacyDisclosure?.title,'個資告知名稱',500);
 const noticeContent=required(r.agreement?.privacyDisclosure?.content,'當時個資告知全文');
 const noticeVersion=required(r.agreement?.privacyDisclosure?.version,'個資告知版本',250);
 const role=roleLabel[r.role]||'參與者';
 // Preserve every character and paragraph break of the signed version, no assembling from latest template.
 let clauses=content.split(/(?:\r?\n){2,}/).filter(s=>s!==''&&!/^\r?\n$/.test(s)).map(p=>{const one=/^(?:[一二三四五六七八九十]+[、．.]|[0-9]{1,2}[｜.、])[^\n]{1,60}$/.test(p);return '<p class="clause'+(one?' clauseTitle':'')+'">'+html(p)+'</p>';}).join('');
 return '<section class="contract"><h1>'+html(title)+'</h1><div class="meta"><span>簽署人：'+html(signer)+'</span><span>身分：'+html(role)+'</span><span>報名編號：'+html(registration)+'</span><span>場次：'+html(sessionId)+'</span><span>合約版本：'+html(version)+'</span><span>簽署時間：'+html(signed)+'（台灣）</span></div>'+clauses+'<h2 class="clauseTitle">'+html(noticeTitle)+'（'+html(noticeVersion)+'）</h2><p class="clause privacy-notice">'+html(noticeContent)+'</p><div class="signatures"><h2>電子簽署紀錄</h2><p class="clause">已確認：'+html(consent)+'</p><div class="signgrid"><div class="signbox">電子手寫簽名（已簽署）'+signatureSVG(r.signature)+'</div><div class="signbox">簽署人已完成電子簽署。<br>現場到場核對及親簽另見活動簽到表。</div></div><p class="verify">紀錄編號：'+html(id)+'；版本修訂：'+html(revision)+'<br>簽署證明摘要（SHA-256）：'+html(proof)+'</p></div></section>';
}
export function buildCompactPrintHtml(records,sessionId){
 required(sessionId,'場次',180);
 if(!Array.isArray(records)||!records.length)throw Error('本場沒有已完成電子簽署的合約');
 if(records.length>1000)throw Error('一次最多列印1000份；請分批篩選。');
 const ids=new Set();const body=records.map(r=>{
 if(ids.has(r.id))throw Error('證明重複，未產出列印檔');ids.add(r.id);
 return safeContract(r,sessionId);
 }).join('');
 return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>已簽署合約列印</title><style>'+printCSS+'</style></head><body>'+body+'</body></html>';
}
// Fetch paginated records via already-authorized staff API. Never return partial batches.
export async function loadSignedBatch(api,tenant,sessionId,proofIds){
 required(tenant,'主辦',180);required(sessionId,'場次',180);
 const records=[],seen=new Set(),cursors=new Set();let cursor=null;
 do{
  let response=await api('agreementSigningAdminExport',{tenant,sessionId,cursor,limit:25,...(proofIds?{proofIds}:{})});
  if(response?.ok!==true||!Array.isArray(response.records)||response.records.length>25)throw Error('無法完整取得已簽署合約');
  for(const r of response.records){if(r.sessionId!==sessionId||r.mode!=='electronic'||r.consentElectronic!==true||seen.has(r.id))throw Error('簽署紀錄範圍或內容不一致');seen.add(r.id);records.push(r);}
  cursor=response.nextCursor??null;
  if(cursor!==null){if(typeof cursor!=='string'||!cursor||cursors.has(cursor))throw Error('分頁回傳異常');cursors.add(cursor);}
  if(records.length>1000||cursors.size>1000)throw Error('批次資料過多；請縮小範圍');
 }while(cursor!==null);
 if(proofIds&&new Set(proofIds).size!==records.length)throw Error('所選合約未全部取得或尚未完成簽署');
 return buildCompactPrintHtml(records,sessionId);
}
