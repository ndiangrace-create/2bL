// Private local read-only source inspection / isolated candidate file builder; no network/deploy.
// Never run on unapproved source; no source text on stdout. Input is a JS module, not multipart envelope.
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {inspectActiveBundle,patchActiveBundle} from './active-bundle-anchor.mjs';
try {
 const [mode,input,manifestPath,output]=process.argv.slice(2);
 if(!['inspect','candidate','verify-candidate'].includes(mode)||!input||!manifestPath)throw Error('Usage: inspect|candidate|verify-candidate private-module.js manifest.json [isolated-output.js]');
 const source=readFileSync(input,'utf8'),spec=JSON.parse(readFileSync(manifestPath,'utf8'));
 if(mode==='inspect'){
  const anchors=[...(spec.replacements??[]),...(spec.retainedAnchors??[])];
  const result=inspectActiveBundle(source,{beforeSha:spec.beforeSha,anchors,preserveOwners:spec.preserveOwners,ownerWrapperCallees:spec.ownerWrapperCallees});
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
 }else{
  if(!output||resolve(output)===resolve(input)||resolve(output)===realpathSync(input))throw Error('Distinct isolated output path required');
  const result=patchActiveBundle(source,{...spec,requireReviewedOutput:mode==='verify-candidate'});
  // No overwrite of existing source or candidate. Source bytes stay in approved local workspace.
  writeFileSync(output,result.candidateSource,{flag:'wx',mode:0o600});
  process.stdout.write(JSON.stringify(result.report,null,2)+'\n');
 }
}catch(err){process.stderr.write('Aborted: '+String(err?.message??'unknown error').slice(0,500)+'\n');process.exitCode=1;}
