// Offline integration evidence only: never deploy or execute SQL.
import {readFile,writeFile,mkdir,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSharedStaticRelease} from './build-shared-static-release.mjs';
import {buildSharedSqlCandidate} from './build-shared-sql-candidate.mjs';
import {buildSharedWorker,REVIEWED_MAIN_BLOB} from './build-shared-worker.mjs';
import {REVIEWED_BLOB} from './build-social-worker.mjs';
import {reviewedAdminCommit,reviewedIntegratedMain} from './market-intel/patch-admin.mjs';

const allowedMain=Object.freeze([reviewedAdminCommit,reviewedIntegratedMain]);
const digest=b=>createHash('sha256').update(b).digest('hex');
const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const authPath='lib/admin-authorization.js';
const authBlob='c2969a7b58a33b55d271fb03326b80019be17796';
async function inventory(root,relative=''){
 const out={};
 for(const entry of await readdir(join(root,relative),{withFileTypes:true})){
  const p=relative?relative+'/'+entry.name:entry.name;
  if(p==='manifest.json')continue;
  if(entry.isDirectory())Object.assign(out,await inventory(root,p));
  else if(entry.isFile()){
   const b=await readFile(join(root,p));out[p]={sha256:digest(b),bytes:b.length};
  }else throw Error('Unexpected non-regular artifact: '+p);
 }
 return out;
}
export async function buildSharedRelease({mainRoot,candidateWorker,destination,reviewedCommit=reviewedAdminCommit}){
 if(!allowedMain.includes(reviewedCommit))throw Error('Unreviewed unified baseline');
 const mainSource=await readFile(join(mainRoot,'worker.js'),'utf8');
 const candidateSource=await readFile(candidateWorker,'utf8');
 const auth=await readFile(join(mainRoot,authPath));
 if(blob(auth)!==authBlob)throw Error('Reviewed authorization dependency changed');
 const worker=await buildSharedWorker({mainSource,candidateSource});
 const sql=await buildSharedSqlCandidate();
 const out=resolve(destination);
 // An existing destination is never reused. Failure leaves no root manifest.
 await mkdir(out,{mode:0o700});
 const statics=await buildSharedStaticRelease({mainRoot,destination:join(out,'static'),reviewedCommit});
 const parts={'backend/worker.mjs':worker,['backend/'+authPath]:auth,'database/additive.sql':sql};
 for(const [p,bytes] of Object.entries(parts)){
  const file=join(out,p);await mkdir(dirname(file),{recursive:true});
  await writeFile(file,bytes,{flag:'wx',mode:0o600});
 }
 const files=await inventory(out);
 for(const [p,expected] of Object.entries(statics.files)){
  if(JSON.stringify(files['static/'+p])!==JSON.stringify(expected))throw Error('Static candidate digest mismatch: '+p);
 }
 const manifest={kind:'shared-release-candidate',deployable:false,reviewedMain:reviewedCommit,
  workerInputs:{main:REVIEWED_MAIN_BLOB,candidate:REVIEWED_BLOB,authorization:authBlob},
  requires:['verify production schema and migration history','verify deployed Worker and routes','pause and drain publishers','verified backups and rollback plan','real PostgREST, AI, social review and P0 acceptance','explicit production authorization'],
  files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)))};
 await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
 return manifest;
}
export async function verifySharedRelease(root){
 if(!(await lstat(join(root,'manifest.json'))).isFile())throw Error('Invalid root manifest');
 const manifest=JSON.parse(await readFile(join(root,'manifest.json'),'utf8'));
 if(manifest.kind!=='shared-release-candidate'||manifest.deployable!==false||!allowedMain.includes(manifest.reviewedMain)||
    manifest.workerInputs?.main!==REVIEWED_MAIN_BLOB||manifest.workerInputs?.candidate!==REVIEWED_BLOB||manifest.workerInputs?.authorization!==authBlob||
    !manifest.files?.['backend/worker.mjs']||!manifest.files?.['backend/'+authPath]||!manifest.files?.['database/additive.sql']||!manifest.files?.['static/manifest.json'])
  throw Error('Invalid candidate manifest');
 const nested=JSON.parse(await readFile(join(root,'static/manifest.json'),'utf8'));
 if(nested.kind!=='shared-static-candidate'||nested.deployable!==false||nested.reviewedMain!==manifest.reviewedMain)throw Error('Static baseline does not match unified candidate');
 const actual=await inventory(root);
 const keys=Object.keys(manifest.files).sort();
 if(JSON.stringify(keys)!==JSON.stringify(Object.keys(actual).sort()))throw Error('Artifact set mismatch');
 for(const p of keys)if(JSON.stringify(manifest.files[p])!==JSON.stringify(actual[p]))throw Error('Artifact digest mismatch: '+p);
 return manifest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,mainRoot,candidateWorker,destination,reviewedCommit]=process.argv;
 if(!mainRoot||!candidateWorker||!destination)throw Error('Provide reviewed main checkout, candidate Worker, new offline directory');
 await buildSharedRelease({mainRoot,candidateWorker,destination,reviewedCommit});
 await verifySharedRelease(destination);
 console.log('Verified unified offline candidate; NOT deployable');
}
