import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,unlinkSync,copyFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const [root,file,out]=process.argv.slice(2);
const candidate=resolve(root,'coser-protected-candidate'),fx=resolve(root,'verification/huanri-contest-pricing');
const {patchContestFinanceNative,originalTransferProfileExport}=await import(pathToFileURL(resolve(fx,'apply-contest-finance-native.mjs')).href);
const native=resolve(candidate,'2bl-coser-native-release'),wire=resolve(candidate,'2bl-coser-worker-wire'),combined=resolve(candidate,'2bl-coser-combined');
for (const [from,folder,to=from] of [
 ['native-bindings.contest-finance.candidate.mjs',native,'native-bindings.mjs'],['solo-protected-profile.mjs',native],
 ['staff-bridge.contest-finance.candidate.mjs',wire,'staff-bridge.mjs'],['staging-bridge.contest-finance.candidate.mjs',wire,'staging-bridge.mjs'],
 ['worker-adapter.solo.candidate.mjs',combined,'worker-adapter.mjs'],
 ...['pricing-rpc-binding.mjs','solo-pricing-rpc.mjs','solo-entry.mjs','bind-contest-finance.mjs','contest-native-finance.mjs','contest-payment-view.mjs'].map(x=>[x,combined])])
 copyFileSync(resolve(fx,from),resolve(folder,to));
const src=readFileSync(file,'utf8'),hash=x=>createHash('sha256').update(x).digest('hex');
for (const fn of ['dbRpc','verifyMemberSessionToken','loadFreshAdminAuthorization','_authAllowsSession','_paymentSnapshotFromProfile','getSessionRow','dbGet'])
 assert.equal((src.match(new RegExp('\\bfunction '+fn+'\\s*\\(','g'))||[]).length,1,'Current live symbol differs: '+fn);
const suffix=randomUUID();
const files=['live','working','entry','bundle'].map(n=>resolve(native,'.huanri-'+n+'-'+suffix+'.mjs'));
try{
 const [baseline,patched,entry,outfile]=files;
 writeFileSync(baseline,src,{mode:0o600,flag:'wx'});
 writeFileSync(patched,patchContestFinanceNative(src)+originalTransferProfileExport+
  '\nexport {dbRpc as coserNativeDbRpc,verifyMemberSessionToken as coserNativeVerifyMember,loadFreshAdminAuthorization as coserNativeStaff,_authAllowsSession as coserNativeSessionScope};\n',{mode:0o600,flag:'wx'});
 let layer=readFileSync(resolve(fx,'worker-entry.contest-finance.candidate.mjs'),'utf8');
 const search=' if(!action.startsWith(\'coser\'))return nativeBase.fetch(req,env,ctx);';
 assert.equal(layer.split(search).length,2);
 // Default-off preserves the whole original Coser experience, not a fake closed replacement.
 layer=layer.replace(search,` if(!action.startsWith('coser')||env.COSER_CONTEST_RELEASE_READY!=='true')return nativeBase.fetch(req,env,ctx);`)
  .replace('./candidate-base-exports.mjs','./'+patched.split('/').at(-1));
 // Keep the current production scheduler exactly as-is.
 const start=layer.indexOf('scheduled(ev,env,ctx){'), stop=layer.indexOf('fetch(req,env,ctx){',start);
 assert.ok(start>0&&stop>start);
 layer=layer.slice(0,start)+layer.slice(stop);
 writeFileSync(entry,layer,{mode:0o600,flag:'wx'});
 execFileSync(resolve(candidate,'node_modules/.bin/esbuild'),[entry,'--bundle','--format=esm','--platform=neutral','--target=es2022','--log-level=error','--outfile='+outfile],{stdio:'ignore'});
 const [{default:old},{default:next}]=await Promise.all([import(baseline),import(outfile)]);
 assert.equal(typeof next.scheduled,typeof old.scheduled);
 const ctx={waitUntil(){}};
 const base='https://test.invalid/?tenant=tuibile&';
 const scoped='&sessionId=SES_46f5567c897d42a181d6';
 const cases=[['','GET'],['action=getSessions','OPTIONS'],['action=memberEmailPhoneLogin','GET'],['action=groupBuySessions','OPTIONS'],['action=verifyAdmin','OPTIONS'],['action=getSessions','POST',{}],['action=getSiteConfig','OPTIONS'],['unrecognized=1','GET'],
 ['action=coserSettings'+scoped,'GET'],['action=coserSettings&sessionId=SES_bf847a1e79114d31a87d','GET'],
 ['action=coserDuoProof','POST',{}],['action=coserSubmit','POST',{}]];
 for(const [qs,method,body] of cases){
  const opt={method,...(body?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})};
  const [left,right]=await Promise.all([old.fetch(new Request(base+qs,opt),{},ctx),next.fetch(new Request(base+qs,opt),{},ctx)]);
  assert.equal(left.status,right.status);assert.deepEqual(Object.fromEntries(left.headers),Object.fromEntries(right.headers));assert.equal(await left.text(),await right.text());
 }
 for(const [qs,status,method,body] of [['action=coserSettings&sessionId=SES_bf847a1e79114d31a87d',404,'GET'],['action=coserPaymentRead',503,'POST',{}],['action=coserPaymentReport',503,'POST',{}],['action=coserDuoProof',503,'POST',{}]]){
  const opt={method,...(body?{body:JSON.stringify({tenant:'tuibile',sessionId:'SES_46f5567c897d42a181d6',...body}),headers:{'Content-Type':'application/json'}}:{})};
  const response=await next.fetch(new Request(base+qs,opt),{COSER_CONTEST_RELEASE_READY:'true'},ctx);
  assert.equal(response.status,status);
 }
 const candidateBytes=readFileSync(outfile);
 if(out)writeFileSync(out,candidateBytes,{mode:0o600,flag:'wx'});
 console.log(JSON.stringify({passed:true,baseSha256:hash(src),candidateSha256:hash(candidateBytes),retained:cases.length,closed:4}));
}finally{for(const file of files)try{unlinkSync(file)}catch{}}
