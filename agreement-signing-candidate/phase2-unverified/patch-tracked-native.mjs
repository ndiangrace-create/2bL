// Source-pinned patch generator, candidate only. Output goes to isolated build copy.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const pin='8e7d23a56a3a33f51d929d5e09b7bb236ca551a3';
export function patchTrackedNative(source){
 const bytes=Buffer.from(source); const actual=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
 if(actual!==pin)throw Error('Unknown native baseline, no patch applied: '+actual);
 function replace(old,next){if(source.split(old).length!==2)throw Error('Missing or repeated native hook marker');source=source.replace(old,next);}
 source="import {stageNativeHook,afterNativeHook,nativeMineHook} from './agreement-signing-candidate/phase2-unverified/native-integration.mjs';\nimport {signingDisclosure} from './agreement-signing-candidate/phase2-unverified/privacy-canonical.mjs';\n"+source;
 // stage before existing single capacity claim
 replace("  const { ses, id, row, meta } = prep;\n\n  // M-01", "  const { ses, id, row, meta } = prep;\n  const signingPending=await stageNativeHook(env,b,prep,{dbRpc,verifyMemberSessionToken,hGetSessionAgreement,disclosure:signingDisclosure});\n  if(signingPending.error)return jsonErr('合約已更新或無法確認，請重新讀取後再報名');\n\n  // M-01");
 replace("return jsonOk({success:true, ok:true, id, status:meta.status, total:meta.total});","return jsonOk({success:true, ok:true, id, status:meta.status, total:meta.total,...await afterNativeHook(env,signingPending,dbRpc)});");
 // new bundle legs only, after all registration preparation, before single transaction
 replace("  // 2) 單一資料庫交易：鎖場次", "  for(const x of preps){\n    const version=x.bb.sessionId===b.sessionId?b.agreementVersion:b.agreementVersions?.[x.bb.sessionId];\n    x.signingPending=await stageNativeHook(env,{...x.bb,agreementVersion:version},x.prep,{dbRpc,verifyMemberSessionToken,hGetSessionAgreement,disclosure:signingDisclosure});\n    if(x.signingPending.error)return jsonErr('套組合約已更新或無法確認，請重新讀取後再報名');\n  }\n  // 2) 單一資料庫交易：鎖場次");
 replace("registrations: preps.map(x => ({ id: x.prep.id, sessionId: x.bb.sessionId, status: x.prep.meta.status, total: x.prep.meta.total })),","registrations: await Promise.all(preps.map(async x => ({ id: x.prep.id, sessionId: x.bb.sessionId, status: x.prep.meta.status, total: x.prep.meta.total,...await afterNativeHook(env,x.signingPending,dbRpc) }))),");
 replace("      agreementAccepted:r.agreement_accepted||false, agreementVersion:r.agreement_version||'',","      agreementAccepted:r.agreement_accepted||false, agreementVersion:r.agreement_version||'',\n      ...await nativeMineHook(env,TENANT,memberSession,r,dbRpc),");
 return source;
}
if(process.argv[1]?.endsWith('/patch-tracked-native.mjs')&&process.argv.length===4){
 const [i,o]=process.argv.slice(2);if(i===o)throw Error('Do not overwrite baseline');writeFileSync(o,patchTrackedNative(readFileSync(i,'utf8')),{flag:'wx'});
}
