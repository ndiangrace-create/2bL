import { strict as a } from 'node:assert';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const src=readFileSync(process.env.TEST_WORKER_PATH??'worker.js','utf8');
const start=src.indexOf('async function hAdminCorrectMemberEmail(');
const end=src.indexOf('async function hAdminUpdateMemberProfile(',start);
a.ok(start>=0&&end>start);
let relinkAllowed=true;let calls=[];
const c=vm.createContext({
 verifyPlatformSuperAdmin:async (_e,who,token,t)=>who==='test@example.invalid'&&token==='fixture'&&t==='tuibile',
 normEmail:x=>String(x).trim().toLowerCase(),jsonErr:(error,status)=>({error,status}),jsonOk:x=>x,genId:()=> 'test-audit',
 dbRpc:async (_e,name,p)=>{
   calls.push([name,p.p_expected]);
   return name==='admin_correct_member_email'?{code:'conflict'}:!relinkAllowed?{code:'stale'}:p.p_expected?{code:'ok',registrationId:p.p_expected}:{code:'relink_available',registrationId:'REG_77'};
 }
});
vm.runInContext(src.slice(start,end),c);
const p={_tenantId:'tuibile',email:'test@example.invalid',token:'fixture',targetEmail:'wrong@example.invalid',newEmail:'correct@example.invalid'};
const run=x=>c.hAdminCorrectMemberEmail({}, {...p,...x});
a.equal((await run({token:'expired',prepareRelink:true})).status,403);
a.equal((await run({_tenantId:'other',relink:true,registrationId:'REG_77'})).status,403);
a.equal(calls.length,0);
a.equal((await run({})).error,'新 Email 已有帳號或紀錄，未修改');
a.equal((await run({prepareRelink:true})).registrationId,'REG_77');
a.deepEqual(calls,[['admin_correct_member_email',undefined],['admin_correct_member_email',undefined],['admin_relink_one_registration',null]]);
a.equal((await run({relink:true,registrationId:'REG_77'})).relinked,true);
relinkAllowed=false;a.ok((await run({relink:true,registrationId:'REG_77'})).error);
console.log('PASS live-candidate route: legacy, tenant and owner gate, preview, single-row confirmation, stale.');
