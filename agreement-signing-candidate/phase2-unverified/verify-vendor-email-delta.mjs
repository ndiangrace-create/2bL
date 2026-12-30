// Read-only metadata proof of sole approved generic email addition.
// Input bundle and exact reviewed handler file remain ephemeral; output hashes/counts only.
import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {sha256,resolveScopedCall} from './active-bundle-anchor.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION,PRE_VENDOR_EMAIL_SHA256,PRE_VENDOR_EMAIL_VERSION,PRE_FOOD_ID_SHA256,PRE_FOOD_ID_VERSION} from './active-provenance.mjs';
const HANDLER_BLOB='f378ab12939d8bca1046507533d0880ec081ed0c';
const insert='case "previewVendorRegistrationEmail": return hPreviewVendorRegistrationEmail(env,b);\n    case "sendVendorRegistrationEmail": return hSendVendorRegistrationEmail(env,b);\n    ';
const gitBlob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
export function verifyVendorEmailDelta(source,handler,{activeSha=KNOWN_ACTIVE_SHA256,previousSha=PRE_VENDOR_EMAIL_SHA256,handlerBlob=HANDLER_BLOB}={}){
 if(sha256(source)!==activeSha)throw Error('ACTIVE_PIN');
 if(gitBlob(handler)!==handlerBlob)throw Error('HANDLER_BLOB_PIN');
 const blocks=[handler+'\n',insert];let original=source;const counts=[];
 for(const b of blocks){const count=original.split(b).length-1;counts.push(count);if(count!==1)throw Error('OVERLAY_BLOCK_NOT_UNIQUE');original=original.replace(b,'');}
 if(sha256(original)!==previousSha)throw Error('OVERLAY_INVERSE_PIN');
 return {activeSha,previousSha,handlerBlob,handlerBlockCount:counts[0],routeBlockCount:counts[1],exactInverse:true};
}
export function verifyCurrentReleaseChain(source,handler){
 if(sha256(source)!==KNOWN_ACTIVE_SHA256)throw Error('ACTIVE_PIN');
 const c=resolveScopedCall(source,{beforeSha:KNOWN_ACTIVE_SHA256,owner:'prepareRegistration',callee:'collectFoodSafetyProof',argumentCount:7});
 const a=c.node.arguments[3];if(a?.type!=='Identifier'||a.name!=='id22')throw Error('FOOD_ID_INVERSE_BINDING');
 const previous=source.slice(0,a.start)+'id'+source.slice(a.end);
 if(sha256(previous)!==PRE_FOOD_ID_SHA256)throw Error('FOOD_ID_INVERSE_PIN');
 const r=verifyVendorEmailDelta(previous,handler,{activeSha:PRE_FOOD_ID_SHA256,previousSha:PRE_VENDOR_EMAIL_SHA256});
 return {...r,activeSha:KNOWN_ACTIVE_SHA256,preFoodSha:PRE_FOOD_ID_SHA256,foodExactInverse:true,newBinding:'id22'};
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 try{const result=verifyCurrentReleaseChain(readFileSync(process.argv[2],'utf8'),readFileSync(process.argv[3],'utf8'));console.log(JSON.stringify({...result,activeVersion:KNOWN_ACTIVE_VERSION,previousVersion:PRE_VENDOR_EMAIL_VERSION}));}
 catch(e){const safe=['ACTIVE_PIN','HANDLER_BLOB_PIN','OVERLAY_BLOCK_NOT_UNIQUE','OVERLAY_INVERSE_PIN','FOOD_ID_INVERSE_BINDING','FOOD_ID_INVERSE_PIN'].includes(e?.message)?e.message:'INPUT_UNAVAILABLE';console.log(JSON.stringify({exactInverse:false,diagnostic:safe}));process.exitCode=2;}
}
