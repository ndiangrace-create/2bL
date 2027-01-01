import {createHash} from 'node:crypto';
const {CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token}=process.env;
if(!/^[a-f0-9]{32}$/.test(account??'')||!account.endsWith('925c44')||!token){console.log('audit=credentials_unavailable');process.exit(0)}
const route='/accounts/'+account+'/workers',id='d9580975-57b9-4ca5-b5aa-7881d1b74db6';
async function get(path){const res=await fetch('https://api.cloudflare.com/client/v4'+route+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)});if(!res.ok)throw Error('provider HTTP '+res.status);const x=await res.json();if(!x.success)throw Error('provider result invalid');return x.result}
try{
const active=(await get('/scripts/2bl-v7/deployments')).deployments?.[0]?.versions;
if(active?.length!==1||active[0].version_id!==id||Number(active[0].percentage)!==100)throw Error('reviewed version is not fully active');
const w=await get('/workers/2bl-v7');if(w.name!=='2bl-v7'||!w.id)throw Error('wrong worker');
const version=await get('/workers/'+encodeURIComponent(w.id)+'/versions/'+id+'?include=modules');const m=version.modules?.filter(x=>x.name===version.main_module);
if(m?.length!==1)throw Error('unknown executable');
const src=Buffer.from(m[0].content_base64,'base64');
if(createHash('sha256').update(src).digest('hex')!=='99139e8d0c2327a50f39fbb518eea75b1031e28ac7fc9ab6c793205ca3df7398')throw Error('worker digest changed');
const s=src.toString();
const hits=(word)=>s.split(word).length-1;
console.log(JSON.stringify({verified:true,uploadRoute: hits('coserPhoto'),readRoute:hits('coserReviewPhoto'),entryPhotoRef:hits('photoRef'),entryPhotoUrl:hits('photoUrl'),storedExternalPhotoUrl:hits('externalPhotoUrl'),linkMode:hits('linkMode'),photographerMode:hits('attendance-registration'),solo:hits('solo'),combinedCandidateCapability:hits('stagePhotoUploadV1'),combinedLinkRejection: /linkMode.{0,180}photoRef.{0,180}(throw|return)|photoRef.{0,180}linkMode.{0,180}(throw|return)/s.test(s), writes:0}));
}catch{console.log('audit failed (bounded)');process.exitCode=1;}
