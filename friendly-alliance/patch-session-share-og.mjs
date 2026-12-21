import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
export const hash=s=>createHash('sha256').update(s).digest('hex');
const anchor="      if (request.method==='GET' && shortMatch) {\n        return await hShortRedirect(env, shortMatch[1].toLowerCase());\n      }";
const entry='export default {';
const marker='// SESSION_SHARE_OG_CANDIDATE_V1';
export async function patchShareOg(source,expectedHash){
 if(!/^[a-f0-9]{64}$/.test(expectedHash||'')||hash(source)!==expectedHash)throw Error('Worker source hash mismatch');
 if(source.includes(marker)||source.split(anchor).length!==2||source.split(entry).length!==2||!source.includes('async function dbGet('))throw Error('Worker anchor mismatch');
 const bundle=await build({entryPoints:[fileURLToPath(new URL('./session-share-og.mjs',import.meta.url))],bundle:true,format:'iife',globalName:'SESSION_SHARE_OG',platform:'neutral',target:'es2022',write:false});
 return source.replace(entry,()=>marker+'\n'+bundle.outputFiles[0].text+'\n'+entry).replace(anchor,()=>"      if (shortMatch || pathname.startsWith('/s/session/')) {\n        const shareOg = await SESSION_SHARE_OG.handleSessionShareOg({request,env,dbGet});\n        if (shareOg !== null) return shareOg;\n      }\n"+anchor);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,input,digest,output]=process.argv;
 if(!input||!digest||!output)throw Error('Provide audited input, hash and isolated output');
 await writeFile(output,await patchShareOg(await readFile(input,'utf8'),digest),{flag:'wx',mode:0o600});
}
