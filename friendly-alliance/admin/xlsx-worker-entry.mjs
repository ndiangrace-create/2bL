import {readSheet} from 'read-excel-file/universal-single-thread';
import {checkRosterArchive} from './xlsx-limits.mjs';

self.onmessage=async ({data})=>{
  try{
    checkRosterArchive(data);
    let dataRows;
    try{dataRows=await readSheet(data,1);}
    catch{throw new Error('無法讀取第一張工作表，請確認另存格式是 .xlsx。');}
    if(!Array.isArray(dataRows)||dataRows.length<2||dataRows.length>101||dataRows.some(row=>!Array.isArray(row)||row.length>60))
      throw new Error('請把店家放在第一張工作表，第一列是標題，每批 1 到 100 筆、最多 60 欄。');
    // Preserve data types so a numeric telephone does not silently lose its
    // first zero. Empty records do not consume a submitted row number.
    const rows=dataRows.map((cells,i)=>({line:i+1,cells})).filter(r=>r.cells.some(v=>v!=null&&String(v).trim()!==''));
    if(new TextEncoder().encode(JSON.stringify(rows)).length>270000)
      throw new Error('名單文字太多，請減少內容或拆成多批。');
    self.postMessage({ok:true,rows});
  }catch(e){self.postMessage({ok:false,message:e instanceof Error?e.message:'無法讀取這份 Excel。'});}
};
