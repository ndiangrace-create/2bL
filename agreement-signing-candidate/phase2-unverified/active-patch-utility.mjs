// Safe source-pinned patch utility for an authorized downloaded ACTIVE Worker module graph.
// No current live source known here. No deployment. Requires reviewer-supplied exact anchors.
import {createHash} from 'node:crypto';
export const sha256=s=>createHash('sha256').update(s).digest('hex');
export function patchExactActiveModule(source,{beforeSha,afterSha,replacements,retainedAnchors=[]}){
 if(typeof source!=='string'||!(/^[a-f0-9]{64}$/.test(beforeSha??''))||sha256(source)!==beforeSha)
  throw Error('Active source hash mismatch; no patch applied');
 if(!Array.isArray(replacements)||!replacements.length||replacements.length>50)
  throw Error('Explicit reviewed anchors required');
 const counts=a=>source.split(a).length-1;
 const retained=retainedAnchors.map(a=>{if(typeof a!=='string'||!a||counts(a)<1)throw Error('Retained anchor not present');return [a,counts(a)]});
 // Every exact original anchor must be unique and non-overlapping before any output.
 const positions=replacements.map(({before,after})=>{
  if(typeof before!=='string'||!before||typeof after!=='string'||counts(before)!==1)throw Error('Ambiguous or absent active anchor');
  return {start:source.indexOf(before),end:source.indexOf(before)+before.length,after};
 }).sort((a,b)=>a.start-b.start);
 if(positions.some((p,i)=>i>0&&p.start<positions[i-1].end))throw Error('Overlapping anchors');
 let out='',cursor=0;
 for(const x of positions){out+=source.slice(cursor,x.start)+x.after;cursor=x.end;}out+=source.slice(cursor);
 for(const [a,n] of retained)if(out.split(a).length-1!==n)throw Error('Retained behavior marker changed');
 if(afterSha&&sha256(out)!==afterSha)throw Error('Reviewed output hash mismatch');
 return {source:out,beforeSha,afterSha:sha256(out),replacementCount:positions.length};
}
