/* Portable, no-net, no-dependency XLSX export using STORE-compressed OOXML ZIP entries. */
const TYPES = {solo:'幻日祭 Coser 全國賽單人組',duo:'幻日祭 Coser 全國賽雙人組',talent:'幻日祭達人秀',debut:'幻日祭亮相秀',photographer:'幻日祭官方攝影師'};
const STATUS = {pending:'待審',supplement:'待補件',accepted:'已錄取',rejected:'未錄取',cancelled:'已取消'};
const TYPES_CN = [['solo',TYPES.solo],['duo',TYPES.duo],['talent',TYPES.talent],['debut',TYPES.debut],['photographer',TYPES.photographer]];
const utf8 = new TextEncoder();
const xml = v => String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const prefix='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ss='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rs='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rel='http://schemas.openxmlformats.org/package/2006/relationships';
const scalar=v=>typeof v==='string' ? v.trim() : Number.isFinite(v) ? String(v) : '';
const numberOrBlank=v=>/^\d+$/.test(scalar(v))&&Number.isSafeInteger(Number(v))&&Number(v)>0?Number(v):'';
const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function timestamp(v){
  if(!v || (typeof v==='string'&&!/(Z|[-+]\d{2}:?\d{2})$/i.test(v)))return scalar(v);
  const date=new Date(v);return Number.isNaN(date.valueOf())? '':fmt.format(date);
}
function checkIn(e){
  const status=scalar(e.checkInStatus??e.checkinStatus).toLowerCase();
  if(e.status==='cancelled')return '已取消';
  if(e.checkedIn===true || e.isCheckedIn===true||e.checkedInAt||['checked-in','checked_in','checkedin','arrived','已報到'].includes(status))return '已報到';
  return e.status==='accepted'?'未報到':'未開放報到';
}
const crc = (()=>{const t=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c&1)?0xEDB88320^(c>>>1):c>>>1;t[i]=c>>>0;}return a=>{let c=0xFFFFFFFF;for(const b of a)c=t[(c^b)&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;};})();
const join = parts => {const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0)); let off=0;for(const p of parts){out.set(p,off);off+=p.length;}return out;};
function zip(files){
  const local=[], central=[];let offset=0,total=0;
  for(const [path,doc] of files){
    const n=utf8.encode(path), d=utf8.encode(doc), l=new Uint8Array(30), c=new Uint8Array(46);
    const L=new DataView(l.buffer), C=new DataView(c.buffer), hash=crc(d);
    L.setUint32(0,0x04034b50,true);L.setUint16(4,20,true);L.setUint16(6,0x800,true);L.setUint16(12,33,true);
    L.setUint32(14,hash,true);L.setUint32(18,d.length,true);L.setUint32(22,d.length,true);L.setUint16(26,n.length,true);
    C.setUint32(0,0x02014b50,true);C.setUint16(4,20,true);C.setUint16(6,20,true);C.setUint16(8,0x800,true);C.setUint16(14,33,true);
    C.setUint32(16,hash,true);C.setUint32(20,d.length,true);C.setUint32(24,d.length,true);C.setUint16(28,n.length,true);C.setUint32(42,offset,true);
    local.push(l,n,d);central.push(c,n);offset+=l.length+n.length+d.length;total+=c.length+n.length;
  }
  const e=new Uint8Array(22), E=new DataView(e.buffer);
  E.setUint32(0,0x06054b50,true);E.setUint16(8,files.length,true);E.setUint16(10,files.length,true);E.setUint32(12,total,true);E.setUint32(16,offset,true);
  return join([...local,...central,e]);
}
const styles=prefix+`<styleSheet xmlns="${ss}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF302A64"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
export function httpsPhotoLink(value){
 if(typeof value!=='string'||value.length>2048||!/^https:\/\//i.test(value)||/[\x00-\x20\x7f\\]/.test(value))return '';
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&url.hostname?url.href:'';}catch{return '';}
}
const headers=['序號','報名編號','公開／參賽名稱','報名項目','審核狀態','報名時間（台灣）','上台順序','報到狀態','演出摘要'];
const widths=[8,20,25,24,15,25,12,16,43];
function worksheet(entries, onsite, withCounts=false, kind=null) {
  const rows=entries.map((e,i)=>{
    const display=scalar(e.displayName??e.participantDisplay??e.publicName??e.publicDisplayName)||scalar(e.contact?.nickname)||(onsite?'':scalar(e.contact?.name));
    const when=timestamp(e.registeredAt??e.submittedAt??e.createdAt??e.registrationTimestamp??e.timestamp);
    return [numberOrBlank(e.sequence) || i+1,scalar(e.receipt),display,TYPES[e.kind],STATUS[e.status]??'未設定',when,numberOrBlank(e.stageOrder??e.stage_order),checkIn(e),scalar(onsite?(e.onsiteSummary??e.summary):e.summary),...(!onsite?[httpsPhotoLink(e.externalPhotoUrl),e.kind==='photographer'&&Array.isArray(e.availability)?e.availability.filter(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)).join('、'):'',e.kind==='photographer'?scalar(e.experience):'', ['solo','duo'].includes(e.kind)&&Number.isSafeInteger(e.contestFeeTwd)&&e.contestFeeTwd>=0&&e.contestFeeTwd<=1000000?e.contestFeeTwd:'']:[])];
  });
  const summary=withCounts?[[],['送件份數',new Set(entries.map(e=>scalar(e.receipt)).filter(Boolean)).size],['申請項數',entries.length],['錄取項數',entries.filter(e=>e.status==='accepted').length]]:[];
  if(!onsite&&kind==='photographer')return rawWorksheet(
    [headers[0],headers[1],headers[2],headers[4],headers[5],'可出勤日期','攝影經歷','攝影作品集連結'],
    [8,34,23,13,23,28,44,44],rows.map(r=>[r[0],r[1],r[2],r[4],r[5],r[10],r[11],r[9]]));
  if(!onsite&&['solo','duo'].includes(kind))return rawWorksheet(
    [headers[0],headers[1],headers[2],headers[4],headers[5],headers[6],headers[7],headers[8],'出角照片連結','報名費（元，非實收）'],
    [8,34,23,13,23,12,14,43,43,23],rows.map(r=>[...r.slice(0,3),...r.slice(4,10),r[12]]));
  if(!onsite&&kind)return rawWorksheet(
    [headers[0],headers[1],headers[2],headers[4],headers[5],headers[6],headers[7],headers[8],'出角照片連結'],
    [8,34,23,13,23,12,14,43,43],rows.map(r=>[...r.slice(0,3),...r.slice(4,10)]));
  return rawWorksheet(onsite?headers:[...headers,'出角照片／攝影作品集連結','可出勤日期','攝影經歷','報名費（元，非實收）'],onsite?widths:[...widths,52,27,45,23],rows,summary);
}
function rawWorksheet(headers,widths,rows,summary=[]){
  const end=String.fromCharCode(64+headers.length)+(rows.length+1);
  const dimension=String.fromCharCode(64+headers.length)+(rows.length+summary.length+1);
  const rendered=[headers,...rows,...summary].map((row,r)=>`<row r="${r+1}"${r?'':' ht="28" customHeight="1"'}>${row.map((v,c)=>{
    const coord=String.fromCharCode(65+c)+(r+1), s=r?2:1;
    return typeof v==='number' ? `<c r="${coord}" s="${s}" t="n"><v>${v}</v></c>` : `<c r="${coord}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(String(v).slice(0,16000))}</t></is></c>`;
  }).join('')}</row>`).join('');
  return prefix+`<worksheet xmlns="${ss}"><dimension ref="A1:${dimension}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rendered}</sheetData><autoFilter ref="A1:${end}"/></worksheet>`;
}
function byStage(a,b){
  const A=numberOrBlank(a.stageOrder??a.stage_order)||Infinity,B=numberOrBlank(b.stageOrder??b.stage_order)||Infinity;
  if(A!==B)return A-B;
  return byRegistration(a,b);
}
function byRegistration(a,b){
  const A=numberOrBlank(a.sequence)||Infinity,B=numberOrBlank(b.sequence)||Infinity;
  if(A!==B)return A-B;
  return scalar(a.receipt).localeCompare(scalar(b.receipt),'zh-TW',{numeric:true});
}
export function buildCoserWorkbook(entries, {kind='all', onsite=false}={}){
  if(kind!=='all'&&!Object.hasOwn(TYPES,kind))throw new TypeError('未支援的項目');
  const clean=(Array.isArray(entries)?entries:[]).filter(e=>e&&Object.hasOwn(TYPES,e.kind)&&(!onsite||e.kind!=='photographer'&&e.status==='accepted'));
  const scoped=kind==='all'?clean:clean.filter(e=>e.kind===kind);
  if(kind==='all'&&!onsite){
    const count=rows=>Object.keys(STATUS).map(status=>rows.filter(e=>e.status===status).length);
    const overview=TYPES_CN.map(([k,title])=>{
      const matches=scoped.filter(e=>e.kind===k);
      return [title,matches.length,...count(matches)];
    });
    const totals=['合計（報名項數）',scoped.length,...count(scoped)];
    const distinct=new Set(scoped.map(e=>scalar(e.receipt)).filter(Boolean)).size;
    return pack([['總覽',rawWorksheet(['項目','報名項數',...Object.values(STATUS)],[28,13,13,13,13,13,13],[...overview,totals],[[],['不重複收件份數',distinct]])],
      ...TYPES_CN.map(([k,title])=>[title,worksheet(scoped.filter(e=>e.kind===k).sort(byRegistration),false,false,k)])]);
  }
  const sheets=kind==='all'?[['總表',scoped],...TYPES_CN.filter(([k])=>!onsite||k!=='photographer').map(([k,title])=>[title,scoped.filter(e=>e.kind===k)])]:[[TYPES[kind],scoped]];
  return pack(sheets.map(([title,list])=>[title,worksheet(onsite?[...list].sort(byStage):list,onsite,title==='總表',kind)]));
}
function pack(sheets){
  const files=[
    ['[Content_Types].xml',prefix+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels',prefix+`<Relationships xmlns="${rel}"><Relationship Id="rId1" Type="${rs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml',prefix+`<workbook xmlns="${ss}" xmlns:r="${rs}"><bookViews><workbookView/></bookViews><sheets>${sheets.map(([name],i)=>`<sheet name="${xml(name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels',prefix+`<Relationships xmlns="${rel}">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rs}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="styles" Type="${rs}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml',styles],
    ...sheets.map(([_,bytes],i)=>[`xl/worksheets/sheet${i+1}.xml`,bytes])
  ];
  return zip(files);
}
export function downloadCoserWorkbook(entries, options={}){
  const b=buildCoserWorkbook(entries,options), key=options.kind??'all';
  const filename='幻日祭 Coser｜'+(options.onsite?'現場報到':'審核名單')+'｜'+(key==='all'?'全部項目':TYPES[key])+'.xlsx';
  const url=URL.createObjectURL(new Blob([b],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  return filename;
}


