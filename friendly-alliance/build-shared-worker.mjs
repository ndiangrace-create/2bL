// Offline combined Worker only. Never writes the original Worker or deploys.
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {buildSocialWorker,REVIEWED_BLOB} from './build-social-worker.mjs';
import {blobSha} from './social-worker-safety-patch.mjs';
import {patchShareOg,hash} from './patch-session-share-og.mjs';

export const REVIEWED_MAIN_BLOB='8e7d23a56a3a33f51d929d5e09b7bb236ca551a3';
const entry='export default {\n  async fetch(request, env, ctx) {\n';
const marker='// SHARED_ALLIANCE_HTTP_CANDIDATE_V1';
const start='async function hSocialScheduleCampaign(env,b) {';
const end='async function routeGet(env, action, p, req) {';
function split(s){
 if(s.split(start).length!==2||s.split(end).length!==2||s.indexOf(start)>=s.indexOf(end))throw Error('Social integration anchors changed');
 return [s.slice(0,s.indexOf(start)),s.slice(s.indexOf(start),s.indexOf(end)),s.slice(s.indexOf(end))];
}
export async function buildSharedWorker({mainSource,candidateSource}){
 if(blobSha(mainSource)!==REVIEWED_MAIN_BLOB||blobSha(candidateSource)!==REVIEWED_BLOB)throw Error('Reviewed Worker baseline changed');
 const [before,,after]=split(mainSource),[candidateBefore,,candidateAfter]=split(candidateSource);
 if(before!==candidateBefore||after!==candidateAfter)throw Error('Non-social Worker differs from pinned main');
 const social=await buildSocialWorker(candidateSource);
 const withOg=await patchShareOg(social,hash(social));
 if(withOg.includes(marker)||withOg.split(entry).length!==2)throw Error('Shared Worker anchor changed');
 const photo=await readFile(new URL('./public-photo-http.mjs',import.meta.url),'utf8');
 const code=[
  "import {readFriendlyMap} from './public-map-api.mjs';",
  "import {handleFriendlyOwner} from './store-owner-http.mjs';",
  "import {handleFriendlyApplication} from './store-application-http.mjs';",
  "import {handleMarketIntel} from './market-intel/http.mjs';",
  "import {handleSocialReconcile} from './social-reconcile-http.mjs';",
  photo,
  "const origin='https://2bl-v7.ndiangrace.workers.dev';",
  "const keys=new Set(['tenant','action','city','kind','category','q','slug','after','limit']);",
  "const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Cache-Control','Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff'};",
  "const reply=(data,status)=>Response.json(data,{status,headers});",
  "export async function route({request,env,dbRpc,dbGet,loadFreshAdminAuthorization,socialRequireOwner,workersAIJson,getSecret,registrationAvailability}){",
  " const url=new URL(request.url),path=url.pathname;",
  " const map=path==='/'&&url.searchParams.getAll('action').includes('getFriendlyMap');",
  " const owner=path==='/friendly-alliance/admin',apply=path==='/friendly-shops/apply'||path==='/friendly-shops/apply-config';",
  " const photo=path.startsWith('/friendly-alliance/photo/'),market=path==='/market-intel'||path.startsWith('/market-intel/');",
  " const reconcile=path==='/friendly-alliance/social-reconcile';",
  " if(!map&&!owner&&!apply&&!photo&&!market&&!reconcile)return null;",
  " if(url.origin!==origin)return reply({ok:false,error:'找不到服務'},404);",
  " if(reconcile)return handleSocialReconcile({request,env,dbGet,socialRequireOwner});",
  " if(owner)return handleFriendlyOwner({env,request,loadFreshAdminAuthorization,dbRpc,dbGet,resolvePhoto:friendlyPhotoResolver(env),readManagedPhoto:key=>readPrivatePhoto(env,key,getSecret(env),request.signal),writeManagedPhoto:(key,bytes)=>writePrivatePhoto(env,key,bytes,getSecret(env),request.signal),removeUnregisteredPhoto:key=>removeUnregisteredPrivatePhoto(env,key,getSecret(env))});",
  " if(apply)return handleFriendlyApplication({env,request,dbRpc});",
  " if(photo)return handleFriendlyPhoto({env,request,url,dbRpc,getSecret});",
  " if(market)return handleMarketIntel({env,request,loadFreshAdminAuthorization,dbRpc,workersAIJson,registrationAvailability});",
  " if(request.method==='OPTIONS'&&request.headers.get('Access-Control-Request-Method')==='GET')return new Response(null,{status:204,headers});",
  " if(request.method!=='GET')return reply({ok:false,error:'此入口只供讀取'},405);",
  " if([...url.searchParams.keys()].some(k=>!keys.has(k)||url.searchParams.getAll(k).length!==1))return reply({ok:false,error:'店家搜尋條件不正確'},400);",
  " if(url.searchParams.get('tenant')!=='tuibile')return reply({ok:false,error:'找不到公開店家'},404);",
  " const result=await readFriendlyMap({env,p:{...Object.fromEntries(url.searchParams),_tenantId:'tuibile'},dbRpc,resolvePhoto:friendlyPhotoResolver(env)});",
  " return reply(result.ok?result:{ok:false,error:result.error},result.ok?200:result.status);",
  "}"
 ].join('\n');
 const bundle=await build({stdin:{contents:code,resolveDir:fileURLToPath(new URL('.',import.meta.url)),sourcefile:'shared-alliance-entry.mjs'},bundle:true,write:false,format:'iife',globalName:'SHARED_ALLIANCE_HTTP',platform:'neutral',target:'es2022',legalComments:'inline'});
 return withOg.replace(entry,()=>marker+'\n'+bundle.outputFiles[0].text+'\n'+entry+
  '    const allianceResponse = await SHARED_ALLIANCE_HTTP.route({request,env,dbRpc,dbGet,loadFreshAdminAuthorization,socialRequireOwner,workersAIJson:socialWorkersAIJson,getSecret:supabaseServiceRoleKey,registrationAvailability});\n'+
  '    if (allianceResponse !== null) return allianceResponse;\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,main,candidate,output]=process.argv;
 if(!main||!candidate||!output)throw Error('Provide pinned main, candidate Worker and new isolated output');
 const result=await buildSharedWorker({mainSource:await readFile(main,'utf8'),candidateSource:await readFile(candidate,'utf8')});
 await writeFile(output,result,{flag:'wx',mode:0o600});
 console.log('Offline combined Worker; NOT deployable');
}
