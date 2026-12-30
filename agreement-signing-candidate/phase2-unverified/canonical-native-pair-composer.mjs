// Private same-baseline canonical submission + independent review/payment composition.
// No deployment, raw source logging, or external data. Verify reviewed source/helper blobs.
import {readFileSync,writeFileSync} from 'node:fs';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';import {parse} from 'acorn';
import {composeCanonicalCoser} from './canonical-coser-submit-overlay.mjs';import {sha256} from './active-bundle-anchor.mjs';import {KNOWN_ACTIVE_SHA256} from './active-provenance.mjs';
const FILES={'review-overlay.mjs':'585bf867364e7e704e5db9e4ba4a449c72ad1ae7','notice-handlers.js':'cbb4e452cb21b4450b6c863e905d5ff96abc74f2','generic-review-handlers.js':'5155410f66f4448a59808db71ef4c4e62b7d0e54'};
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
export async function composeCanonicalPair(source,reviewDir){
 if(sha256(source)!==KNOWN_ACTIVE_SHA256)throw Error('PAIR_PIN');
 const data={};for(const [n,h] of Object.entries(FILES)){data[n]=readFileSync(join(reviewDir,n),'utf8');if(gitBlob(data[n])!==h)throw Error('PAIR_REVIEW_BLOB_PIN');}
 const review=await import(pathToFileURL(resolve(reviewDir,'review-overlay.mjs')).href);
 const first=composeCanonicalCoser(source),edits=review.canonicalCoserReviewEdits(source,data['notice-handlers.js'],data['generic-review-handlers.js'],{expectedSha:KNOWN_ACTIVE_SHA256}),second=review.applyCanonicalCoserReview(source,edits);
 return combineDisjoint(source,[{name:'canonical-submission',...first},{name:'canonical-review-payment',candidate:second,edits}]);
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 try{const [mode,input,reviewDir,output]=process.argv.slice(2);if(!['inspect','candidate'].includes(mode))throw Error('PAIR_MODE');const r=await composeCanonicalPair(readFileSync(input,'utf8'),reviewDir);
 if(mode==='candidate'){if(!output||resolve(output)===resolve(input))throw Error('PAIR_OUTPUT');writeFileSync(output,r.candidate,{mode:0o600,flag:'wx'});}console.log(JSON.stringify(r.report));}
 catch(e){const safe=/^(?:PAIR|CANONICAL|COSER_REVIEW)_[A-Za-z0-9_]+$/.test(e?.message??'')?e.message:'PAIR_BLOCKED';console.log(JSON.stringify({ok:false,diagnostic:safe}));process.exitCode=2;}
}
