// Integration candidate: disabled until native stage-photo receive + database capability verified.
// Do not use this in isolation to accept registrations. All existing native validation, pricing,
// consent and idempotency checks must run using these validated fields.
const SID='SES_46f5567c897d42a181d6',T='tuibile';
const stageKinds=new Set(['solo','duo','talent','debut']);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
export function validSupplementalPhotoUrl(raw){
 if(raw==null||raw==='')return null;
 if(typeof raw!=='string'||raw.length>1200||raw!==raw.trim()||/[\x00-\x20\x7f]/.test(raw))throw Error('invalid supplemental photo link');
 const u=new URL(raw);
 if(u.protocol!=='https:'||!u.hostname||u.username||u.password||u.port)throw Error('invalid supplemental photo link');
 return u.href;
}
export async function prepareStagePhotoEntries({scope,entries,enabled,verifyPhoto,saveSupplementalLink}){
 if(!enabled)return entries;
 if(scope?.tenant!==T||scope.sessionId!==SID||typeof scope.memberId!=='string'||!scope.memberId||!uuid(scope.requestId))throw Error('invalid stage scope');
 if(!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('invalid entries');
 if(Object.keys(entries).some(k=>!stageKinds.has(k)&&k!=='photographer'))throw Error('invalid role');
 const next=structuredClone(entries),verified=[];
 for(const [kind,entry] of Object.entries(next)){
  if(!stageKinds.has(kind))continue;
  if(!entry||!uuid(entry.photoRef)||entry.photoUrl||entry.externalPhotoUrl||entry.stagePhotoData||kind==='duo'&&entry.photoMode!=='now')throw Error('required private photo missing');
  const input={...scope,kind,photoRef:entry.photoRef};
  const found=await verifyPhoto(input);
  if(found!==entry.photoRef)throw Error('invalid private photo');
  const supplementalPhotoUrl=validSupplementalPhotoUrl(entry.supplementalPhotoUrl);
  delete entry.supplementalPhotoUrl;
  verified.push({...input,supplementalPhotoUrl});
 }
 // Existing native payload remains in private-image mode, never combines externalPhotoUrl.
 for(const p of verified)if(await saveSupplementalLink(p)!==true)throw Error('supplemental photo link not stored');
 return next;
}
