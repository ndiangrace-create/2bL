// Read-only private diagnostic: exact active bundle + instrumented in-memory variant.
// Never write source, never log response body, no production credentials, imports, or fetch.
import {readFileSync} from 'node:fs';import vm from 'node:vm';import {webcrypto} from 'node:crypto';
import {sha256,instrumentDispatchProbe} from './active-bundle-anchor.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const fixtureEnv=Object.freeze({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-not-secret',SUPABASE_ANON_KEY:'fixture-not-secret',COSER_PRICING_READY:'1',AGREEMENT_SIGNING_MODE:'off'});
async function execute(source,cases){
 const trace=[],stats={blockedFetch:0},sandbox={URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,AbortController,AbortSignal,Blob,FormData,crypto:webcrypto,atob,btoa,structuredClone,setTimeout,clearTimeout,
  __BL_DISPATCH_TRACE__:trace,console:Object.freeze({log(){},warn(){},error(){},debug(){},info(){}}),
  fetch:async()=>{stats.blockedFetch++;throw Error('Fixture network blocked');}};
 const context=vm.createContext(sandbox,{name:'isolated-worker-fixture',codeGeneration:{strings:false,wasm:false}});
 const module=new vm.SourceTextModule(source,{context,identifier:'private-worker-fixture',importModuleDynamically:()=>{throw Error('Fixture imports blocked');}});
 await module.link(()=>{throw Error('Fixture imports blocked');});await module.evaluate({timeout:2000});
 const worker=module.namespace.default;if(!worker||typeof worker.fetch!=='function')throw Error('Default Worker fetch unavailable');
 const result=[];
 for(const c of cases){
  trace.length=0;const before=stats.blockedFetch;
  const request=new Request('https://fixture.invalid/?action='+c.action,{method:c.method,headers:{origin:c.origin,'content-type':'application/json'},...(c.method==='POST'?{body:JSON.stringify({action:c.action,tenant:'fixture',sessionId:'SES_SYNTHETIC',memberToken:'fixture-token'})}:{})});
  let timer;try{
   const response=await Promise.race([Promise.resolve(worker.fetch(request,fixtureEnv,{waitUntil(){},passThroughOnException(){}})),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('fixture timeout')),2500))]);
   if(!(response instanceof Response))throw Error('No Fetch Response');
   const body=await response.text();result.push({id:c.id,status:response.status,bodySha256:sha256(body),trace:[...trace],blockedFetch:stats.blockedFetch-before});
  }catch{result.push({id:c.id,failedClosed:true,trace:[...trace],blockedFetch:stats.blockedFetch-before});}finally{clearTimeout(timer);}
 }
 return result;
}
export async function runDispatchProbe(source,{beforeSha,selectors,cases}){
 const probe=instrumentDispatchProbe(source,{beforeSha,selectors});
 const original=await execute(source,cases),observed=await execute(probe.source,cases);
 return {beforeSha,probeSha:probe.probeSha,results:original.map((o,i)=>({id:o.id,original:{status:o.status,bodySha256:o.bodySha256,failedClosed:o.failedClosed,blockedFetch:o.blockedFetch},observed:observed[i],responseMatch:o.status===observed[i].status&&o.bodySha256===observed[i].bodySha256&&o.failedClosed===observed[i].failedClosed,blockedFetchCountMatch:o.blockedFetch===observed[i].blockedFetch}))};
}
async function main(){
 const source=readFileSync(process.argv[2],'utf8');if(sha256(source)!==KNOWN_ACTIVE_SHA256)throw Error('Exact active source pin required');
 const result=await runDispatchProbe(source,{beforeSha:KNOWN_ACTIVE_SHA256,selectors:[{id:'legacy-handle',owner:'handle',parents:['makeCoserAdapter']},{id:'outer-handle',owner:'handle',parents:['makeCoserAdapter2']}],
  cases:[{id:'submit-public-origin',action:'coserSubmit',method:'POST',origin:'https://2b-love.com'},{id:'submit-fixture-origin',action:'coserSubmit',method:'POST',origin:'https://fixture.invalid'},{id:'mine-public-origin',action:'coserMine',method:'POST',origin:'https://2b-love.com'},{id:'mine-get',action:'coserMine',method:'GET',origin:'https://2b-love.com'}]});
 process.stdout.write(JSON.stringify({activeVersion:KNOWN_ACTIVE_VERSION,...result},null,2)+'\n');
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url)main().catch(()=>{process.stderr.write('Aborted: private dispatch VM unable to complete (no raw error logged)\n');process.exitCode=1;});
