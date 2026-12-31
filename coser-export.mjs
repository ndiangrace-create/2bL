/* Portable, no-net, no-dependency XLSX export using STORE-compressed OOXML ZIP entries. */
const TYPES = {solo:'幻日祭 Coser 全國賽單人組',duo:'幻日祭 Coser 全國賽雙人組',talent:'幻日祭達人秀',debut:'幻日祭亮相秀',photographer:'攝影參加登記'};
const STATUS = {pending:'待審',supplement:'待補件',accepted:'已錄取',rejected:'未錄取',cancelled:'已取消'};
const photoAttendance=e=>e?.kind==='photographer'&&e.photographerRegistrationMode==='attendance-registration';
const typeLabel=e=>e.kind==='photographer'?(photoAttendance(e)?'攝影參加登記':'攝影歷史紀錄'):TYPES[e.kind];
function photoAttendanceSummary(entries){
 const active=entries.filter(e=>photoAttendance(e)&&['pending','supplement','accepted'].includes(e.status)&&e.submissionPending!==true&&e.agreementSigningPending!==true&&!['awaiting-signatures','awaiting-paper-review'].includes(e.submissionState)&&Array.isArray(e.availability)&&e.availability.length>0&&e.availability.every(d=>['2027-03-13','2027-03-14'].includes(d)));
 const count=rows=>new Set(rows.map(e=>e.receipt)).size;
 return [['攝影參加登記（整場不重複）',count(active)],['攝影參加登記 3/13',count(active.filter(e=>e.availability.includes('2027-03-13')))],['攝影參加登記 3/14',count(active.filter(e=>e.availability.includes('2027-03-14')))],['攝影歷史紀錄（不列入登記統計）',entries.filter(e=>e.kind==='photographer'&&!photoAttendance(e)).length]];
}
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
    return [numberOrBlank(e.sequence) || i+1,scalar(e.receipt),display,typeLabel(e),STATUS[e.status]??'未設定',when,numberOrBlank(e.stageOrder??e.stage_order),checkIn(e),scalar(onsite?(e.onsiteSummary??e.summary):e.summary),...(!onsite?[photoAttendance(e)?'':httpsPhotoLink(e.externalPhotoUrl),e.kind==='photographer'&&Array.isArray(e.availability)?e.availability.filter(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)).join('、'):'',e.kind==='photographer'&&!photoAttendance(e)?scalar(e.experience):'', ['solo','duo'].includes(e.kind)&&Number.isSafeInteger(e.contestFeeTwd)&&e.contestFeeTwd>=0&&e.contestFeeTwd<=1000000?e.contestFeeTwd:'']:[])];
  });
  const summary=withCounts?[[],['送件份數',new Set(entries.map(e=>scalar(e.receipt)).filter(Boolean)).size],['申請項數',entries.length],['錄取項數',entries.filter(e=>e.status==='accepted').length]]:[];
  if(!onsite&&kind==='photographer')return rawWorksheet(
    [headers[0],headers[1],headers[2],headers[3],headers[4],headers[5],'預計參加日期','攝影歷史資料','攝影歷史附件連結'],
    [8,34,23,24,13,23,28,44,44],rows.map(r=>[r[0],r[1],r[2],r[3],r[4],r[5],r[10],r[11],r[9]]),photoAttendanceSummary(entries));
  if(!onsite&&['solo','duo'].includes(kind))return rawWorksheet(
    [headers[0],headers[1],headers[2],headers[4],headers[5],headers[6],headers[7],headers[8],'出角照片連結','報名費（元，非實收）'],
    [8,34,23,13,23,12,14,43,43,23],rows.map(r=>[...r.slice(0,3),...r.slice(4,10),r[12]]));
  if(!onsite&&kind)return rawWorksheet(
    [headers[0],headers[1],headers[2],headers[4],headers[5],headers[6],headers[7],headers[8],'出角照片連結'],
    [8,34,23,13,23,12,14,43,43],rows.map(r=>[...r.slice(0,3),...r.slice(4,10)]));
  return rawWorksheet(onsite?headers:[...headers,'出角照片／攝影歷史附件連結','預計參加日期','攝影歷史資料','報名費（元，非實收）'],onsite?widths:[...widths,52,27,45,23],rows,summary);
}
function columnName(n){let out="";while(n>0){n--;out=String.fromCharCode(65+n%26)+out;n=Math.floor(n/26);}return out;}
function rawWorksheet(headers,widths,rows,summary=[]){
  const end=columnName(headers.length)+(rows.length+1);
  const dimension=columnName(headers.length)+(rows.length+summary.length+1);
  const rendered=[headers,...rows,...summary].map((row,r)=>`<row r="${r+1}"${r?'':' ht="28" customHeight="1"'}>${row.map((v,c)=>{
    const coord=columnName(c+1)+(r+1), s=r?2:1;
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
    return pack([['總覽',rawWorksheet(['項目','報名項數',...Object.values(STATUS)],[28,13,13,13,13,13,13],[...overview,totals],[[],['不重複收件份數',distinct],...photoAttendanceSummary(scoped)])],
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



// Owner-only detailed export. The server must first attest a complete snapshot;
// never silently use the redacted roster as "full registration data".
const CONTEST_EXPORT_DATES=new Set(['2027-03-13','2027-03-14']);
function validExportAvailability(v){return Array.isArray(v)&&v.length>0&&v.length<=CONTEST_EXPORT_DATES.size&&new Set(v).size===v.length&&v.every(d=>CONTEST_EXPORT_DATES.has(d));}
const exportAvailability=e=>validExportAvailability(e.availability)?e.availability.join('、'):'';
const exportAssignedDate=e=>e.kind==='photographer'?'不適用（攝影登記）':CONTEST_EXPORT_DATES.has(e.assignedDate)?e.assignedDate:'';
// Prospective representative-only duo rows must carry authoritative server consent.
// They have one full representative identity and five explicitly supplied teammate fields; no synthetic teammate identity.
const DUO_REP_CONSENT_VERSION='duo-representative-v3-20261231';
function verifiedDuoRepresentative(e){
 const c=e?.duoRepresentativeConsent;
 return e?.kind==='duo'&&['complete','legacy_partial'].includes(e?.dataState)&&c&&typeof c==='object'&&!Array.isArray(c)&&c.accepted===true&&c.version===DUO_REP_CONSENT_VERSION&&typeof c.acceptedAt==='string'&&/(?:Z|[-+]\d{2}:?\d{2})$/i.test(c.acceptedAt)&&Number.isFinite(Date.parse(c.acceptedAt))&&typeof c.guardianPaperRequired==='boolean';
}
const duoRepMode=e=>verifiedDuoRepresentative(e)?'代表人先報名（隊友基本資料代填）':e.dataState==='legacy_partial'?'舊件部分資料未提供':'兩位選手報名（原流程）';
const duoRepEvidence=e=>verifiedDuoRepresentative(e)?e.duoRepresentativeConsent:null;
function validDuoTeammate(t){
 return !!t&&typeof t==='object'&&!Array.isArray(t)&&Object.keys(t).sort().join(',')==='age,character,email,name,phone'&&typeof t.name==='string'&&!!t.name.trim()&&typeof t.character==='string'&&!!t.character.trim()&&typeof t.phone==='string'&&!!t.phone.trim()&&typeof t.email==='string'&&/^\S+@\S+\.\S+$/.test(t.email.trim())&&((typeof t.age==='number'&&Number.isSafeInteger(t.age))||(typeof t.age==='string'&&/^\d{1,3}$/.test(t.age.trim())))&&Number(t.age)>=1&&Number(t.age)<=120;
}
const detailBase=[
 ['報名編號',e=>scalar(e.receipt),34],['報名項目',e=>typeLabel(e),26],
 ['審核狀態',e=>e.submissionPending===true?'待簽署／未正式送出':STATUS[e.status],24],['報名時間（台灣）',e=>timestamp(e.registeredAt),24],
 ['可配合日期（報名意願）',exportAvailability,28],['主辦安排日期',exportAssignedDate,23],
 ['上台順序',e=>numberOrBlank(e.stageOrder),12],['報到狀態',e=>checkIn(e),15],
 ['收件報名費（非實收）',e=>['solo','duo'].includes(e.kind)&&Number.isSafeInteger(e.contestFeeTwd)?e.contestFeeTwd:'',20],
 ['聯絡人姓名',e=>scalar(e.contact.name),22],['聯絡人暱稱',e=>scalar(e.contact.nickname),23],
 ['聯絡手機',e=>scalar(e.contact.phone),19],['聯絡Email',e=>scalar(e.contact.email),34],
 ['合約版本',e=>scalar(e.agreementVersion),20],
 ['原報名摘要',e=>scalar(e.summary),38],
 ['聯絡資料來源',e=>scalar(e.contactSource),32],
 ['資料來源狀態',e=>verifiedDuoRepresentative(e)?(e.dataState==='legacy_partial'?'隊友基本資料已提供；其他欄位有缺漏':'完整（代表人先報名，隊友基本資料已提供）'):e.dataState==='legacy_partial'?'舊件部分資料未提供':'完整',24],
 ['缺項原因',e=>Array.isArray(e.missing)?e.missing.filter(x=>typeof x==='string').join('；'):'',55]
];
const playerFields=[['姓名','name',22],['暱稱','alias',22],['出生日期','birth',19],['手機','mobile',19],['Email','email',34],['作品名稱','work',30],['角色名稱','character',28],['公開稱呼','publicAs',16]];
const playerColumns=i=>playerFields.map(([label,key,w])=>['選手'+i+label,e=>{
 if(i===2&&verifiedDuoRepresentative(e)){
  const keyMap={name:'name',character:'character',mobile:'phone',email:'email'};
  return keyMap[key]?scalar(e.data.teammate?.[keyMap[key]]):'';
 }
 const v=e.data.players?.[i-1]?.[key];return key==='publicAs'?({alias:'暱稱',name:'姓名'}[v]||scalar(v)):scalar(v);
},w]);
const field=(label,key,w=32,transform=scalar)=>[label,e=>transform(e.data[key]),w];
const enumLabel=labels=>v=>labels[v]||scalar(v);
const duoCols=[
 ['雙人組報名方式',duoRepMode,36],
 ['隊友資料狀態',e=>verifiedDuoRepresentative(e)?'姓名、角色、年齡、手機、Email由代表人代填；未收隊友出生日期或第二人電子簽名':e.dataState==='legacy_partial'?'舊件部分資料未提供':'兩位選手資料已提供',55],
 ['選手2年齡（代表人代填）',e=>verifiedDuoRepresentative(e)&&validDuoTeammate(e.data.teammate)?Number(e.data.teammate.age):'',25],
 ['代表人同意',e=>duoRepEvidence(e)?'已勾選同意（伺服器紀錄）':'',32],
 ['代表人同意版本',e=>scalar(duoRepEvidence(e)?.version),38],
 ['代表人同意時間（台灣）',e=>timestamp(duoRepEvidence(e)?.acceptedAt),27],
 ['法定代理人紙本需求',e=>duoRepEvidence(e)?duoRepEvidence(e).guardianPaperRequired?'需現場補交':'不需補交':'',25],
 field('隊名','team'),field('主要聯絡人','primary',17,enumLabel({'1':'選手1','2':'選手2'})),field('作品類型','workType',16,enumLabel({animation:'動畫',manga:'漫畫',game:'遊戲',tokusatsu:'特攝'})),
 field('演出名稱','performance',30),field('演出簡介','intro',55),
 ...[['布置定位秒數','setup'],['演出秒數','show'],['撤收離台秒數','clear']].map(([label,key])=>[label,e=>scalar(e.data.times?.[key]),17]),
 field('道具與助手','props',16,enumLabel({none:'無',yes:'有'})),field('道具尺寸及協助事項','propsDetail',45),
 field('音樂需求','audio',16,enumLabel({none:'無',mp3:'MP3'})),field('曲目與起播點','audioDetail',38),
 field('定裝照提供方式','photoMode',20,enumLabel({now:'已提供',later:'預計補件'})),
 field('定裝照補件日期','photoExpected',20), field('定裝照連結','photoUrl',45,httpsPhotoLink),
 ['非限制級作品確認',e=>e.data.nonRestricted===true?'已確認':e.data.nonRestricted===false?'未確認':'',19],
 ['報到方式確認',e=>e.data.acceptDoor===true?'已確認':e.data.acceptDoor===false?'未確認':'',19]
];
const soloCols=[field('演出名稱','performance',30),field('演出簡介','intro',55),field('定裝照連結','photoUrl',45,httpsPhotoLink)];
const showCols=[field('實際上台者','performer',22,enumLabel({applicant:'本人',partner:'另一位選手'})),field('角色名稱','character',28),field('粉專或IG','social',36),field('出角照片連結','photoUrl',45,httpsPhotoLink)];
const talentCols=[field('演出名稱','title',30),field('表演內容','description',55),field('預計表演秒數','duration',17),field('道具／音樂／設備需求','needs',45)];
const photoCols=[['攝影登記類型',e=>photoAttendance(e)?'參加日期登記':'歷史紀錄',27],['攝影歷史附件連結',e=>photoAttendance(e)?'':httpsPhotoLink(e.data.photoUrl),45],['攝影歷史附註',e=>photoAttendance(e)?'':scalar(e.data.experience),55]];
const detailedCols={solo:[...playerColumns(1),...soloCols],duo:[...playerColumns(1),...playerColumns(2),...duoCols],talent:[...showCols,...talentCols],debut:showCols,photographer:photoCols};
function detailUnionCols(){
 const grouped=new Map();
 for(const [kind,cols] of Object.entries(detailedCols))for(const [label,get,width] of cols){
  if(!grouped.has(label))grouped.set(label,{width,getters:new Map()});
  const c=grouped.get(label);c.width=Math.max(c.width,width);c.getters.set(kind,get);
 }
 return [...grouped].map(([label,{width,getters}])=>[label,e=>getters.get(e.kind)?.(e)??'',width]);
}
function detailSheet(columns,rows){return rawWorksheet(columns.map(c=>c[0]),columns.map(c=>c[2]),rows.map(e=>columns.map(c=>c[1](e))));}
export function buildCoserFullWorkbook(snapshot,{kind='all'}={}){
 if(kind!=='all'&&!Object.hasOwn(TYPES,kind))throw Error('未支援項目');
 if(snapshot?.ok!==true||snapshot.complete!==true||!Array.isArray(snapshot.entries)||!Number.isSafeInteger(snapshot.total)||snapshot.total!==snapshot.entries.length)throw Error('完整名單尚未取得，不下載摘要代替。');
 const seen=new Set();
 const rows=snapshot.entries.map(e=>{
  if(!e||!Object.hasOwn(TYPES,e.kind)||!Object.hasOwn(STATUS,e.status)||typeof e.receipt!=='string'||!e.receipt||!e.contact||typeof e.contact!=='object'||!e.data||typeof e.data!=='object'||!['complete','legacy_partial'].includes(e.dataState))throw Error('完整名單資料格式不符，不輸出。');
  if(e.photographerRegistrationMode!=null&&(!photoAttendance(e)||e.dataState!=='complete'||e.data.photoUrl||e.data.experience))throw Error('攝影參加登記格式不符，不輸出。');
  if(e.submissionPending!=null&&typeof e.submissionPending!=='boolean')throw Error('送出狀態格式不符，不輸出。');
  if(e.availability!=null&&!validExportAvailability(e.availability))throw Error('可配合日期格式不符，不輸出。');
  if(e.assignedDate!=null&&(e.kind==='photographer'||!CONTEST_EXPORT_DATES.has(e.assignedDate)||!e.availability?.includes(e.assignedDate)))throw Error('主辦安排日期不在已核實可配合日期中，不輸出。');
  if(e.dataState==='complete'&&!validExportAvailability(e.availability))throw Error('可配合日期缺漏，不下載不完整名單。');
  const k=e.receipt+':'+e.kind;if(seen.has(k))throw Error('名單有重複項目，請重新整理。');seen.add(k);
  const hasRepMarker=Object.hasOwn(e,'duoRepresentativeConsent')&&e.duoRepresentativeConsent!=null;
  const isRep=verifiedDuoRepresentative(e);
  if(hasRepMarker&&!isRep)throw Error('雙人組代表人同意憑證格式不符，不輸出。');
  if(isRep&&!validDuoTeammate(e.data.teammate))throw Error('隊友五項基本資料缺漏或格式不符，不輸出。');
  if(isRep&&Number(e.data.teammate.age)<18&&!e.duoRepresentativeConsent.guardianPaperRequired)throw Error('未成年隊友監護同意紙本需求不符，不輸出。');
  if(!isRep&&Object.hasOwn(e.data,'teammate')&&e.data.teammate!=null)throw Error('隊友資料來源未經授權驗證，不輸出。');
  if(e.kind==='duo'&&Array.isArray(e.data.players)&&e.data.players.length===1&&!isRep)throw Error('雙人組單人資料缺少代表人同意憑證，不輸出。');
  if(e.dataState==='complete'&&['solo','duo'].includes(e.kind)){
   const expected=e.kind==='solo'||isRep?1:2;
   if(!Array.isArray(e.data.players)||e.data.players.length!==expected||e.data.players.some(p=>!p||!scalar(p.name)||!scalar(p.mobile)||!scalar(p.email)))throw Error('選手完整資料缺漏，不下載不完整名單。');
  }
  if(e.dataState==='complete'&&(!scalar(e.contact.name)||!scalar(e.contact.phone)||!scalar(e.contact.email)))throw Error('聯絡資料缺漏，請核對來源。');
  return e;
 }).sort(byRegistration);
 const sel=kind==='all'?rows:rows.filter(e=>e.kind===kind);
 const fieldsFor=k=>[...detailBase,...detailedCols[k]];
 let sheets=kind==='all'?[['總覽',rawWorksheet(['項目','正式報名項數','錄取項數','資料缺漏（筆）','待簽署／未正式送出'],[30,18,14,20,26],TYPES_CN.map(([k,label])=>[label,sel.filter(e=>e.kind===k&&e.submissionPending!==true).length,sel.filter(e=>e.kind===k&&e.status==='accepted'&&e.submissionPending!==true).length,sel.filter(e=>e.kind===k&&e.dataState==='legacy_partial').length,sel.filter(e=>e.kind===k&&e.submissionPending===true).length]),[[],['不重複收件份數（含待簽署）',new Set(sel.map(e=>e.receipt)).size],['正式報名項數',sel.filter(e=>e.submissionPending!==true).length],['待簽署／未正式送出項數',sel.filter(e=>e.submissionPending===true).length],['送出狀態說明','待簽署項目僅供主辦追蹤，未正式送出，不列入正式報名或錄取項數。'],...photoAttendanceSummary(sel),['日期說明','可配合日期為報名意願，主辦安排日期為排定結果；未有核實資料留白，不代表未錄取。'],['雙人組說明','「代表人先報名」由代表人代填隊友姓名、角色、年齡、手機及Email。其他隊友個資（出生日期等）未蒐集，留白；代表人同意為伺服器紀錄，不等同第二位選手電子簽名。'],['注意','本檔含必要報名聯絡資料，限有權限主辦管理及活動用途；請妥善保存。']])],
 ['完整總表',detailSheet([...detailBase,...detailUnionCols()],sel)],...TYPES_CN.map(([k,title])=>[title,detailSheet(fieldsFor(k),sel.filter(e=>e.kind===k))])]:[[TYPES[kind],detailSheet(fieldsFor(kind),sel)]];
 return pack(sheets);
}
export function downloadCoserFullWorkbook(snapshot, options={}){
 const bytes=buildCoserFullWorkbook(snapshot,options),filename='幻日祭 Coser｜完整報名資料｜'+(options.kind==='all'||!options.kind?'全部項目':TYPES[options.kind])+'.xlsx';
 const url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);return filename;
}
