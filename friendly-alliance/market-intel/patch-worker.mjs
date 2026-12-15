import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const start='export default {\n  async fetch(request, env, ctx) {\n';
const marker='// MARKET_INTEL_HTTP_CANDIDATE_V1';
export const sha256=s=>createHash('sha256').update(s).digest('hex');
export async function patchMarketWorker(source,expectedHash){
 // Never apply an overlay to an unaudited or already patched Worker.
 if(!/^[a-f0-9]{64}$/.test(expectedHash||'')||sha256(source)!==expectedHash)throw Error('Worker source hash mismatch');
 if(source.includes(marker)||source.includes('MARKET_INTEL_HTTP_BUNDLE')||source.split(start).length!==2)throw Error('Worker entry anchor mismatch');
 for(const name of ['dbRpc','loadFreshAdminAuthorization','socialWorkersAIJson']){
  if(!source.includes('async function '+name+'('))throw Error('Missing existing Worker helper '+name);
 }
 if(!source.includes('function registrationAvailability('))throw Error('Missing existing Worker helper registrationAvailability');
 const bundle=await build({entryPoints:[fileURLToPath(new URL('./http.mjs',import.meta.url))],bundle:true,format:'iife',globalName:'MARKET_INTEL_HTTP_BUNDLE',platform:'neutral',target:'es2022',write:false,legalComments:'inline'});
 const inject=marker+'\n'+bundle.outputFiles[0].text+'\n'+start+
  '    const marketIntelResponse = await MARKET_INTEL_HTTP_BUNDLE.handleMarketIntel({request,env,dbRpc,loadFreshAdminAuthorization,workersAIJson:socialWorkersAIJson,registrationAvailability});\n'+
  '    if (marketIntelResponse !== null) return marketIntelResponse;\n';
 return source.replace(start,()=>inject);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,worker,hash,output]=process.argv;
 if(!worker||!hash||!output)throw Error('Provide audited Worker source, expected SHA256 and new output filename');
 const next=await patchMarketWorker(await readFile(worker,'utf8'),hash);
 await writeFile(output,next,{flag:'wx',mode:0o600});
}
