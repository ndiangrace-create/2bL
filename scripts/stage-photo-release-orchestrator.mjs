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
const patterns={
 compileSolo:/validateSoloEntry\(/g,
 soloRpc:/["']coser_stage_solo_protected["']/g,
 privateShowRpc:/["']coser_wire_stage_show["']/g,
 linkedShowRpc:/["']coser_wire_stage_show_link["']/g,
 stagedPhotoUpload:/uploadPhoto:/g,
 linkModeFalse:/linkMode:false/g,
 linkModeTrue:/linkMode:true/g,
 oldVersion:/261231-1/g,
 oldBadgeUuid:/0f7fcb1e-ccb2-4983-8dbb-5ccf83a31744/g,
 oldHash:/5cd6704e9e1b7257c1b1212372a99b145b9eea0fb3f2edaabfeb845b4a6c1372/g,
 oldBadgeUploadBranch:/attendance-registration/g,
 readiness:/photoUploads:/g,
 stagePhotoMode:/photoRef.*?externalPhotoUrl/g,
 roster:/coserAdminRoster/g,
 verifyAsset:/verifyAssets:/g,
 photoRpcReady:/coser_native_photo_ready/g
};
console.log(JSON.stringify(Object.fromEntries(Object.entries(patterns).map(([k,re])=>[k,[...s.matchAll(re)].length]))));
console.log(JSON.stringify({verified:true,uploadRoute: hits('coserPhoto'),readRoute:hits('coserReviewPhoto'),entryPhotoRef:hits('photoRef'),entryPhotoUrl:hits('photoUrl'),storedExternalPhotoUrl:hits('externalPhotoUrl'),linkMode:hits('linkMode'),photographerMode:hits('attendance-registration'),solo:hits('solo'),combinedCandidateCapability:hits('stagePhotoUploadV1'),combinedLinkRejection: /linkMode.{0,180}photoRef.{0,180}(throw|return)|photoRef.{0,180}linkMode.{0,180}(throw|return)/s.test(s), writes:0}));

const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');const {join}=await import('node:path');const {spawnSync}=await import('node:child_process');const d=mkdtempSync(join(process.env.RUNNER_TEMP,'stage-photo-private-'));try{const f=join(d,'active.mjs'),o=join(d,'candidate.mjs');writeFileSync(f,src,{mode:0o600,flag:'wx'});
const run=spawnSync(process.execPath,['qa/stage-photo/patch-current.mjs',f,o],{encoding:'utf8',timeout:25000,env:{PATH:process.env.PATH}});
if(run.status!==0){const line=run.stderr?.split('\n').find(x=>/^Error: (anchor |section |unreviewed baseline)/.test(x));console.log('PATCH blocked:',line||'bounded');process.exitCode=1;}else{console.log(run.stdout);const syntax=spawnSync(process.execPath,['--check',o],{encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}});if(syntax.status!==0){console.log('PATCH syntax failed (bounded)');process.exitCode=1;}else {console.log('PASS exact worker candidate syntax without deployment');const test=spawnSync(process.execPath,['qa/stage-photo/exact-worker-test.mjs',o,join(d,'testable.mjs')],{encoding:'utf8',timeout:25000,env:{PATH:process.env.PATH}});if(test.status!==0){console.log('WORKER synthetic test failed:',(test.stderr||'').split('\n').find(x=>/^(Error:|AssertionError|TypeError:)/.test(x))?.slice(0,160)||'bounded');process.exitCode=1;}else {console.log(test.stdout);const release=spawnSync(process.execPath,['qa/stage-photo/release-worker-disabled.mjs',o],{encoding:'utf8',timeout:200000,env:{PATH:process.env.PATH,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,GITHUB_REPOSITORY:process.env.GITHUB_REPOSITORY,GITHUB_REF:process.env.GITHUB_REF}});console.log(release.stdout||'');console.error(release.stderr||'');if(release.status!==0)process.exitCode=1;}}}
}finally{rmSync(d,{recursive:true,force:true});}
}catch{console.log('audit failed (bounded)');process.exitCode=1;}
