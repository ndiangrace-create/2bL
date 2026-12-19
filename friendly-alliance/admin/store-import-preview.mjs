// Parse text only. This module never performs a network request.
const fields={店名:'name',縣市:'city',地址:'address',營業時間:'hours',店家類型:'store_type',
  介紹:'description',網站:'website',負責人:'owner_name',電話:'phone',Email:'email',LINE_ID:'line_id',
  合作方式:'kinds',商品類別:'categories',寄賣報名連結:'consignment_url',內部洽談條件:'private_terms',場地照片連結:'venue_photo_url'};
const aliases={name:'店名',city:'縣市',address:'地址','LINE ID':'LINE_ID',電子郵件:'Email',email:'Email',
  官網:'網站',寄賣表單:'寄賣報名連結',店面照片連結:'場地照片連結',
  店家名稱:'店名',所在縣市:'縣市',店面地址:'地址',店家簡介:'介紹',官網或社群網址:'網站',聯絡電話:'電話',
  可接受商品類別:'商品類別',費用與抽成:'內部洽談條件',費用抽成:'內部洽談條件'};
const kinds={寄賣:'consignment',格位出租:'rental',品牌進駐:'residency',快閃:'popup',
  手作課程:'workshop',異業:'cross_promotion',異業合作:'cross_promotion',商品寄賣:'consignment',快閃活動:'popup',
  課程或體驗:'workshop',跨店合作:'cross_promotion'};
// Imported status/consent can never authorize publication. Other populated
// unsupported columns must be corrected rather than silently losing data.
const ignoredPublicationHeaders=new Set(['status','public_consent','狀態','公開同意']);
const allowedKinds=new Set(Object.values(kinds));
// Explicit per-kind headers; never guess which offer a generic benefit applies to.
const offerLabels={寄賣:'consignment',格位出租:'rental',品牌進駐:'residency',快閃:'popup',手作課程:'workshop',異業合作:'cross_promotion'};
const offerFields={私人條件:'private_terms',公開說明:'public_terms',團友優惠:'benefit',優惠開始日:'benefit_start',優惠結束日:'benefit_end',每品牌限一次:'once_per_brand'};
const offerHeaders=Object.fromEntries(Object.entries(offerLabels).flatMap(([label,kind])=>Object.entries(offerFields).map(([suffix,key])=>[label+suffix,{kind,key}])));
const isoDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&!v.startsWith('0000')&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const booleanValue=v=>['是','true','1'].includes(v.toLowerCase())?true:['否','false','0'].includes(v.toLowerCase())?false:null;
const cities=new Set('臺北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 臺中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣 臺南市 高雄市 屏東縣 宜蘭縣 花蓮縣 臺東縣 澎湖縣 金門縣 連江縣'.split(' '));
export const storeCities=[...cities];
export function validStoreUrl(value){
  try { const u=new URL(value); return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&u.hostname.includes(".")&&!/[\\\s]/u.test(value); }
  catch { return false; }
}
const required=['name','city','address'];
const byteLimit=250000, rowLimit=100;
export const headerTemplate=Object.keys(fields).map(h=>h==='LINE_ID'?'LINE ID':h).join(',')+'\r\n';
export const offerHeaderTemplate=headerTemplate.trimEnd()+','+Object.keys(offerHeaders).join(',')+'\r\n';
const strip=(s)=>s.replace(/^\uFEFF/,'');
const key=(s)=>s.normalize('NFKC').replace(/\s+/gu,'').replace(/台/gu,'臺').toLowerCase();

export function parseStoreCsv(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>byteLimit)
    throw new Error('檔案超過 250 KB，請拆成多個名單。');
  text=strip(text);
  if(text.includes('\u0000')||text.includes('\uFFFD'))throw new Error('請另存為 UTF-8 編碼的 CSV。');
  let rows=[], row=[], field='', quoted=false, closed=false, rowNo=1, line=1;
  const take=()=>{row.push(field);field='';closed=false;if(row.length>60)throw new Error('比對不到欄位，最多 60 欄。');};
  const push=()=>{take();if(row.some(x=>x.trim()!==''))rows.push({line:rowNo,cells:row});row=[];if(rows.length>rowLimit+1)throw new Error('一批最多 100 筆。');};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}
      else {if(c==='\n'||(c==='\r'&&text[i+1]!=='\n'))line++;field+=c;}
      continue;
    }
    if(c===','){take();continue;}
    if(c==='\n'||c==='\r'){
      if(c==='\r'&&text[i+1]==='\n')i++;
      push();line++;rowNo=line;continue;
    }
    if(closed)throw new Error('第 '+line+' 行的引號格式不正確。');
    if(c==='"'){if(field===''){quoted=true;continue;}throw new Error('第 '+line+' 行的引號格式不正確。');}
    field+=c;
  }
  if(quoted)throw new Error('第 '+line+' 行的引號未結束。');
  if(field!==''||row.length||closed)push();
  return rows;
}

export function previewStoreRows(rows,randomId=()=>crypto.randomUUID()) {
  if(!Array.isArray(rows)||rows.length<2||rows.length>rowLimit+1)throw new Error('請提供有標題列的店家名單，每批 1 到 100 筆。');
  const labels=rows[0].cells.map(raw=>strip(String(raw??'')).trim());
  const cols=labels.map(h=>{
    const canonical=Object.hasOwn(aliases,h)?aliases[h]:h;
    return Object.hasOwn(fields,canonical)?fields[canonical]:Object.hasOwn(offerHeaders,canonical)?'offer:'+canonical:null;
  });
  const named=cols.filter(x=>typeof x==='string');
  if(!required.every(x=>named.includes(x)))throw new Error('標題列必須有「店名、縣市、地址」。');
  if(new Set(named).size!==named.length)throw new Error('標題列有重複的欄位，請先刪掉重複欄。');
  const seen=new Set();
  return rows.slice(1).map(({line,cells})=>{
    const issues=[],shop={},details={};
    if(cells.slice(cols.length).some(x=>String(x??'').trim()))issues.push('資料超出標題欄位');
    cols.forEach((col,i)=>{
      const raw=cells[i];
      if(typeof col!=='string'){
        if(String(raw??'').trim()&&!ignoredPublicationHeaders.has(labels[i]))
          issues.push('不支援的欄位：'+(labels[i].slice(0,60)||'未命名欄位')+'（請修正欄名或另行保留資料）');
        return;
      }
      if(raw==null||raw==='')return;
      if(typeof raw!=='string'){
        issues.push(col==='phone'?'電話請設為文字，保留開頭的 0':'欄位請以文字儲存');return;
      }
      const val=raw.trim(); if(!val)return;
      if(col.startsWith('offer:')){
        const {kind,key}=offerHeaders[col.slice(6)];
        const detail=details[kind]??(details[kind]={});
        if(key==='once_per_brand'){
          const bool=booleanValue(val);if(bool===null)issues.push(labels[i]+'請填是或否');else detail[key]=bool;
        }else if(key==='benefit_start'||key==='benefit_end'){
          if(!isoDate(val))issues.push(labels[i]+'請填有效的 YYYY-MM-DD');else detail[key]=val;
        }else if(val.length>1800)issues.push(labels[i]+'超過 1800 字');
        else detail[key]=val;
      }else if(col==='kinds'||col==='categories'){
        shop[col]=[...new Set(val.split(/[、;,，；|]/u).map(x=>x.trim()).filter(Boolean).map(x=>col==='kinds'?(Object.hasOwn(kinds,x)?kinds[x]:x):x))];
      }else shop[col]=val;
    });
    if(!shop.name)issues.push('缺店名');
    if(!shop.address)issues.push('缺地址');
    if(shop.city)shop.city=shop.city.replace(/台/gu,'臺');
    if(!cities.has(shop.city))issues.push('縣市不正確');
    if(shop.kinds?.some(x=>!allowedKinds.has(x)))issues.push('合作方式不在分類內');
    if(shop.consignment_url&&!shop.kinds?.includes('consignment'))issues.push('有寄賣表單時，合作方式請加上「寄賣」');
    if((shop.categories?.length??0)>12||shop.categories?.some(x=>x.length>40))issues.push('商品分類過多或過長');
    for(const [field, value] of Object.entries(shop)){
      if(typeof value!=='string')continue;
      if(value.length>(['website','consignment_url','venue_photo_url'].includes(field)?1500:['description','private_terms'].includes(field)?1800:240))
        issues.push('有欄位過長');
      if(['website','consignment_url','venue_photo_url'].includes(field)&&!validStoreUrl(value))
        issues.push('網址須使用 HTTPS，且不含登入資訊');
    }
    for(const [kind,detail] of Object.entries(details)){
      const label=Object.keys(offerLabels).find(x=>offerLabels[x]===kind);
      if(!shop.kinds?.includes(kind))issues.push('請在合作方式加入「'+label+'」才能匯入其合作條件');
      if(detail.benefit_start&&detail.benefit_end&&detail.benefit_start>detail.benefit_end)
        issues.push(label+'優惠開始日不可晚於結束日');
      if(!detail.benefit&&(detail.benefit_start||detail.benefit_end||detail.once_per_brand))
        issues.push(label+'請先填團友優惠內容');
    }
    if(Object.keys(details).length)shop.offer_details=details;
    if(new TextEncoder().encode(JSON.stringify(shop)).length>38000)issues.push('店家資料過多，請縮短合作內容');
    const identity=[shop.city,shop.name,shop.address].map(x=>key(x??'')).join('|');
    // A malformed first row must not suppress a later valid row.
    if(!issues.length){if(seen.has(identity))issues.push('同份名單內重複');else seen.add(identity);}
    return {line,name:shop.name??'',city:shop.city??'',issues:[...new Set(issues)],
      request:issues.length?null:{request_id:randomId(),shop}};
  });
}
