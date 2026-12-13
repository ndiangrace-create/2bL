import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
const marker='const FRIENDLY_APPLICATION_HANDLER = (() => {\n';
const end='\nreturn (env,request)=>handleFriendlyApplication({env,request,dbRpc});\n})();';
const oldBlob='39229b6daa894d8ded340798ec613b345c32be27';
const newBlob='9c7b1e8483aa75ce15b62a567445513f01527264';
const expand=s=>s.replace(/^export (?=async function )/gm,'');
export function patchVenuePhotoWorker(source,oldModule,newModule){
  if(gitBlob(oldModule)!==oldBlob||gitBlob(newModule)!==newBlob)throw Error('Unreviewed intake module');
  const anchor=marker+expand(oldModule)+end;
  if(source.split(marker).length!==2||source.split(anchor).length!==2)throw Error('Current deployed worker does not match reviewed intake module; no output');
  return source.replace(anchor,()=>marker+expand(newModule)+end);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [,,worker,oldModule,output]=process.argv;
  if(!worker||!oldModule||!output)throw Error('Provide audited deployed Worker, original intake module, and new output path');
  const next=patchVenuePhotoWorker(await readFile(worker,'utf8'),await readFile(oldModule,'utf8'),await readFile(new URL('./store-application-http.mjs',import.meta.url),'utf8'));
  await writeFile(output,next,{flag:'wx',mode:0o600});
}
