import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,unlinkSync,copyFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const arg=process.argv[2];
assert.ok(arg,'Private input module path required');
const src=readFileSync(arg,'utf8');
const hash=createHash('sha256').update(src).digest('hex');
assert.match(src,/async function issueMemberToken\b[\s\S]*?\bmember_id\s*:/);
const id=randomUUID();
const baseline='./.native-check-baseline-'+id+'.mjs',entry='./.native-check-entry-'+id+'.mjs',packagePath='./.native-check-bundle-'+id+'.mjs';
const aliases='\nexport {dbRpc as coserNativeDbRpc,verifyMemberSessionToken as coserNativeVerifyMember,loadFreshAdminAuthorization as coserNativeStaff,_authAllowsSession as coserNativeSessionScope};\n';
try {
 writeFileSync(baseline,src+aliases,{mode:0o600,flag:'wx'});
 writeFileSync(entry,readFileSync('./worker-entry.mjs','utf8').replace('./candidate-base-exports.mjs',baseline),{mode:0o600,flag:'wx'});
 execFileSync('../node_modules/.bin/esbuild',[entry,'--bundle','--format=esm','--platform=neutral','--target=es2022','--log-level=error','--outfile='+packagePath]);
 const [{default:base},{default:next}]=await Promise.all([import(baseline),import(packagePath)]);
 const env={};const ctx={waitUntil(){}};const url='https://test.invalid/?';
 for(const [qs,method,body] of [
  ['', 'GET'],['action=getSessions','OPTIONS'],['action=memberEmailPhoneLogin','GET'],
  ['action=groupBuySessions','OPTIONS'],['action=verifyAdmin','OPTIONS'],
  ['action=getSessions','POST',{}],['action=getSiteConfig','OPTIONS'],['unrecognized=1','GET'],
 ]){
  const opts={method,...(body?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})};
  const [left,right]=await Promise.all([base.fetch(new Request(url+qs,opts),env,ctx),next.fetch(new Request(url+qs,opts),env,ctx)]);
  assert.equal(left.status,right.status);
  assert.deepEqual(Object.fromEntries(left.headers),Object.fromEntries(right.headers));
  assert.equal(await left.text(),await right.text());
 }
 const domain='&tenant=tuibile&sessionId=SES_46f5567c897d42a181d6';
 const shut=await next.fetch(new Request(url+'action=coserSettings'+domain),env,ctx);
 assert.equal((await shut.json()).readiness.enabled,false);
 const mistaken=await next.fetch(new Request(url+'action=coserSettings&tenant=tuibile&sessionId=SES_bf847a1e79114d31a87d'),env,ctx);
 assert.equal(mistaken.status,404);
 for(const action of ['coserPhoto','coserSubmit','coserDuoProof','coserDuoConfirm']){
  const req=new Request(url+'action='+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:'SES_46f5567c897d42a181d6'})});
  assert.equal((await next.fetch(req,env,ctx)).status,503);
 }
 // These legacy actions stay disabled even when all public configuration gates match.
 const enabled={COSER_NATIVE_MODE:'configured',COSER_APPROVED_SESSION:'SES_46f5567c897d42a181d6',SUPABASE_URL:'https://douhmxipedgpfbvfynbq.supabase.co'};
 for(const action of ['coserDuoStart','coserDuoStatus','coserDuoPrepare','coserDuoMailSend','coserDuoMailConfirm','coserDuoProof','coserDuoConfirm']){
  const req=new Request(url+'action='+action,{method:'POST',body:'not examined'});
  assert.equal((await next.fetch(req,enabled,ctx)).status,503);
 }
 const adminOnly=await next.fetch(new Request(url+'action=coserSettings'+domain),enabled,ctx);
 assert.equal((await adminOnly.json()).readiness.enabled,false);
 for(const action of ['coserPhoto','coserSubmit']){
  const req=new Request(url+'action='+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:'SES_46f5567c897d42a181d6'})});
  assert.equal((await next.fetch(req,enabled,ctx)).status,503);
 }
 assert.equal(typeof next.scheduled,'function');
 if(process.argv[3])copyFileSync(packagePath,process.argv[3],1);
 console.log(JSON.stringify({status:'pass',mode:'route fixtures; no production requests',sourceSha256:hash,originalRoutesUnchanged:8,waitingRoomClosed:true,vendorSessionUnaffected:true,closedPostPaths:4,retiredOnlineIdentityActions:7,adminOnlyPublicClosed:true}));
}finally{
 for(const f of [baseline,entry,packagePath])try{unlinkSync(f)}catch{}
}
