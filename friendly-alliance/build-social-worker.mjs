// Offline integrated social Worker candidate. Never deploy or overwrite worker.js.
// All database candidates (including reviewed binding and quota) are mandatory.
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
export const REVIEWED_BLOB='0f020491f9c0d04e064636c6f44729c79db59e98';
const folder=fileURLToPath(new URL('.',import.meta.url));
const blob=s=>{const bytes=Buffer.from(s,'utf8');return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');};
export async function buildSocialWorker(source){
 if(blob(source)!==REVIEWED_BLOB)throw Error('Worker baseline changed; re-audit social cron and providers');
 const photo=await readFile(new URL('./public-photo-http.mjs',import.meta.url),'utf8');
 const entry=[
  "import {runWorkerPublish} from './social-worker-adapter.mjs';",
  "import {publishBoundary} from './social-publish-boundary.mjs';",
  "import {createSocialBindingLoader} from './social-binding.mjs';",
  photo,
  "const tenant='tuibile';",
  "const parse=v=>typeof v==='string'?JSON.parse(v):v;",
  "const canonicalForSlug=slug=>{const url=new URL('https://2b-love.com/alliance/');url.searchParams.set('shop',slug);return url.href;};",
  // Re-read actual authorization after waiting for quota; never use an outdated
  // ciphertext or token to send. Threads refresh may have replaced its ciphertext.
  "async function verifyCurrent({env,connection,platform,token,dbGet,decrypt}){",
  " const rows=await dbGet(env,'social_meta_connections','tenant_id=eq.'+tenant+'&select=*');",
  " if(!Array.isArray(rows)||rows.length!==1||!connection?.id||rows[0].id!==connection.id)return false;",
  " const row=rows[0];let cipher;",
  " if(platform==='threads'){if(row.threads_status!=='connected'||String(row.selected_threads_id||'')!==String(connection.selected_threads_id||''))return false;cipher=row.encrypted_threads_token;}",
  " else{const id=String((platform==='facebook'?connection.selected_page_id:connection.selected_instagram_id)||'');const accounts=parse(row.available_accounts);if(row.status!=='connected'||!id||!Array.isArray(accounts))return false;",
  " const matches=platform==='facebook'?accounts.filter(a=>a&&String(a.pageId||'')===id):accounts.flatMap(a=>a&&Array.isArray(a.instagramAccounts)?a.instagramAccounts.filter(i=>i&&String(i.id||'')===id).map(()=>a):[]);",
  " if(matches.length!==1)return false;cipher=matches[0].encryptedPageToken;}",
  " return typeof cipher==='string'&&!!cipher&&await decrypt(env,cipher)===token;",
  "}",
  "export async function publish(args){",
  " const loadBinding=createSocialBindingLoader({env:args.env,dbRpc:args.dbRpc,canonicalForSlug});",
  " const resolvePhoto=friendlyPhotoResolver(args.env)||(()=>null);",
  " const boundary=x=>publishBoundary({...x,publish:async()=>{if(!await verifyCurrent(args))throw Error('authorization changed before send');return x.publish();}});",
  " return runWorkerPublish({...args,loadBinding,resolvePhoto,boundary});",
  "}"
 ].join('\n');
 const bundled=await build({stdin:{contents:entry,resolveDir:folder,sourcefile:'social-integration-entry.mjs'},bundle:true,write:false,format:'iife',globalName:'__friendlySocialPublishCandidate',platform:'browser',target:'es2022',legalComments:'none'});
 const start='async function socialPublishPlatform(env,post,conn,platform,token){',end='\nasync function cronSocialPublish(env){';
 if(source.split(start).length!==2||source.split(end).length!==2)throw Error('Missing or ambiguous cron anchors');
 const a=source.indexOf(start),z=source.indexOf(end,a);
 if(z<=a)throw Error('Invalid Worker anchors');
 const glue=[
  bundled.outputFiles[0].text,
  'async function socialPublishPlatform(env,post,conn,platform,token){',
  ' return __friendlySocialPublishCandidate.publish({env,post,connection:conn,platform,token,dbGet,dbRpc,dbUpdateReturning,beginAttempt:socialBeginPublishAttempt,decrypt:socialDecryptToken,adapters:{facebook:socialPublishFacebook,instagram:socialPublishInstagram,threads:socialPublishThreads}});',
  '}'
 ].join('\n');
 return source.slice(0,a)+glue+source.slice(z);
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 const [,,input,output]=process.argv;
 if(!input||!output)throw Error('Supply audited input and new isolated output path');
 await writeFile(output,await buildSocialWorker(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
