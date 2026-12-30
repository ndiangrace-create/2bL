// Compose only independently approved exact candidates from their one pinned common active source.
// All source material stays within ephemeral runner; no network or production writes.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {plan} from './overlay-active-agreement.mjs';
const require=createRequire(import.meta.url),acorn=require(process.env.ACORN_PATH||'acorn');
const sha=s=>createHash('sha256').update(s).digest('hex');
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
let step='INPUT';
const at=id=>{step=id;};
try{
 const [activePath,referencePath,dynamicCandidatePath,coserOverlayPath,coserHandlerPath,outPath]=process.argv.slice(2);
 assert.ok(activePath&&referencePath&&dynamicCandidatePath&&coserOverlayPath&&coserHandlerPath&&outPath);
 assert.ok([activePath,referencePath,dynamicCandidatePath,coserOverlayPath,coserHandlerPath].every(v=>path.resolve(v)!==path.resolve(outPath)));
 const read=p=>{const b=fs.readFileSync(p),s=b.toString('utf8');assert.ok(Buffer.from(s).equals(b));return s;};
 const active=read(activePath),reference=read(referencePath),dynamicCandidate=read(dynamicCandidatePath),coserOverlay=read(coserOverlayPath),handler=read(coserHandlerPath);
 at('COMMON_ACTIVE_PIN');assert.equal(sha(active),'0e88caab6f1885d4791e5084048d6d1bbdc4aff45a5f1f81a79d2c83acc63c9e');
 at('COSER_SOURCE_PINS');assert.equal(gitBlob(coserOverlay),'2ea8de681d3cee43c5f3406513ffa17f62e6ba95');assert.equal(gitBlob(handler),'ceecacce1045bd2dc45b3cffd814f064ead7efeb');
 const {overlayCoserEmail}=await import(pathToFileURL(path.resolve(coserOverlayPath)).href);
 at('DYNAMIC_STANDALONE');let dEdits;
 const d=plan(active,reference,dynamicCandidate,{live:true,onEdits:e=>{dEdits=e;}});
 assert.equal(d.outputHash,'7b6138ef0dc85f242bbc5190ba147e302b7c6fca2dce4890c5e3653c4ad00a38');assert.equal(d.reversible,true);assert.equal(dEdits.length,10);
 at('COSER_STANDALONE');const coser=overlayCoserEmail(active,handler);assert.equal(sha(coser),'0b2306ad3b9423cd9cc42cfdf8dbd0082bb8bc53179e9e8fa3ece1372e5b896b');
 // The two exact insertions are derived from the reviewed pinned Coser overlay, never inferred from source drift.
 const post=[...active.matchAll(/async\s+function\s+routePost\s*\([^()]*\)\s*\{/g)];
 const route=[...active.matchAll(/case\s+["']previewVendorRegistrationEmail["']\s*:\s*return\s+hPreviewVendorRegistrationEmail\s*\(\s*env\s*,\s*b\s*\)\s*;/g)];
 assert.equal(post.length,1);assert.equal(route.length,1);
 const cEdits=[{start:post[0].index,end:post[0].index,old:'',text:handler+'\n',name:'coser-handler'},{start:route[0].index,end:route[0].index,old:'',text:'case "previewCoserRegistrationEmail": return hPreviewCoserRegistrationEmail(env,b);\n    case "sendCoserRegistrationEmail": return hSendCoserRegistrationEmail(env,b);\n    ',name:'coser-dispatch'}];
 function apply(edits){
  let result='',cursor=0;const inverse=[];
  for(const e of [...edits].sort((x,y)=>x.start-y.start||x.end-y.end)){
   assert.ok(Number.isSafeInteger(e.start)&&Number.isSafeInteger(e.end)&&e.end>=e.start&&e.start>=cursor);
   assert.equal(active.slice(e.start,e.end),e.old);
   result+=active.slice(cursor,e.start);const start=result.length;result+=e.text;
   inverse.push({start,end:start+e.text.length,old:e.old,added:e.text,group:e.group});cursor=e.end;
  }
  return {out:result+active.slice(cursor),inverse};
 }
 function undo(result,edits){for(const e of [...edits].reverse()){assert.equal(result.slice(e.start,e.end),e.added);result=result.slice(0,e.start)+e.old+result.slice(e.end);}return result;}
 at('INDEPENDENT_PROVENANCE');assert.equal(apply(dEdits).out,d.out);assert.equal(apply(cEdits).out,coser);
 at('CROSS_FEATURE_DISJOINT');for(const a of dEdits)for(const b of cEdits){assert.ok(b.start<a.start||b.start>a.end);}
 const all=[...dEdits.map(e=>({...e,group:'dynamic'})),...cEdits.map(e=>({...e,group:'coser'}))];
 const combined=apply(all);
 at('INDEPENDENT_INVERSES');assert.equal(undo(combined.out,combined.inverse),active);assert.equal(undo(combined.out,combined.inverse.filter(e=>e.group==='coser')),d.out);assert.equal(undo(combined.out,combined.inverse.filter(e=>e.group==='dynamic')),coser);
 at('SYNTAX');acorn.parse(combined.out,{ecmaVersion:'latest',sourceType:'module'});
 at('OUTPUT');fs.writeFileSync(outPath,combined.out,{flag:'wx',mode:0o600});
 console.log(JSON.stringify({inputHash:sha(active),dynamicOnlyHash:d.outputHash,coserOnlyHash:sha(coser),combinedHash:sha(combined.out),dynamicEdits:dEdits.length,coserEdits:cEdits.length,disjoint:true,independentInverses:true,reversible:true}));
}catch{console.error('COMBINED_REJECTED:'+step);process.exitCode=1;}
