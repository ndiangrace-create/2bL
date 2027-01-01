import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {prepareStagePhotoEntries} from './stage-photo-contract.mjs';
const [,,input,output]=process.argv;
const original=readFileSync(input,'utf8');
if(createHash('sha256').update(original).digest('hex')!=='99139e8d0c2327a50f39fbb518eea75b1031e28ac7fc9ab6c793205ca3df7398')throw Error('unreviewed baseline');
let s=original,changed=[],failed=[];
function once(name,old,replacement){
 const count=typeof old==='string'?s.split(old).length-1:[...s.matchAll(new RegExp(old.source,old.flags.includes('g')?old.flags:old.flags+'g'))].length;
 if(count!==1){failed.push(name+':'+count);return;}
 s=s.replace(old,replacement);changed.push(name);
}
function within(name,start,end,fn){
 const a=s.indexOf(start),b=s.indexOf(end,a+start.length);
 if(a<0||b<=a||s.indexOf(start,a+1)!==-1){failed.push('section-'+name);return;}
 const prev=s;s=s.slice(a,b);fn();s=prev.slice(0,a)+s+prev.slice(b);
}
once('versionSet','var DUO_REP_COMMON = "261231-1";','var DUO_REP_COMMON = new Set(["261231-1","270101-1"]);');
once('formalVersion', 'f?.version === DUO_REP_COMMON','DUO_REP_COMMON.has(f?.version)');
once('formalVersion2','formal?.version !== DUO_REP_COMMON','!DUO_REP_COMMON.has(formal?.version)');
once('declarationVersion','d.agreement?.version === DUO_REP_COMMON','DUO_REP_COMMON.has(d.agreement?.version)');
once('exportVersion','row.agreementVersion !== "261231-1"','!DUO_REP_COMMON.has(row.agreementVersion)');
once('soloStorageKind','var kinds8 = /* @__PURE__ */ new Set(["duo", "debut", "talent"]);','var kinds8 = /* @__PURE__ */ new Set(["duo", "debut", "talent","solo"]);');
within('activeAdapter','function makeCoserAdapter2(', 'function wireCoserStaging2(',()=>{once('prepareStageEntries',/const reviewed2 = \{\};\s*let duoInitialRefs = \[\], duoPerformers = \[\], teamOnce = false;\s*for \(const k of keys2\) \{/,match=>{
 return match.replace('for (const k of keys2) {',`if(deps.readiness?.stagePhotoUploadV1!==true&&keys2.some(k=>k!=='photographer'&&['d9549da1-98b8-489b-97b2-1cd43dcc654c','b6048be9-caa1-47d2-a382-5521ad5f261c','d40aa969-269f-4f20-8b51-63e25bbabe55','f1030eb6-6d8d-4bc3-ab09-cb7bb225cc16'].includes(p.agreements?.[k])))return {status:503,body:{ok:false,error:'出角照片收件暫未開放，請稍後重新整理'}};
        if(deps.readiness?.stagePhotoUploadV1===true){
          try{
            const entries=await prepareStagePhotoEntries({scope:{...scope4,requestId:p.requestId},entries:p.entries,enabled:true,
             verifyPhoto:async v=>(await deps.verifyAssets({...v,refs:{photo:v.photoRef}}))?.refs?.photo,
             saveSupplementalLink:deps.stagePhotoSupplement});
            p={...p,entries};
          }catch{return {status:400,body:{ok:false,error:'請核對出角照片與補充連結後再試'}};}
        }
        for (const k of keys2) {`);
});});
once('showLinkMode','normalizeShow2(p.entries[k], keys2.includes("duo"), k, deps.readiness?.photoLinks === true)','normalizeShow2(p.entries[k], keys2.includes("duo"), k, deps.readiness?.photoLinks === true && deps.readiness?.stagePhotoUploadV1 !== true)');
within('showVerify','function makeCoserAdapter2(', 'function wireCoserStaging2(',()=>{
 once('showVerifyAssets','if (deps.readiness?.photoLinks !== true) {','if (deps.readiness?.photoLinks !== true || deps.readiness?.stagePhotoUploadV1 === true) {');
});
once('publicReadiness','photographerAttendanceRegistrationEnabled:__blPhotoAttendanceReady} };','photographerAttendanceRegistrationEnabled:__blPhotoAttendanceReady,stagePhotoUploadV1:ready.stagePhotoUploadV1===true&&canPhoto} };');
once('soloValidateSignature','function validateSoloEntry(body, { photoLink: photoLink3, activityDate }) {','function validateSoloEntry(body, { photoLink: photoLink3, activityDate, stagePhotoUploadV1=false }) {');
once('soloValidateEvidence',/const externalPhotoUrl = photoLink3\(body.photoUrl\);\s*if \(!externalPhotoUrl\) err5\("photoUrl", "請提供有效的出角照片連結"\);/,'const externalPhotoUrl = stagePhotoUploadV1 ? null : photoLink3(body.photoUrl);\n if (!stagePhotoUploadV1&&!externalPhotoUrl) err5("photoUrl", "請提供有效的出角照片連結");\n if(stagePhotoUploadV1&&!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.photoRef||""))err5("photoRef","請上傳一張出角代表照");');
once('soloValidateReturn',/stageName: p\[input.publicAs\],\s*externalPhotoUrl/,'stageName: p[input.publicAs], ...(stagePhotoUploadV1?{}:{externalPhotoUrl})');
once('soloRecordPhoto',/return \{\s*privatePlayer: \{\s*\.\.\.p,\s*birth: input.birth\s*\},\s*review:/,'return { ...(stagePhotoUploadV1?{photoRef:body.photoRef}:{}), privatePlayer: {...p,birth:input.birth}, review:');
once('soloBindingSignature','function withSoloCandidate(core, { env, dbRpc: dbRpc2, photoLink: photoLink3, activityDate, sealPrivateProfile, retentionUntil }) {','function withSoloCandidate(core, { env, dbRpc: dbRpc2, photoLink: photoLink3, activityDate, sealPrivateProfile, retentionUntil, stagePhotoUploadV1=false }) {');
once('soloBindingValidation','return validateSoloEntry(body, { photoLink: photoLink3, activityDate });','return validateSoloEntry(body, { photoLink: photoLink3, activityDate, stagePhotoUploadV1 });');
once('soloNewRpc','return dbRpc2(env, "coser_stage_solo_protected", {','return dbRpc2(env, stagePhotoUploadV1?"coser_stage_solo_protected_photo":"coser_stage_solo_protected", { ...(stagePhotoUploadV1?{p_photo:q.record.photoRef}:{}),');
once('nativeModeFlag','const storage = linkMode ? {} : await makeNativePhotoStorage2(env, options);','const __blStagePhotoReady=await dbRpc2(env,"coser_stage_photo_upload_ready",{t:"tuibile",s:options.sessionId}).then(x=>x===true,()=>false);\n const storage = linkMode&&!__blStagePhotoReady ? {} : await makeNativePhotoStorage2(env, options);');
once('privateShowStage','if ((linkMode&&!(s.kind===\'photographer\'&&s.record?.photographerRegistrationMode===\'attendance-registration\'&&__blPhotoAttendanceNativeReady===true)))','if ((linkMode&&!(__blStagePhotoReady&&["talent","debut"].includes(s.kind))&&!(s.kind===\'photographer\'&&s.record?.photographerRegistrationMode===\'attendance-registration\'&&__blPhotoAttendanceNativeReady===true)))');
once('nativeDuoBinding','const core = await candidateTeamOnceBindings2(env, { dbRpc: dbRpc2, privateMedia, keyBytes, keyId, retentionUntil, day, linkMode });','const core = await candidateTeamOnceBindings2(env, { dbRpc: dbRpc2, privateMedia, keyBytes, keyId, retentionUntil, day, linkMode:linkMode&&!__blStagePhotoReady });\n if(__blStagePhotoReady){core.readiness={...core.readiness,photoLinks:true,photoUploads:typeof storage.uploadPhoto==="function",stagePhotoUploadV1:typeof storage.uploadPhoto==="function"};core.stagePhotoSupplement=p=>dbRpc2(env,"coser_stage_photo_link_attach",{t:p.tenant,s:p.sessionId,m:p.memberId,req:p.requestId,k:p.kind,p:p.photoRef,u:p.supplementalPhotoUrl});}');
once('soloFlagPass','sealPrivateProfile: options.soloProfile?.sealPrivateProfile,\n    retentionUntil','sealPrivateProfile: options.soloProfile?.sealPrivateProfile,\n    retentionUntil,stagePhotoUploadV1:__blStagePhotoReady');
within('reviewResolver','async function resolveReviewPhoto2(', 'var wrapped2 = wireCoserStaffStaging2(',()=>{once('reviewSupplementalLink','return photo.readForReviewer(metadata);','const data=await photo.readForReviewer(metadata);\n if(!data||kind==="photographer"||!metadata.ref)return data;\n let link=null;try{link=await dbRpc(env,"coser_stage_photo_link_read",{t:tenant3,s:sessionId,r:receipt,k:kind,p:metadata.ref});}catch{}\n return {...data,supplementalPhotoUrl:typeof link==="string"?link:null};');});
within('reviewHeaderSection','function wireCoserStaffStaging2(', 'function compileTeamOnce2(',()=>{once('reviewHeader','return new Response(img.bytes, { headers: h });','if(img.supplementalPhotoUrl){h.set("X-Coser-Supplemental-Photo-Url",encodeURIComponent(img.supplementalPhotoUrl));h.set("Access-Control-Expose-Headers","X-Coser-Supplemental-Photo-Url");}\n return new Response(img.bytes, { headers: h });');});
const helper=readFileSync(new URL('./stage-photo-contract.mjs',import.meta.url),'utf8').replaceAll('export function','function').replaceAll('export async function','async function');
// Keep helper declarations isolated to avoid collisions with existing compiled names.
const block='const prepareStagePhotoEntries=(()=>{\\n'+helper+'\\nreturn prepareStagePhotoEntries;})();\\n';
s=block.replaceAll('\\n','\n')+s;
if(failed.length)throw Error('anchor '+failed.join(','));
writeFileSync(output,s,{flag:'wx',mode:0o600});
console.log(JSON.stringify({exactBaseline:true,anchors:changed,sha256:createHash('sha256').update(s).digest('hex'),writes:0}));
