// Private same-baseline canonical submission + independent review/payment composition.
// No deployment, raw source logging, or external data. Verify reviewed source/helper blobs.
import {readFileSync,writeFileSync} from 'node:fs';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';import {parse} from 'acorn';
import {composeCanonicalCoser} from './canonical-coser-submit-overlay.mjs';import {sha256} from './active-bundle-anchor.mjs';import {KNOWN_ACTIVE_SHA256} from './active-provenance.mjs';
const FILES={'review-overlay.mjs':'b6eba7a20ee2662c79fc5e858cbc5c628221241a','notice-handlers.js':'cbb4e452cb21b4450b6c863e905d5ff96abc74f2','generic-review-handlers.js':'8c2b8a4d66cb0a1c48db3a7bf0760f35e86a22ed'};
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
export function combineDisjoint(source,groups){
 const flat=groups.flatMap(g=>g.edits.map(e=>({group:g.name,label:e.label??e.id,start:e.start,end:e.end,original:e.original,replacement:e.replacement??e.text})));
 flat.sort((a,b)=>a.start-b.start||a.end-b.end);
 for(let i=0;i<flat.length;i++){const e=flat[i];if(source.slice(e.start,e.end)!==e.original||i&&(e.start<flat[i-1].end||e.start===flat[i-1].start))throw Error('PAIR_SPANS_OVERLAP_OR_MISMATCH');}
 let cursor=0,out='',shift=0;const inverse=[];
 for(const e of flat){out+=source.slice(cursor,e.start)+e.replacement;inverse.push({...e,outputStart:e.start+shift,outputEnd:e.start+shift+e.replacement.length});shift+=e.replacement.length-(e.end-e.start);cursor=e.end;}out+=source.slice(cursor);parse(out,{ecmaVersion:'latest',sourceType:'module'});
 const undo=(predicate)=>{let r=out;for(const e of [...inverse].reverse().filter(predicate))r=r.slice(0,e.outputStart)+e.original+r.slice(e.outputEnd);return r;};
 if(undo(()=>true)!==source)throw Error('PAIR_FULL_INVERSE');
 for(const g of groups){if(undo(e=>e.group!==g.name)!==g.candidate)throw Error('PAIR_STANDALONE_INVERSE');}
 return {candidate:out,report:{beforeSha:sha256(source),afterSha:sha256(out),exactInverse:true,standaloneInverse:true,editCount:flat.length,groups:groups.map(g=>({name:g.name,sha256:sha256(g.candidate),editCount:g.edits.length}))}};
}
export async function composeCanonicalPair(source,reviewDir,exportDir){
 if(sha256(source)!==KNOWN_ACTIVE_SHA256)throw Error('PAIR_PIN');
 const data={};for(const [n,h] of Object.entries(FILES)){data[n]=readFileSync(join(reviewDir,n),'utf8');if(gitBlob(data[n])!==h)throw Error('PAIR_REVIEW_BLOB_PIN');}
 const review=await import(pathToFileURL(resolve(reviewDir,'review-overlay.mjs')).href);
 const first=composeCanonicalCoser(source),edits=review.canonicalCoserReviewEdits(source,data['notice-handlers.js'],data['generic-review-handlers.js'],{expectedSha:KNOWN_ACTIVE_SHA256}),second=review.applyCanonicalCoserReview(source,edits);
 const groups=[{name:'canonical-submission',...first},{name:'canonical-review-payment',candidate:second,edits}];
 if(exportDir){const ef={'active-export-overlay.mjs':'9cedde32f8157395913f8e35776bcb4356bef29d','full-export.mjs':'cbbc9a720b5b5caef2028ac5163f551654f01a31','native-binding.mjs':'12c828f2da5e69c7efb563f29efec8b55f033b8b'},d={};
 for(const [n,h] of Object.entries(ef)){d[n]=readFileSync(join(exportDir,n),'utf8');if(gitBlob(d[n])!==h)throw Error('PAIR_EXPORT_BLOB_PIN');}
 const ex=await import(pathToFileURL(resolve(exportDir,'active-export-overlay.mjs')).href);let ee;
 const third=ex.fullExportOverlay(source,d['full-export.mjs'],d['native-binding.mjs'],{onEdits:e=>{if(ee!==undefined)throw Error('PAIR_EXPORT_PROVENANCE');ee=e;}});
 if(!third.meta?.exactInverse||third.meta?.edits!==2||!Array.isArray(ee)||ee.length!==2||sha256(third.out)!=='2a31a30b0522eb298b26674be5e4de6e4a6edc14f03ac9cb5ca5a42cd87a0073')throw Error('PAIR_EXPORT_STANDALONE');
 groups.push({name:'protected-full-export',candidate:third.out,edits:ee});}
 return combineDisjoint(source,groups);
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 try{const [mode,input,reviewDir,output,exportDir]=process.argv.slice(2);if(!['inspect','candidate'].includes(mode))throw Error('PAIR_MODE');const r=await composeCanonicalPair(readFileSync(input,'utf8'),reviewDir,exportDir);
 if(mode==='candidate'){if(!output||resolve(output)===resolve(input))throw Error('PAIR_OUTPUT');writeFileSync(output,r.candidate,{mode:0o600,flag:'wx'});}console.log(JSON.stringify(r.report));}
 catch(e){const safe=/^(?:PAIR|CANONICAL|COSER_REVIEW)_[A-Za-z0-9_]+$/.test(e?.message??'')?e.message:'PAIR_BLOCKED';console.log(JSON.stringify({ok:false,diagnostic:safe}));process.exitCode=2;}
}
