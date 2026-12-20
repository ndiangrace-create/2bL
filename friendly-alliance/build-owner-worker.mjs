import {readFile,writeFile} from 'node:fs/promises';
import {buildMapWorker} from './build-map-worker.mjs';
function once(source,anchor,text){
  if(source.split(anchor).length!==2)throw new Error('Worker owner anchor must exist exactly once');
  return source.replace(anchor,()=>text);
}
export async function buildOwnerWorker(source){
  // The shared map builder performs the reviewed baseline digest check first.
  const base=await buildMapWorker(source);
  const names=['store-review-api.mjs','store-admin-read-api.mjs','store-admin-intake-api.mjs','store-owner-http.mjs'];
  const raw=await Promise.all(names.map(name=>readFile(new URL(name,import.meta.url),'utf8')));
  const validation=(await readFile(new URL('store-photo-validation.mjs',import.meta.url),'utf8')).replace(/^export (?=function )/gm,'');
  if(/^\s*(?:import|export)\s/m.test(validation))throw new Error('Unrecognized photo validation declaration');
  const core=raw.map(s=>s.replace(/^import [^\n]+from '\.\/store-[^'\n]+\.mjs';\n/gm,'')
     .replace(/^export (?=async function )/gm,'')).join('\n');
  if(/^\s*(?:import|export)\s/m.test(core))throw new Error('Unrecognized owner module declaration');
  // Each module is scoped privately to preserve its names and the existing worker namespace.
  const [review,read,intake,http]=raw.map(s=>s.replace(/^import [^\n]+from '\.\/store-[^'\n]+\.mjs';\n/gm,'')
     .replace(/^export (?=async function )/gm,''));
  const body=`const FRIENDLY_OWNER_HANDLER = (() => {
const {authorizeFriendlyStoreOwner,reviewFriendlyStore}=(()=>{
${review}
return {authorizeFriendlyStoreOwner,reviewFriendlyStore};
})();
const {readFriendlyStoreAdmin,previewFriendlyStorePhoto,uploadFriendlyStorePhoto,readFriendlyApplicationPhoto,purgeFriendlyApplicationPhoto}=(()=>{
${validation}
${read}
return {readFriendlyStoreAdmin,previewFriendlyStorePhoto,uploadFriendlyStorePhoto,readFriendlyApplicationPhoto,purgeFriendlyApplicationPhoto};
})();
const addFriendlyStoreRows=(()=>{
${intake}
return addFriendlyStoreRows;
})();
${http}
return (env,request)=>handleFriendlyOwner({env,request,loadFreshAdminAuthorization,dbRpc});
})();\n`;
  const target='var worker_default = {';
  const stage=once(base,target,body+target);
  const fetchStart=` async fetch(request,env,ctx){\n  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:CORS});`;
  return once(stage,fetchStart,` async fetch(request,env,ctx){
    const ownerUrl = new URL(request.url);
    if (ownerUrl.origin === "https://2bl-v7.ndiangrace.workers.dev" && ownerUrl.pathname === "/friendly-alliance/admin")
      return await FRIENDLY_OWNER_HANDLER(env,request);
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:CORS});`);
}
if(process.argv[1] && new URL(import.meta.url).pathname===process.argv[1]){
  const [,,input,output]=process.argv;
  if(!input||!output)throw new Error('Supply the reviewed Worker input and isolated output');
  await writeFile(output,await buildOwnerWorker(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
