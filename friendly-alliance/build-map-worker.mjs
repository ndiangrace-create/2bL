import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
const digest='67846815a3915abaea4ab821706d55c73e97d9a429f5d8bf328986615a0cf589';
function once(s, part, replacement){if(s.split(part).length!==2)throw Error('Worker anchor must exist exactly once');return s.replace(part,()=>replacement);}
export async function buildMapWorker(source){
 const canonical=source.replace(/\n$/,'');
 if(createHash('sha256').update(canonical).digest('hex')!==digest)throw Error('Worker base differs from reviewed #93');
 const [core,apiRaw]=await Promise.all(['public-map.mjs','public-map-api.mjs'].map(name=>readFile(new URL(name,import.meta.url),'utf8')));
 const api=once(apiRaw,"import {publicStore,kinds,httpsUrl} from './public-map.mjs';",'');
 const moduleText=(core+'\n'+api).replace(/^export (?=(?:const|function|async function) )/gm,'');
 const glue=`// Isolated public alliance reader: no auth state, no writes, no cached approval.
const FRIENDLY_MAP_HANDLER = (() => {
${moduleText}
return async (env,request,url)=>{
  const headers={...corsHeaders(),"Content-Type":"application/json;charset=utf-8","Cache-Control":"no-store, max-age=0"};
  const reply=(body,status)=>new Response(JSON.stringify(body),{headers,status});
  if(request.method!=="GET")return reply({ok:false,error:"此入口只供讀取"},405);
  const keys=["tenant","action","city","kind","category","q","slug","after","limit"];
  if([...url.searchParams.keys()].some(key=>!keys.includes(key)||url.searchParams.getAll(key).length!==1))return reply({ok:false,error:"店家搜尋條件不正確"},400);
  if(url.searchParams.get("tenant")!=="tuibile")return reply({ok:false,error:"找不到公開店家"},404);
  const params=Object.fromEntries(url.searchParams);
  const result=await readFriendlyMap({env,p:{...params,_tenantId:"tuibile"},dbRpc});
  return result.ok?reply(result,200):reply({ok:false,error:result.error},result.status);
};
})();\n`;
 let result=once(canonical,'var worker_default = {',glue+'var worker_default = {');
 const key='      _logCtx.action = action;\n      if (request.method === "GET" && pathname.endsWith("/auth/google/start")) {';
 result=once(result,key,'      _logCtx.action = action;\n      if (action === "getFriendlyMap" && url.origin === "https://2bl-v7.ndiangrace.workers.dev" && pathname === "/") return await FRIENDLY_MAP_HANDLER(env,request,url);\n      if (request.method === "GET" && pathname.endsWith("/auth/google/start")) {');
 return result+(source.endsWith('\n')?'\n':'');
}
if(process.argv[1] && new URL(import.meta.url).pathname===process.argv[1]){
 const [, , input, output]=process.argv;
 if(!input||!output)throw Error('Supply audited input and a new isolated output file');
 await writeFile(output,await buildMapWorker(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
