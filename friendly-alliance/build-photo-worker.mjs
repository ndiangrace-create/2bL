import {readFile,writeFile} from 'node:fs/promises';
import {buildApplicationWorker} from './build-application-worker.mjs';
function once(s,anchor,f){
  if(s.split(anchor).length!==2)throw new Error('Worker photo anchor must exist exactly once');
  return s.replace(anchor,f);
}
export async function buildPhotoWorker(source){
  const base=await buildApplicationWorker(source);
  const module=await readFile(new URL('public-photo-http.mjs',import.meta.url),'utf8');
  const mark='const FRIENDLY_MAP_HANDLER = (() => {';
  const joined=once(base,mark,()=>`const FRIENDLY_PUBLIC_MEDIA=(()=>{
${module}
return {resolve:friendlyPhotoResolver,handle:handleFriendlyPhoto};
})();\n`+mark);
  const old='await readFriendlyMap({env,p:{...params,_tenantId:"tuibile"},dbRpc})';
  const map=once(joined,old,()=>old.replace('dbRpc})','dbRpc,resolvePhoto:FRIENDLY_PUBLIC_MEDIA.resolve(env)})'));
  const route='    const ownerUrl = new URL(request.url);';
  return once(map,route,()=>route+`
    if (ownerUrl.origin === "https://2bl-v7.ndiangrace.workers.dev" && ownerUrl.pathname.startsWith("/friendly-alliance/photo/"))
      return await FRIENDLY_PUBLIC_MEDIA.handle({env,request,url:ownerUrl,dbRpc,getSecret:supabaseServiceRoleKey});`);
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  const [,,input,output]=process.argv;
  if(!input||!output)throw new Error('Supply the reviewed Worker input and isolated output');
  await writeFile(output,await buildPhotoWorker(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
