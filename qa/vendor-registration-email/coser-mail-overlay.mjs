import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
export const COSER_MAIL_ACTIVE_SHA='0e88caab6f1885d4791e5084048d6d1bbdc4aff45a5f1f81a79d2c83acc63c9e';
export function overlayCoserEmail(source,handler,{fixture=false}={}){
 const sha=createHash('sha256').update(source).digest('hex');
 if(!fixture&&sha!==COSER_MAIL_ACTIVE_SHA)throw Error('ACTIVE_INPUT_PIN');
 for(const marker of ['previewCoserRegistrationEmail','sendCoserRegistrationEmail','COSER_MAIL_KINDS','COSER_CONTACT_SESSION','resolveCoserReceiptContact'])if(source.includes(marker))throw Error('ALREADY_APPLIED_OR_SYMBOL_COLLISION');
 const post=[...source.matchAll(/async\s+function\s+routePost\s*\([^()]*\)\s*\{/g)];
 const generic=[...source.matchAll(/case\s+["']previewVendorRegistrationEmail["']\s*:\s*return\s+hPreviewVendorRegistrationEmail\s*\(\s*env\s*,\s*b\s*\)\s*;/g)];
 if(post.length!==1||generic.length!==1||generic[0].index<post[0].index)throw Error('ROUTE_ANCHOR_UNIQUE');
 for(const h of ['loadFreshAdminAuthorization','_authAllowsSession','vendorEmailMacKey','vendorEmailIssue','vendorEmailRead','vendorEmailAttemptWhere','vendorEmailAttemptResponse','vendorEmailSendProvider','vendorEmailError']){
  if([...source.matchAll(new RegExp('\\bfunction\\s+'+h+'\\s*\\(','g'))].length!==1)throw Error('HELPER_UNIQUE_'+h);
 }
 const ins='case "previewCoserRegistrationEmail": return hPreviewCoserRegistrationEmail(env,b);\n    case "sendCoserRegistrationEmail": return hSendCoserRegistrationEmail(env,b);\n    ';
 let out=source.slice(0,generic[0].index)+ins+source.slice(generic[0].index);
 out=out.slice(0,post[0].index)+handler+'\n'+out.slice(post[0].index);
 if(out.replace(handler+'\n','').replace(ins,'')!==source)throw Error('INVERSE_MISMATCH');
 return out;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [, , mode, from,to]=process.argv;
 if(mode!=='worker'||!from||!to||from===to)throw Error('DISTINCT_OVERLAY_PATHS');
 const source=readFileSync(from,'utf8');
 const handler=readFileSync(new URL('./coser-mail-handlers.js',import.meta.url),'utf8');
 const result=overlayCoserEmail(source,handler);
 writeFileSync(to,result,{mode:0o600,flag:'wx'});
 console.log('Coser mail candidate '+createHash('sha256').update(result).digest('hex'));
}