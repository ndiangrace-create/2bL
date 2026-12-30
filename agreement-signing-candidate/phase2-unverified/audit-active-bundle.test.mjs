import assert from 'node:assert/strict';import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {execFileSync} from 'node:child_process';import {sha256} from './active-bundle-anchor.mjs';
const dir=mkdtempSync(join(tmpdir(),'2bl-synthetic-anchor-cli-'));
try{
 const source="function auth(){return 'SYNTHETIC_SECRET'} function hRegister(env,p){return dbRpc(env,'commit_market_registration',p)}";
 const src=join(dir,'source.mjs'),manifest=join(dir,'manifest.json'),out=join(dir,'candidate.mjs'),verified=join(dir,'verified.mjs');
 writeFileSync(src,source);const spec={beforeSha:sha256(source),preserveOwners:['auth'],replacements:[{id:'rpc',owner:'hRegister',anchor:"dbRpc(env,'commit_market_registration',p)",edit:{mode:'replace',text:'wrapped(env,p)'}}]};
 writeFileSync(manifest,JSON.stringify(spec));
 const cli=(...args)=>execFileSync(process.execPath,['audit-active-bundle.mjs',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
 const report=JSON.parse(cli('inspect',src,manifest));assert.equal(report.anchors[0].count,1);assert.ok(!JSON.stringify(report).includes('SYNTHETIC_SECRET'));
 const patch=JSON.parse(cli('candidate',src,manifest,out));assert.ok(!JSON.stringify(patch).includes('wrapped(env,p)'));assert.equal(readFileSync(src,'utf8'),source);
 assert.equal(readFileSync(out,'utf8'),source.replace("dbRpc(env,'commit_market_registration',p)",'wrapped(env,p)'));
 assert.throws(()=>cli('candidate',src,manifest,out));assert.throws(()=>cli('candidate',src,manifest,src));assert.throws(()=>cli('verify-candidate',src,manifest,verified));
 writeFileSync(manifest,JSON.stringify({...spec,afterSha:patch.afterSha}));assert.equal(JSON.parse(cli('verify-candidate',src,manifest,verified)).afterSha,patch.afterSha);assert.equal(readFileSync(verified,'utf8'),readFileSync(out,'utf8'));
 console.log('PASS private CLI inspect/hash-only diagnostics, non-overwrite candidate, reviewed deterministic output SHA');
}finally{rmSync(dir,{recursive:true,force:true});}
