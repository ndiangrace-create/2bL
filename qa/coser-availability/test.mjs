// Supply the private, synthetic fixture bootstrap implementing the installed canonical RPC contracts.
const {createNativeCoreDbFixture}=await import(process.env.COSER_NATIVE_FIXTURE_MODULE);
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const f=await createNativeCoreDbFixture(),{db,S,V,H,stage,memberOne,memberTwo,bankSnapshot}=f;
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
const rpc=async(name,args)=> (await q('SELECT public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') result',args))[0].result;
const sql=readFileSync(new URL('./migration.sql',import.meta.url),'utf8');
const date1='2027-03-13',date2='2027-03-14';
try{
await db.exec("ALTER TABLE public.sessions ADD COLUMN dates_json jsonb");
await q("UPDATE public.sessions SET dates_json=$1 WHERE id=$2",[[{date:date1},{date:date2}],S]);
await assert.rejects(db.exec(sql),/Coser intake must remain closed/);await db.exec('ROLLBACK');
await q('UPDATE public.coser_event_config SET accepting=false WHERE session_id=$1',[S]);
await db.exec(sql);
assert.equal((await q("SELECT has_function_privilege('service_role','public.coser_register_native_event(text,text,text,uuid,text,jsonb,uuid)','EXECUTE') as ok"))[0].ok,false);
assert.equal((await q("SELECT has_function_privilege('anon','public.coser_register_native_event_dates(text,text,text,uuid,text,jsonb,uuid,jsonb)','EXECUTE') as ok"))[0].ok,false);
assert.deepEqual((await rpc('coser_native_available_settings',['tuibile',S])).availability.solo,[date1,date2]);
await q('UPDATE public.sessions SET dates_json=to_jsonb($1::text) WHERE id=$2',[JSON.stringify([date1,{date:date2}]),S]);
assert.deepEqual((await rpc('coser_native_available_settings',['tuibile',S])).availability.duo,[date1,date2]);
await q('UPDATE public.sessions SET dates_json=to_jsonb($1::text) WHERE id=$2',["bad",S]);
assert.deepEqual((await rpc('coser_native_available_settings',['tuibile',S])).availability.solo,[]);
await q('UPDATE public.sessions SET dates_json=$1 WHERE id=$2',[[{date:date1},{date:date2}],S]);
await q('UPDATE public.coser_event_config SET accepting=true WHERE session_id=$1',[S]);
const req1=randomUUID(), e1=await stage(memberOne,req1,['solo','talent','debut','photographer']);
const submit=(m,req,e,a,rev=V)=>rpc('coser_register_native_event_dates',['tuibile',S,m,req,H,e,rev,a]);
const a1={solo:[date2,date1],talent:[date2],debut:[date1,date2],photographer:[date1,date2]};
await q("UPDATE public.coser_wire_staged_show SET payload=jsonb_set(payload,'{availability}',$1) WHERE request_id=$2 AND kind='photographer'",[[date1,date2],req1]);
for(const invalid of [{...a1,solo:[]},{...a1,solo:[date1,date1]},{...a1,solo:['2027-03-15']},{solo:[date1]},{...a1,talent:[1]}]){
 assert.equal((await submit(memberOne,req1,e1,invalid)).ok,false);
}
await assert.rejects(submit(memberOne,req1,e1,{...a1,photographer:[date1]}),/photographer availability mismatch/);
assert.equal((await q('SELECT count(*)::int n FROM public.coser_native_core_receipts'))[0].n,0);
let result=await submit(memberOne,req1,e1,a1);assert.equal(result.ok,true);assert.equal(result.contestTotal,200);assert.equal(result.registrations.length,4);
assert.equal((await submit(memberOne,req1,e1,{...a1,solo:[date1]})).code,'retry_mismatch');
assert.equal((await submit(memberOne,req1,e1,{...a1,solo:[date1,date2]})).replayed,true);
const req2=randomUUID(),e2=await stage(memberTwo,req2,['duo']),a2={duo:[date2,date1]},duo=await submit(memberTwo,req2,e2,a2);
assert.equal(duo.ok,true);assert.equal(duo.contestTotal,400);assert.equal(duo.registrations.length,1);
const records=await q("SELECT r.coser_native_core_kind kind,r.total_amount,r.stall_count,r.deposit,p.availability,p.assigned_date FROM public.registrations r JOIN public.coser_native_availability p ON p.registration_id=r.id ORDER BY kind");
assert.equal(records.length,5);assert.equal(records.reduce((n,r)=>n+Number(r.total_amount),0),600);assert(records.every(r=>Number(r.stall_count)===0&&Number(r.deposit)===0&&r.assigned_date===null));
let owner=await rpc('coser_native_read_mine',['tuibile',S,memberOne]);assert.equal(owner.entries.length,4);assert.deepEqual(owner.entries.find(x=>x.kind==='photographer').availability,[date1,date2]);assert.deepEqual(owner.entries.find(x=>x.kind==='solo').availability,[date1,date2]);
assert.equal((await rpc('coser_native_read_mine',['tuibile',S,'OUTSIDER'])).entries.length,0);
let staff=await rpc('coser_native_staff_roster',['tuibile',S,false]);assert.equal(staff.entries.filter(x=>x.registrationId).length,5);
assert.equal((await rpc('coser_native_assign_date',['tuibile',S,result.receipt,'solo',null,date1,'fixture-actor'])).code,'not-accepted');
let accepted=await rpc('coser_native_review',['tuibile',S,result.receipt,'solo','pending','accepted','fixture-actor','', 'P1',bankSnapshot]);assert.equal(accepted.ok,true);
assert.equal((await rpc('coser_native_assign_date',['tuibile',S,result.receipt,'solo',null,'2027-03-15','fixture-actor'])).code,'invalid-date');
assert.equal((await rpc('coser_native_assign_date',['tuibile',S,result.receipt,'solo',null,date2,'fixture-actor'])).assignedDate,date2);
assert.equal((await rpc('coser_native_assign_date',['tuibile',S,result.receipt,'solo',null,date1,'fixture-actor'])).code,'stale');
owner=await rpc('coser_native_read_mine',['tuibile',S,memberOne]);assert.equal(owner.entries.find(x=>x.kind==='solo').assignedDate,date2);
const photo=await rpc('coser_native_review',['tuibile',S,result.receipt,'photographer','pending','accepted','fixture-actor','',null,null]);assert.equal(photo.ok,true);
assert.equal((await rpc('coser_native_assign_date',['tuibile',S,result.receipt,'photographer',null,date2,'fixture-actor'])).code,'scope');
assert.equal((await rpc('coser_native_assign_date',['tuibile',S,result.receipt,'photographer',null,date1,'fixture-actor'])).code,'scope');
const onsite=await rpc('coser_native_staff_roster',['tuibile',S,true]);assert(onsite.entries.some(x=>x.kind==='solo'&&x.assignedDate===date2&&!x.externalPhotoUrl));assert(!onsite.entries.some(x=>x.kind==='photographer'));
const payment=await rpc('coser_native_report_transfer',['tuibile',S,result.receipt,'solo',memberOne,randomUUID(),'12345']);assert.equal(payment.ok,true);
assert.equal((await q("SELECT total_amount FROM public.registrations WHERE coser_native_core_kind='solo'"))[0].total_amount,'200');
console.log('PASS availability all five canonical entries; dedup/config/atomic replay/CAS/fee separation/staff/owner/onsite');
}finally{await db.close();}
