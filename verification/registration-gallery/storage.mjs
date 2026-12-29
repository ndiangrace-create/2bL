import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const worker=fs.readFileSync(new URL('../../worker.js',import.meta.url),'utf8');
const ex=(start,end)=>worker.slice(worker.indexOf(start),worker.indexOf(end,worker.indexOf(start)+start.length));
let row={id:'SES_GALLERY_SYNTH',tenant_id:'tuibile',name:'QA',dates_json:'[]',coverage_url:'old'};
let allowed=true, calls=0;
const context=vm.createContext({assert,jsonOk:data=>({data}),jsonErr:error=>({error}),verifyStaff:async(...x)=>allowed&&x[3]==='tuibile'&&x[4]==='sessions',cleanEventId:x=>x||null,nowIso:()=>new Date().toISOString(),agreementRequiredOn:x=>!!x,
 dbUpdate:async(_env,table,where,patch)=>{
   assert.equal(table,'sessions');assert.equal(where,'id=eq.SES_GALLERY_SYNTH&tenant_id=eq.tuibile');
   row={...row,...patch};calls++;
 },dbGet:async(_env,table,where)=>{
   assert.equal(table,'sessions');return where.includes('tenant_id=eq.tuibile&')&&where.includes('id=eq.SES_GALLERY_SYNTH')?[row]:[];
 },
 formatSession:r=>({id:r.id,modules:JSON.parse(r.modules_json),cover:r.cover_url})
});
vm.runInContext(ex('async function hUpdateSession(', '\nasync function ',)+ '\n'+ex('async function hGetSession(', '\n// getAgreement'),context);
// Keep the exact runtime formatting expression under test, not a new schema.
assert.match(worker,/modules: safeJson\(s\.modules_json, \{\}\)/);
const p={_tenantId:'tuibile',id:row.id,name:'QA',cover:'original',modules:{registrationGallery:['first','second'],agreement:false,unknown:6}};
assert.equal((await context.hUpdateSession({},p)).data.success,true);
assert.deepEqual(JSON.parse(row.modules_json),p.modules);
assert.equal((await context.hGetSession({},p)).data.cover,'original');
assert.deepEqual((await context.hGetSession({},p)).data.modules,p.modules);
p.modules={...p.modules};delete p.modules.registrationGallery;
await context.hUpdateSession({},p);
assert.deepEqual((await context.hGetSession({},p)).data.modules,{agreement:false,unknown:6});
allowed=false;assert.equal((await context.hUpdateSession({},p)).error,'無權限');
assert.equal(calls,2);
assert.equal((await context.hGetSession({},{...p,_tenantId:'other'})).error,'找不到場次');
console.log('PASS existing worker: tenant-scoped settings write, read-back, removal, auth gate');
