import {readFile,writeFile} from 'node:fs/promises';
import {buildOwnerWorker} from './build-owner-worker.mjs';

export async function buildApplicationWorker(source){
  const base=await buildOwnerWorker(source);
  const raw=await readFile(new URL('store-application-http.mjs',import.meta.url),'utf8');
  const validation=(await readFile(new URL('store-photo-validation.mjs',import.meta.url),'utf8')).replace(/^export (?=function )/gm,'');
  const core=validation+'\n'+raw.replace(/^import \{validStaticWebPBase64\} from '\.\/store-photo-validation\.mjs';\n/m,'').replace(/^export (?=async function )/gm,'');
  if(/^\s*(?:import|export)\s/m.test(core))throw new Error('Unrecognized application module declaration');
  const anchor='var worker_default = {';
  const route='    const ownerUrl = new URL(request.url);';
  if(base.split(anchor).length!==2||base.split(route).length!==2)throw new Error('Worker application anchor must exist exactly once');
  return base.replace(anchor,()=>`const FRIENDLY_APPLICATION_HANDLER = (() => {
${core}
return (env,request)=>handleFriendlyApplication({env,request,dbRpc});
})();\n`+anchor).replace(route,()=>route+`
    if (ownerUrl.origin === "https://2bl-v7.ndiangrace.workers.dev" &&
        (ownerUrl.pathname === "/friendly-shops/apply-config" || ownerUrl.pathname === "/friendly-shops/apply"))
      return await FRIENDLY_APPLICATION_HANDLER(env,request);`);
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  const [,,input,output]=process.argv;
  if(!input||!output)throw new Error('Supply the reviewed Worker input and isolated output');
  await writeFile(output,await buildApplicationWorker(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
