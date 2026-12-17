import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
export const CURRENT='19e6a50c-bfed-4c42-9caf-645ad68b5cde';
export const DIGEST='3084edf33f3f93afb8b87184ff4567c72cde44a70b27f3b67138b517151ed074';
export const SID='SES_46f5567c897d42a181d6';
export const KEY_ID='coser-fengle-2027-v1';
const secret=b=>['secret_text','secret_key'].includes(b.type);
const metadata=['cache_options','compatibility_date','compatibility_flags','containers','exports','limits','main_module','package_dependencies','placement','usage_model'];
const stable=x=>JSON.stringify(sorted(x));
function sorted(x){return Array.isArray(x)?x.map(sorted):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;}
const fingerprint=b=>b.map(x=>secret(x)?{name:x.name,type:x.type}:x).sort((a,b)=>a.name.localeCompare(b.name));
export const sha=b=>createHash('sha256').update(b).digest('hex');
const hashes=v=>v.modules.map(m=>[m.name,m.content_type,sha(Buffer.from(m.content_base64,'base64'))]).sort((a,b)=>a[0].localeCompare(b[0]));
export function build(v,accessUntil,{expected=CURRENT,digest=DIGEST,now=Date.now(),generate=randomBytes}={}){
 assert.ok(v?.id===expected&&v.modules?.length===1&&!v.assets&&!v.migrations&&!v.migration_tag,'Wrong Worker version, modules, or assets');
 assert.ok(hashes(v).some(m=>m[0]===v.main_module&&m[1]==='application/javascript+module'&&m[2]===digest),'Wrong pinned digest');
 assert.ok(typeof accessUntil==='string'&&/^2027-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(accessUntil)&&Date.parse(accessUntil)>now&&Date.parse(accessUntil)>Date.parse('2027-03-14T12:00:00Z'),'Verified protected access date required');
 const bs=v.bindings;
 assert.ok(Array.isArray(bs)&&bs.length&&new Set(bs.map(x=>x.name)).size===bs.length,'Binding inventory is ambiguous');
 assert.deepEqual(bs.filter(x=>x.name.startsWith('COSER_')).map(x=>[x.name,x.type,x.text]).sort(),[['COSER_APPROVED_SESSION','plain_text',SID],['COSER_NATIVE_MODE','plain_text','configured']]);
 assert.ok(bs.some(x=>x.name==='SUPABASE_URL'&&x.type==='plain_text'&&x.text?.replace(/\/$/,'')==='https://douhmxipedgpfbvfynbq.supabase.co'),'Wrong scoped database');
 const generated=generate(32);assert.ok(Buffer.isBuffer(generated)&&generated.length===32,'Encryption generation failed');
 const temp=generated.toString('hex');generated.fill(0);
 const extras=[{name:'COSER_PROFILE_KEY_HEX',type:'secret_text',text:temp},{name:'COSER_PROFILE_KEY_ID',type:'plain_text',text:KEY_ID},{name:'COSER_PRIVATE_UNTIL',type:'plain_text',text:accessUntil}];
 return {body:{deploy:false,annotations:{'workers/message':'Coser protected intake coordinates (closed)'},
   modules:v.modules,...Object.fromEntries(metadata.filter(k=>v[k]!==undefined).map(k=>[k,v[k]])),
   bindings:[...bs.map(x=>secret(x)?{type:'inherit',name:x.name,version_id:v.id}:x),...extras]},
   expectedBindings:fingerprint([...bs,...extras])};
}
export function check(v,fresh,expectedBindings){
 assert.equal(stable(hashes(v)),stable(hashes(fresh)),'Executable differs');
 assert.ok(metadata.every(k=>stable(v[k])===stable(fresh[k])),'Worker metadata differs');
 assert.equal(stable(fingerprint(fresh.bindings)),stable(expectedBindings),'Worker binding inventory differs');
 assert.ok(!fresh.bindings.some(x=>x.name==='COSER_RETENTION_ENABLED'),'Data purge must not be enabled');
}
