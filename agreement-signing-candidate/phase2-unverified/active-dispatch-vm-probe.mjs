// Read-only private diagnostic: exact active bundle + instrumented in-memory variant.
// Never write source, never log response body, no production credentials, imports, or fetch.
import {readFileSync} from 'node:fs';import vm from 'node:vm';import {webcrypto} from 'node:crypto';
import {sha256,instrumentDispatchProbe,instrumentDispatchProbeByCall} from './active-bundle-anchor.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
const PUBLIC_COSER_SESSION='SES_46f5567c897d42a181d6';
// Formal endpoint string is supplied only to exercise original configuration branch in memory.
// It is never a network destination: the VM fetch is an unconditional throw, credentials all synthetic.
const CONFIGURED_ROUTE_FIXTURE=Object.freeze({SUPABASE_URL:'https://douhmxipedgpfbvfynbq.supabase.co',COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:PUBLIC_COSER_SESSION,COSER_PROFILE_KEY_HEX:'a'.repeat(64),COSER_PROFILE_KEY_ID:'fixture-profile-key',COSER_PRIVATE_UNTIL:'2035-01-01T00:00:00Z',COSER_SOLO_READY:'true',COSER_PRICING_READY:'true',COSER_FIXTURE_HMAC_KEY:'b'.repeat(64)});
const fixtureEnv=Object.freeze({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-not-secret',SUPABASE_ANON_KEY:'fixture-not-secret',COSER_PRICING_READY:'true',AGREEMENT_SIGNING_MODE:'off'});
const SAFE_GLOBALS=['Event','EventTarget','DOMException','File','ReadableStream','WritableStream','TransformStream','CompressionStream','DecompressionStream','BroadcastChannel','structuredClone','performance','queueMicrotask','MessageChannel','MessagePort','URLPattern','Buffer','process','require','self','navigator','WebSocket','WebSocketPair','crypto','TextEncoder','TextDecoder','Request','Response','fetch','Headers','Blob','FormData','atob','btoa','setTimeout','clearTimeout'];
const SAFE_ERRORS=new Set(['SyntaxError','ReferenceError','TypeError','RangeError','Error','EvalError','AggregateError','DOMException','AbortError']);
class ProbeFailure extends Error{constructor(label,error){super(label);this.label=label;this.errorType=SAFE_ERRORS.has(error?.name)?error.name:'Other';const message=typeof error?.message==='string'?error.message:'';this.missingGlobal=SAFE_GLOBALS.find(g=>message===g+' is not defined')??null;}}
function diagnostic(label,error){return new ProbeFailure(label,error);}
async function execute(source,cases){
 const trace=[],stats={blockedFetch:0,blockedImports:0,mockedPhotoReady:0},timers=new Set();let mockReadiness=false;const sandbox={URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,AbortController,AbortSignal,Blob,FormData,crypto:webcrypto,atob,btoa,structuredClone,
  setTimeout:(fn,ms,...args)=>{const timer=setTimeout(()=>{timers.delete(timer);fn(...args);},Math.min(Math.max(Number(ms)||0,0),2000));timers.add(timer);return timer;},
  clearTimeout:t=>{clearTimeout(t);timers.delete(t);},
  __BL_DISPATCH_TRACE__:trace,console:Object.freeze({log(){},warn(){},error(){},debug(){},info(){}}),
  fetch:async(raw,opt={})=>{
   // This single schema-readiness RPC is mocked after review of the earlier exact native binding.
   // Never accept or forward any request to the real origin; fake return value solely for readiness.
   if(mockReadiness){try{const u=new URL(typeof raw==='string'?raw:raw.url),v=JSON.parse(opt.body??'{}');if(u.origin===CONFIGURED_ROUTE_FIXTURE.SUPABASE_URL&&u.pathname==='/rest/v1/rpc/coser_photo_link_ready'&&(opt.method||'GET')==='POST'&&v.t==='tuibile'&&v.s===PUBLIC_COSER_SESSION){stats.mockedPhotoReady++;return Response.json(true);}}catch{}}
   stats.blockedFetch++;throw Error('Fixture network blocked');}};
 // Only standard local Web APIs; no process, require, Buffer, WebSocket or external imports.
 for(const k of ['Event','EventTarget','DOMException','File','ReadableStream','WritableStream','TransformStream','CompressionStream','DecompressionStream','performance','queueMicrotask','URLPattern'])if(globalThis[k]!==undefined)sandbox[k]=globalThis[k];
 sandbox.navigator=Object.freeze({userAgent:'synthetic-fixture'});
 const context=vm.createContext(sandbox,{name:'isolated-worker-fixture',codeGeneration:{strings:false,wasm:false}});
 // Cloud Worker globals: self points to the context global without host process.
 vm.runInContext('globalThis.self=globalThis',context,{timeout:100});
 let module,worker,stage='vm-construction',initTimer;
 try{
  if(typeof vm.SourceTextModule!=='function')throw diagnostic('vm-module-flag-unavailable');
  module=new vm.SourceTextModule(source,{context,identifier:'private-worker-fixture',importModuleDynamically:()=>{stats.blockedImports++;throw diagnostic('dynamic-import-blocked');}});
  stage='vm-link';await module.link(()=>{stats.blockedImports++;throw diagnostic('static-import-blocked');});
  stage='vm-evaluation';await Promise.race([module.evaluate({timeout:2000}),new Promise((_,reject)=>initTimer=setTimeout(()=>reject(diagnostic('module-evaluation-timeout')),2500))]);
  stage='default-fetch-missing';worker=module.namespace.default;if(!worker||typeof worker.fetch!=='function')throw diagnostic(stage);
 }catch(error){throw error instanceof ProbeFailure?error:diagnostic(stats.blockedImports?'module-import-blocked':stage,error);}finally{clearTimeout(initTimer);for(const t of timers)clearTimeout(t);timers.clear();}

 const result=[];
 for(const c of cases){
  trace.length=0;const before=stats.blockedFetch,readyBefore=stats.mockedPhotoReady;mockReadiness=c.mockReadiness===true;
  // Constructing Request never sends network; the sandbox's only fetch implementation throws.
  // Allow public-site routing shape with its public tenant identifier, but synthetic session and token.
  const host=c.host==='public'?'https://2b-love.com':'https://fixture.invalid',tenant=c.tenant==='tuibile'?'tuibile':'fixture';
  const u=new URL(host);u.searchParams.set('action',c.action);if(!c.frontPayload)u.searchParams.set('tenant',tenant);
  const request=new Request(u,{method:c.method,headers:{origin:c.origin,'content-type':'application/json'},...(c.method==='POST'?{body:JSON.stringify({...(c.frontPayload?{}:{action:c.action}),tenant,sessionId:c.frontPayload?PUBLIC_COSER_SESSION:'SES_SYNTHETIC',memberToken:'fixture-token',...(c.frontPayload&&c.action==='coserSubmit'?{entries:{talent:{}}}:{})})}:{})});
  const env=c.configuredCoser?Object.freeze({...fixtureEnv,...CONFIGURED_ROUTE_FIXTURE,COSER_CONTEST_RELEASE_READY:c.releaseReady===true?'true':'false'}):fixtureEnv;
  let timer;try{
   const response=await Promise.race([Promise.resolve(worker.fetch(request,env,{waitUntil(){},passThroughOnException(){}})),new Promise((_,reject)=>timer=setTimeout(()=>reject(diagnostic('request-timeout')),2500))]);
   if(!(response instanceof Response))throw diagnostic('not-fetch-response');
   const body=await response.text();result.push({id:c.id,status:response.status,bodySha256:sha256(body),trace:[...trace],blockedFetch:stats.blockedFetch-before,mockedPhotoReady:stats.mockedPhotoReady-readyBefore});
  }catch(error){const e=error instanceof ProbeFailure?error:diagnostic('request-handler-error',error);result.push({id:c.id,failedClosed:true,diagnostic:e.label,errorType:e.errorType,missingGlobal:e.missingGlobal,trace:[...trace],blockedFetch:stats.blockedFetch-before});}finally{clearTimeout(timer);for(const t of timers)clearTimeout(t);timers.clear();}
 }
 return result;
}
export async function runDispatchProbe(source,{beforeSha,selectors,callSelectors,cases}){
 let probe,original,observed;
 try{probe=callSelectors?instrumentDispatchProbeByCall(source,{beforeSha,selectors:callSelectors}):instrumentDispatchProbe(source,{beforeSha,selectors});}catch(error){const msg=String(error?.message??'');const labels=[['Private call selector not unique','trace-call-selector-not-unique'],['Dispatch receipt call SHA mismatch','trace-call-sha-mismatch'],['Dispatch receipt enclosing block unavailable','trace-enclosing-block-unavailable'],['Dispatch probe owner absent or ambiguous','trace-owner-not-unique'],['Coincident trace probes','trace-coincident-probes']];throw diagnostic(labels.find(([p])=>msg.startsWith(p))?.[1]??'trace-instrumentation-parse',error);}
 try{original=await execute(source,cases);}catch(error){const f=error instanceof ProbeFailure?error:diagnostic('original-vm-setup',error);return {beforeSha,probeSha:probe.probeSha,diagnostic:{variant:'original',label:f.label,errorType:f.errorType,missingGlobal:f.missingGlobal},results:[]};}
 try{observed=await execute(probe.source,cases);}catch(error){const f=error instanceof ProbeFailure?error:diagnostic('traced-vm-setup',error);return {beforeSha,probeSha:probe.probeSha,diagnostic:{variant:'traced',label:f.label,errorType:f.errorType,missingGlobal:f.missingGlobal},results:[]};}
 return {beforeSha,probeSha:probe.probeSha,results:original.map((o,i)=>({id:o.id,original:{status:o.status,bodySha256:o.bodySha256,failedClosed:o.failedClosed,diagnostic:o.diagnostic,errorType:o.errorType,missingGlobal:o.missingGlobal,blockedFetch:o.blockedFetch,mockedPhotoReady:o.mockedPhotoReady},observed:observed[i],responseMatch:o.status===observed[i].status&&o.bodySha256===observed[i].bodySha256&&o.failedClosed===observed[i].failedClosed,blockedFetchCountMatch:o.blockedFetch===observed[i].blockedFetch,readinessMockCountMatch:o.mockedPhotoReady===observed[i].mockedPhotoReady}))};
}
async function main(){
 let source;try{source=readFileSync(process.argv[2],'utf8');}catch(error){throw diagnostic('source-unavailable',error);}if(sha256(source)!==KNOWN_ACTIVE_SHA256)throw diagnostic('active-source-pin-mismatch');
 const result=await runDispatchProbe(source,{beforeSha:KNOWN_ACTIVE_SHA256,callSelectors:[{id:'legacy-handle',owner:'handle',parents:['makeCoserAdapter'],callee:'receiveWithDuoProofs'},{id:'outer-handle',owner:'handle',parents:['makeCoserAdapter2'],callee:'receiveTeamOnce',callSha:'38a5f7009646a035e9c24e4d1cb5858c5501c57b58738e3226d77bcc9a02eeba'}],
  cases:[{id:'submit-public-origin',action:'coserSubmit',method:'POST',origin:'https://2b-love.com'},{id:'submit-fixture-origin',action:'coserSubmit',method:'POST',origin:'https://fixture.invalid'},{id:'mine-public-origin',action:'coserMine',method:'POST',origin:'https://2b-love.com'},{id:'mine-get',action:'coserMine',method:'GET',origin:'https://2b-love.com'},{id:'submit-public-route-shape',action:'coserSubmit',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile'},{id:'mine-public-route-shape',action:'coserMine',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile'},{id:'submit-configured-route-fixture',action:'coserSubmit',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile',frontPayload:true,configuredCoser:true},{id:'mine-configured-route-fixture',action:'coserMine',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile',frontPayload:true,configuredCoser:true},{id:'submit-readiness-mock',action:'coserSubmit',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile',frontPayload:true,configuredCoser:true,mockReadiness:true},{id:'mine-readiness-mock',action:'coserMine',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile',frontPayload:true,configuredCoser:true,mockReadiness:true},{id:'submit-outer-release-ready',action:'coserSubmit',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile',frontPayload:true,configuredCoser:true,mockReadiness:true,releaseReady:true},{id:'mine-outer-release-ready',action:'coserMine',method:'POST',origin:'https://2b-love.com',host:'public',tenant:'tuibile',frontPayload:true,configuredCoser:true,mockReadiness:true,releaseReady:true}]});
 process.stdout.write(JSON.stringify({activeVersion:KNOWN_ACTIVE_VERSION,...result},null,2)+'\n');if(result.diagnostic)process.exitCode=2;
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url)main().catch(error=>{const e=error instanceof ProbeFailure?error:diagnostic('unexpected-probe-failure',error);process.stderr.write(JSON.stringify({diagnostic:e.label,errorType:e.errorType,missingGlobal:e.missingGlobal})+'\n');process.exitCode=1;});
