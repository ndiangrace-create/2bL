// Isolated build only. No credential, upload, deployment or external API.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
const sha=x=>createHash('sha256').update(x).digest('hex'),git=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0').update(x).digest('hex');
const [input,sourceModules,out,expectedSource,cronJson]=process.argv.slice(2);
const beforeSha='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165',activeVersion='e2293602-1619-4474-aca5-f400b784f615';
const names=['held-release-config.mjs','manual-consent.mjs','duo-representative-policy.mjs','final-submission-notice.mjs','final-submission-hold-policy.mjs','signer-age-policy.mjs','coser-native-dates-signing.mjs','active-native-compat.mjs','native-integration.mjs','native-link.mjs','worker-adapter.mjs','service.mjs','privacy-canonical.mjs','reviewed-active-runtime.mjs','strict-active-overlay.mjs','active-provenance.mjs','active-roster-compat.mjs','coser-roster-name.mjs','invite.mjs','invite-outbox.mjs','roster.mjs','production-signing-policy.mjs','production-signing-runtime.mjs','production-signing-mail.mjs'];
if(!input||!sourceModules||!out||!(/^[a-f0-9]{64}$/.test(expectedSource??''))||fs.existsSync(out))throw Error('explicit isolated build inputs required');
const source=fs.readFileSync(input,'utf8');if(sha(source)!==expectedSource)throw Error('source fingerprint mismatch');
const retained=JSON.parse(cronJson??'[]');if(!Array.isArray(retained)||retained.length>50||retained.some(x=>typeof x!=='string'||x.length>100||!/^[-A-Za-z0-9*?\/ ,#LW]+$/.test(x)))throw Error('exact retained cron metadata invalid');
const work=fs.mkdtempSync(path.join(path.dirname(out),'signature-build-'));try{
 fs.writeFileSync(path.join(work,'worker.entry.mjs'),source,{mode:0o600});const pins={};
 for(const n of names){const data=fs.readFileSync(path.join(sourceModules,n));pins[n]=git(data);fs.writeFileSync(path.join(work,n),data,{mode:0o600});}
 const build={beforeSha,activeVersion,candidateSha:expectedSource,reviewedCandidateSha:expectedSource,reviewedProduction:true,reviewedNativeOnly:true,productionSchemaRevision:'2bl-signing-production-v1-20261231',retainedCronPatterns:retained,policy:{}};
 fs.writeFileSync(path.join(work,'reviewed-build.mjs'),'export const BL_REVIEWED_BUILD=Object.freeze('+JSON.stringify(build)+');\n',{mode:0o600});
 const require=createRequire(import.meta.url),esbuild=require('esbuild');
 const b=await esbuild.build({absWorkingDir:work,entryPoints:['worker.entry.mjs'],bundle:true,format:'esm',platform:'browser',target:['es2022'],minify:false,legalComments:'none',write:false,metafile:true,logLevel:'silent',outfile:'worker.mjs',charset:'utf8'});
 const expected=new Set([...names,'worker.entry.mjs','reviewed-build.mjs']),inputs=Object.keys(b.metafile.inputs).map(x=>path.basename(x));
 if(inputs.some(x=>!expected.has(x))||Object.values(b.metafile.outputs).some(x=>x.imports.length!==0)||b.outputFiles.length!==1)throw Error('bundle dependency/format mismatch');
 const code=b.outputFiles[0].contents;fs.writeFileSync(out,code,{mode:0o600,flag:'wx'});console.log(JSON.stringify({prebundleSha:expectedSource,outputSha:sha(code),bytes:code.length,modulePins:pins,retainedCronPatterns:retained,inputs:inputs.sort(),externalImports:0}));
}finally{fs.rmSync(work,{recursive:true,force:true});}
