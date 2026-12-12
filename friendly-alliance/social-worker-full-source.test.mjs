// Run from a full git checkout: node --test friendly-alliance/social-worker-full-source.test.mjs
// No Worker execution or external API calls. A shallow checkout must fetch the pinned baseline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {patchVerifiedWorker,blobSha,BASE_BLOB} from './social-worker-safety-patch.mjs';
const base='bdab57abd182660cf1f8070ff9ce64d431ac4225';
const source=execFileSync('git',['show',base+':worker.js'],{encoding:'utf8',maxBuffer:4*1024*1024});
assert.equal(blobSha(source),BASE_BLOB);
const patched=patchVerifiedWorker(source);
function extract(start,end){const a=patched.indexOf(start),b=patched.indexOf(end,a);assert.ok(a>=0&&b>a);return patched.slice(a,b);}
const begin=extract('async function socialBeginPublishAttempt(','\nfunction socialReadyMentions(');
test('whole patched Worker parses as ESM',()=>{
 const dir=mkdtempSync(join(tmpdir(),'2bl-worker-check-'));
 try{const file=join(dir,'worker.mjs');writeFileSync(file,patched);execFileSync(process.execPath,['--check',file]);}finally{rmSync(dir,{recursive:true,force:true});}
});
for(const status of ['failed','unknown','processing','published'])test('existing '+status+' never reclaimed',async()=>{
 let writes=0;
 const f=new Function('dbGet','dbInsert','dbUpdateReturning','SOCIAL_TENANT_ID','genId','nowIso',begin+';return socialBeginPublishAttempt;')(
 async()=>[{status}],async()=>{writes++;return {}},async()=>{writes++;return [{}]},'tuibile',()=> 'x',()=> '2026-12-13');
 assert.equal(await f({}, {id:'p'},'facebook'),null);assert.equal(writes,0);
});
for(const clash of [false,true])test(clash?'concurrent insert fails closed':'new platform attempt can be claimed',async()=>{
 const f=new Function('dbGet','dbInsert','SOCIAL_TENANT_ID','genId','nowIso',begin+';return socialBeginPublishAttempt;')(
 async()=>[],async()=>{if(clash)throw Error('duplicate');return {id:'new'}},'tuibile',()=> 'x',()=> '2026-12-13');
 assert.deepEqual(await f({}, {id:'p'},'facebook'),clash?null:{id:'new'});
});
test('published status without remote id cannot be treated as success',async()=>{
 const code=extract('async function socialPublishPlatform(','\nasync function cronSocialPublish(');
 const f=new Function('socialBeginPublishAttempt','dbGet','SOCIAL_TENANT_ID',code+';return socialPublishPlatform;')(async()=>null,async()=>[{status:'published',remote_id:null}],'tuibile');
 assert.equal((await f({}, {id:'p'}, {},'facebook','')).ok,false);
});
