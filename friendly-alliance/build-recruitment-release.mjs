import {mkdir,readFile, readdir, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, join} from 'node:path';
import {buildApplicationWorker} from './build-application-worker.mjs';
import {buildAdminHost} from './build-admin-host.mjs';

const migrations=['schema','public-map-rpc','store-intake','store-review','store-admin-intake','store-admin-read'];
const files={
  'site':['index.html','public.js','core.js','shared.css','public-map-client.mjs','apply.html','apply.js','apply.css'],
  'admin':['index.html','store-admin.css','store-admin.mjs','store-import-preview.mjs','xlsx-limits.mjs','xlsx-preview.mjs','admin-host.mjs']
};
const ensurePath=async file=>mkdir(resolve(file,'..'),{recursive:true});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function buildRecruitmentRelease({workerInput,adminInput,destination}){
  const [workerBase,adminBase]=await Promise.all([readFile(workerInput,'utf8'),readFile(adminInput,'utf8')]);
  const [worker,admin]=await Promise.all([buildApplicationWorker(workerBase),buildAdminHost(adminBase)]);
  const out=resolve(destination);
  // Separate local output only; no environment writes, no automatic deployment.
  await mkdir(out,{mode:0o700});
  const manifest={workerInput:digest(workerBase.replace(/\n$/,'')),adminInput:digest(adminBase),files:{}};
  async function add(path,content){
    const target=join(out,path);await ensurePath(target);await writeFile(target,content,{flag:'wx',mode:0o600});
    manifest.files[path]={sha256:digest(content),bytes:Buffer.byteLength(content)};
  }
  async function from(from,to){await add(to,await readFile(new URL(from,import.meta.url)));}
  await add('worker/worker.candidate.mjs',worker);
  await add('public/admin.html',admin);
  for(const [dir,list] of Object.entries(files))for(const f of list)
    await from(dir+'/'+f,'public/alliance/'+(dir==='admin'?'admin/':'')+f);
  for(const f of ['leaflet.css','leaflet.js','LICENSE-Leaflet.txt'])
    await from('site/vendor/'+f,'public/alliance/vendor/'+f);
  for(const f of (await readdir(new URL('site/vendor/images/',import.meta.url))).filter(f=>f.endsWith('.png')).sort())
    await from('site/vendor/images/'+f,'public/alliance/vendor/images/'+f);
  await from('admin/vendor/roster-xlsx.worker.js','public/alliance/admin/vendor/roster-xlsx.worker.js');
  for(let i=0;i<migrations.length;i++)
    await from(migrations[i]+'.candidate.sql','sql/'+String(i+1).padStart(2,'0')+'-'+migrations[i]+'.candidate.sql');
  await from('releases/venue-photo-link.atomic.sql','sql/07-venue-photo-link.atomic.sql');
  await add('RELEASE-NOTES.txt',[
    '2027 友善店家｜正式收件候選（非正式部署工具）',
    '範圍：公開店家申請、原地圖與同一管理後台；不含照片上傳、社群排程、外部主辦登入或金流。',
    '開放前順序：確認正式備份和權限 → 正式遷移審核 → 靜態和 Worker 以關閉模式分階段驗證 → 設定防濫用 → 收件旗標最後才開。',
    '正式網址驗證與核准前，勿將此候選當作可收件。',
    '若需停收：先關收件旗標；若回復 Worker/靜態版，不要刪除已收件的資料表。'
  ].join('\n')+'\n');
  await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return manifest;
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  const [,,workerInput,adminInput,destination]=process.argv;
  if(!workerInput||!adminInput||!destination)throw new Error('Provide audited Worker, audited admin.html and a new local output directory');
  const m=await buildRecruitmentRelease({workerInput,adminInput,destination});
  console.log(Object.keys(m.files).length+' isolated release files hashed');
}
