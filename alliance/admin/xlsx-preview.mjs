import {xlsxMaxBytes} from './xlsx-limits.mjs';

export async function readRosterXlsx(file){
  if(file.size>xlsxMaxBytes)throw new Error('Excel 檔案超過 1 MB，請拆成多個名單。');
  const bytes=await file.arrayBuffer();
  return new Promise((resolve,reject)=>{
    let worker;
    try{worker=new Worker(new URL('./vendor/roster-xlsx.worker.js',import.meta.url));}
    catch{reject(new Error('目前無法開啟 Excel 檔，請改用 UTF-8 CSV。'));return;}
    const timeout=setTimeout(()=>finish('讀取 Excel 太久，請拆小檔案或另存為 UTF-8 CSV。'),8000);
    const finish=(err,rows)=>{clearTimeout(timeout);worker.terminate();err?reject(new Error(err)):resolve(rows);};
    worker.onmessage=({data})=>{
      if(data?.ok&&Array.isArray(data.rows)){finish(null,data.rows);return;}
      finish(typeof data?.message==='string'?data.message:'無法讀取 Excel。');
    };
    worker.onerror=()=>finish('目前無法開啟 Excel 檔，請改用 UTF-8 CSV。');
    worker.onmessageerror=()=>finish('無法讀取這份 Excel。');
    try{worker.postMessage(bytes,[bytes]);}catch{finish('無法讀取這份 Excel。');}
  });
}
