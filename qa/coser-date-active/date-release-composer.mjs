// Exact active date submit/staff + owner-only full export date projection disjoint source spans.
import {readFileSync,writeFileSync} from 'node:fs';import {resolve,join} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';import {parse} from 'acorn';import {coserNativeDateEdits} from './date-worker-overlay.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),blob=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0').update(x).digest('hex');
const BASE='2ee898e6bce6a5adc07b757c3b6c019e95eb0f0ede92eebe1d6305d5271499b0',EXPORT='ff92bf6c76e20886f7db7996a5f6c7d2eae21b8549d1476b66d389a2a5b51b44',EXPORT_BLOB='7b7f2f33536456a209e3741b3c8729ba361fab34';
export async function composeDateRelease(source,exportDir){
 if(sha(source)!==BASE)throw Error('DATE_PAIR_PIN');const a=coserNativeDateEdits(source);
 const p=join(exportDir,'export-date-overlay.mjs');if(blob(readFileSync(p,'utf8'))!==EXPORT_BLOB)throw Error('DATE_PAIR_EXPORT_PIN');const mod=await import(pathToFileURL(resolve(p)).href);let ee;
 const b=mod.exportDateEdits(source,{onEdits:v=>{if(ee!==undefined)throw Error('DATE_PAIR_EXPORT_EDITS');ee=v;}});
 if(!b.meta?.exactInverse||b.meta?.edits!==2||sha(b.out)!==EXPORT||!Array.isArray(ee)||ee.length!==2)throw Error('DATE_PAIR_EXPORT_INVERSE');
 const groups=[{name:'native-availability-assignment',candidate:a.candidate,edits:a.edits},{name:'owner-full-export-dates',candidate:b.out,edits:ee}];
 const flat=groups.flatMap(g=>g.edits.map(e=>({...e,group:g.name}))).sort((x,y)=>x.start-y.start||x.end-y.end);
 let pos=0,out='',shift=0,inverse=[];
 for(let i=0;i<flat.length;i++){const e=flat[i];if(source.slice(e.start,e.end)!==e.original||e.start<pos||(i&&e.start===flat[i-1].start))throw Error('DATE_PAIR_OVERLAP');out+=source.slice(pos,e.start)+e.replacement;inverse.push({...e,start:e.start+shift,end:e.start+shift+e.replacement.length});shift+=e.replacement.length-(e.end-e.start);pos=e.end;}out+=source.slice(pos);parse(out,{sourceType:'module',ecmaVersion:'latest'});
 const undo=predicate=>{let s=out;for(const e of [...inverse].reverse().filter(predicate))s=s.slice(0,e.start)+e.original+s.slice(e.end);return s;};
 if(undo(()=>true)!==source)throw Error('DATE_PAIR_INVERSE');for(const g of groups)if(undo(e=>e.group!==g.name)!==g.candidate)throw Error('DATE_PAIR_STANDALONE');
 return {candidate:out,report:{inputSha:BASE,outputSha:sha(out),exactInverse:true,standaloneInverse:true,editCount:flat.length,groups:groups.map(g=>({name:g.name,sha:sha(g.candidate),edits:g.edits.length}))}};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){try{const [,,input,exportDir,output]=process.argv;const r=await composeDateRelease(readFileSync(input,'utf8'),exportDir);if(output)writeFileSync(output,r.candidate,{flag:'wx',mode:0o600});console.log(JSON.stringify(r.report));}catch(e){console.log(JSON.stringify({passed:false,diagnostic:/^DATE_[A-Za-z0-9_]+$/.test(e?.message||'')?e.message:'DATE_PAIR_BLOCKED'}));process.exitCode=2;}}
