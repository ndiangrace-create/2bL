import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [input,output]=process.argv.slice(2);assert.ok(input&&output&&input!==output);
let s=readFileSync(input,'utf8');
const blob=createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
assert.equal(blob,'7bd46b5ae7eb5fd6c8012d19dd14bda82b032b25');
function replace(a,b){assert.equal(s.split(a).length,2);s=s.replace(a,b);}
replace("async function apiPost(body={},options={}){ const r=await fetch(API+'?_t='+Date.now(),","async function apiPost(body={},options={}){ const signingQuery=options.agreementSigningRoute===true&&['agreementSigningAdminAvailability','agreementSigningOnsiteRoster','agreementSigningAdminExport'].includes(body.action)?'&action='+encodeURIComponent(body.action):''; const r=await fetch(API+'?_t='+Date.now()+signingQuery,");
replace("api:(action,payload)=>apiPost({action,...payload}),","api:(action,payload)=>apiPost({action,...payload},{agreementSigningRoute:true}),");
writeFileSync(output,s,{flag:'wx'});
