// Only use with the reviewed active SHA. Baseline mode is for standalone synthetic fixtures.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
export const ACTIVE_SHA='2f9aadbbbcd1f036d33cbc7dd33dd9a30b007f930b428deb024cff73ecf07627';
export function overlay(source,handler,{fixture=false}={}) {
 const hash=createHash('sha256').update(source).digest('hex');
 if(!fixture&&hash!==ACTIVE_SHA)throw Error('ACTIVE_INPUT_PIN');
 if(source.includes('previewVendorRegistrationEmail')||source.includes('vendor_registration_email_attempts'))throw Error('ALREADY_APPLIED');
 const routes=[...source.matchAll(/async\s+function\s+routePost\s*\([^()]*\)\s*\{/g)];
 if(routes.length!==1)throw Error('ROUTE_POST_UNIQUE');
 const route=routes[0];
 // Require exact existing payment action as an insertion anchor, but preserve its full bytes.
 const payment=[...source.matchAll(/case\s+["']sendPaymentReminder["']\s*:\s*return\s+hSendPaymentReminder\s*\(\s*env\s*,\s*b\s*\)\s*;/g)];
 if(payment.length!==1||payment[0].index<route.index)throw Error('PAYMENT_ROUTE_UNIQUE');
 for(const name of ['verifyStaff','dbGet','dbInsert','dbUpdateReturning','getTenantCtx','emailWrap','corsHeaders']){
   if([...source.matchAll(new RegExp('\\bfunction\\s+'+name+'\\s*\\(','g'))].length!==1)throw Error('HELPER_UNIQUE_'+name);
 }
 for(const name of ['jsonOk','FALLBACK_EMAIL_FROM','FALLBACK_EMAIL_REPLY']){
   if([...source.matchAll(new RegExp('\\b(?:var|let|const|function)\\s+'+name+'\\b','g'))].length!==1)throw Error('VALUE_UNIQUE_'+name);
 }
 const insert='case "previewVendorRegistrationEmail": return hPreviewVendorRegistrationEmail(env,b);\n    case "sendVendorRegistrationEmail": return hSendVendorRegistrationEmail(env,b);\n    ';
 let out=source.slice(0,payment[0].index)+insert+source.slice(payment[0].index);
 out=out.slice(0,route.index)+handler+'\n'+out.slice(route.index);
 const reverted=out.replace(handler+'\n','').replace(insert,'');
 if(reverted!==source)throw Error('INVERSE_MISMATCH');
 return out;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [, , mode, from, to]=process.argv;
 if(mode!=='worker'||!from||!to||from===to)throw Error('DISTINCT_OVERLAY_PATHS');
 const source=readFileSync(from,'utf8');
 const handler=readFileSync(new URL('./handlers.js',import.meta.url),'utf8');
 const result=overlay(source,handler);
 writeFileSync(to,result,{mode:0o600,flag:'wx'});
 console.log('Vendor candidate '+createHash('sha256').update(result).digest('hex'));
}
