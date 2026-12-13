// XLSX is a ZIP container. Bound the archive before parsing, and run the
// spreadsheet library in a separate Worker with a timeout as defense in depth.
export const xlsxMaxBytes=1000000;
const decodedLimit=8*1024*1024;
const invalid=()=>new Error('無法讀取這份 Excel，請另存為 .xlsx 後再試。');
export function checkRosterArchive(bytes){
  const data=new Uint8Array(bytes);
  if(data.byteLength>xlsxMaxBytes)throw new Error('Excel 檔案超過 1 MB，請拆成多個名單。');
  if(data.byteLength<22)throw invalid();
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
  let end=data.length-22;
  for(;end>=Math.max(0,data.length-65557);end--)
    if(u32(end)===0x06054b50&&end+22+u16(end+20)===data.length)break;
  if(end<Math.max(0,data.length-65557))throw invalid();
  const count=u16(end+10),offset=u32(end+16),length=u32(end+12);
  if(u16(end+4)||u16(end+6)||u16(end+8)!==count||count<1||count>96||
    offset+length!==end||offset<4||u32(0)!==0x04034b50)throw invalid();
  const decoder=new TextDecoder('utf-8',{fatal:true}),seen=new Set();
  let i=offset,total=0;
  for(let n=0;n<count;n++){
    if(i+46>end||u32(i)!==0x02014b50||u16(i+34)!==0)throw invalid();
    const flags=u16(i+8),method=u16(i+10),compressed=u32(i+20),expanded=u32(i+24),nameSize=u16(i+28);
    const extra=u16(i+30),comment=u16(i+32),local=u32(i+42),next=i+46+nameSize+extra+comment;
    total+=expanded;
    if(total>decodedLimit||expanded>decodedLimit)throw new Error('Excel 內容太大，請移除多餘工作表和圖片。');
    if(!nameSize||next>end||flags&1||![0,8].includes(method)||local+30>offset||u32(local)!==0x04034b50||
       local+30+u16(local+26)+u16(local+28)+compressed>offset)throw invalid();
    let name;try{name=decoder.decode(data.subarray(i+46,i+46+nameSize));}catch{throw invalid();}
    if(!name||seen.has(name)||name.includes('\\')||name.startsWith('/')||name.split('/').includes('..')||
      /vbaProject|externalLinks/i.test(name))throw invalid();
    seen.add(name); i=next;
  }
  if(i!==end||!seen.has('[Content_Types].xml')||!seen.has('xl/workbook.xml'))throw invalid();
}
