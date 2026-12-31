import {createHash} from 'node:crypto';import {parse} from 'acorn';
import {nativeRecipe} from './signing-overlay-recipe.mjs';
import {patchActiveBundle} from './active-bundle-anchor.mjs';
import {canonicalCoserDateSigningEdits} from './coser-date-signing-overlay.mjs';
import {genericHeldEdits} from './generic-held-overlay.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex'),AST={ecmaVersion:'latest',sourceType:'module'};
function compose(source,groups){
 let out='',pos=0,shift=0,inv=[];
 const edits=groups.flat().sort((a,b)=>a.start-b.start||a.end-b.end);
 for(let i=0;i<edits.length;i++){const e=edits[i];if(e.start<pos||i&&e.start===edits[i-1].start||source.slice(e.start,e.end)!==e.original)throw Error('SIGNING_COMPOSE_OVERLAP');out+=source.slice(pos,e.start)+e.replacement;inv.push({...e,start:e.start+shift,end:e.start+shift+e.replacement.length});shift+=e.replacement.length-(e.end-e.start);pos=e.end}
 out+=source.slice(pos);parse(out,AST);let back=out;for(const e of inv.reverse())back=back.slice(0,e.start)+e.original+back.slice(e.end);if(back!==source)throw Error('SIGNING_COMPOSE_INVERSE');return out;
}
export function composeSigningResume(source,opts,{attendanceOverlay=null,dynamicOverlay=null,exportOverlay=null}={}){
 const n=nativeRecipe(source,opts),np=patchActiveBundle(source,n);
 const native=np.report.edits.map(e=>({label:e.id,start:e.start,end:e.end,original:source.slice(e.start,e.end),replacement:n.replacements.find(x=>x.id===e.id).edit.text}));
 if(compose(source,[native])!==np.candidateSource)throw Error('SIGNING_NATIVE_INVERSE');
 const c=canonicalCoserDateSigningEdits(source),coser=c.edits;
 if(compose(source,[coser])!==c.candidate)throw Error('SIGNING_COSER_INVERSE');
 let att=[];let a=null;if(attendanceOverlay){a=attendanceOverlay(source,{onEdits:e=>att=e});if(compose(source,[att])!==a.candidate)throw Error('SIGNING_ATTENDANCE_INVERSE')}
 let dyn=[];let d=null;if(dynamicOverlay){d=dynamicOverlay(source,{onEdits:e=>dyn=e});const output=d.candidate??d.out;if(typeof output!=='string'||compose(source,[dyn])!==output)throw Error('SIGNING_DYNAMIC_INVERSE')}
 let exp=[];let e=null;if(exportOverlay){e=exportOverlay(source,{onEdits:x=>exp=x});const output=e.candidate??e.out;if(typeof output!=='string'||compose(source,[exp])!==output)throw Error('SIGNING_EXPORT_INVERSE');}
 const generic=genericHeldEdits(source);if(compose(source,[generic.edits])!==generic.candidate)throw Error('SIGNING_GENERIC_HOLD_INVERSE');const candidate=compose(source,[native,coser,att,dyn,generic.edits,exp]);return {candidate,report:{inputSha:sha(source),outputSha:sha(candidate),nativeSha:sha(np.candidateSource),coserSha:sha(c.candidate),attendanceSha:a?sha(a.candidate):null,nativeEdits:native.length,genericHeldEdits:generic.edits.length,genericHeldSha:generic.outputSha,coserEdits:coser.length,attendanceEdits:att.length,exportEdits:exp.length,exportSha:e?sha(e.candidate??e.out):null,dynamicEdits:dyn.length,dynamicSha:d?sha(d.candidate??d.out):null,exactInverse:true}};
}
