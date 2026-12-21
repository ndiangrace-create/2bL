// Independent P0 HTTP boundary. All values synthetic; only disposable CI loopback.
// No Worker routing changes, external calls, registration/payment provider or production credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
const root='http://127.0.0.1:53004';
const secret='isolated-p0-test-secret-never-production';
const tenant='httpfixture';
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(role){
 const input=b64({alg:'HS256',typ:'JWT'})+'.'+b64({role,exp:Math.floor(Date.now()/1000)+300});
 return input+'.'+createHmac('sha256',secret).update(input).digest('base64url');
}
async function request(path,role,body){
 const response=await fetch(root+path,{
   method:body===undefined?'GET':'POST',
   headers:{...(role?{Authorization:'Bearer '+jwt(role)}:{}),'Content-Type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)}),
   signal:AbortSignal.timeout(20000)
 });
 return {status:response.status,body:await response.json()};
}
const rpc='/rpc/create_bundle_registrations_atomic_v2_candidate';
function payload(group,bundle,sessions,tag){
 const rows=sessions.map((s,i)=>({
  id:'HTTP_'+tag+'_'+i,tenant_id:tenant,bundle_id:bundle,bundle_group_id:group,
  session_id:s,email:tag.toLowerCase()+'@example.invalid',phone:'0912345678',
  equipment_json:{},custom_fields_json:{},participants_json:{},stall_count:1,
  deposit:500,review_status:'待審核',payment_status:'未繳費',amount:1150,total_amount:1150,
  addon_amount:0,paid_amount:0,selected_dates_json:s==='HTTP_A'?['2027-01-16']:[],
  addon_qty_json:{},reminder_sent:false,created_at:'2027-01-01T00:00:00Z',
  agreement_accepted:true,agreement_viewed:true
 }));
 return {p_tenant_id:tenant,p_bundle_group_id:group,p_rows:rows,p_merges:[]};
}
async function invoke(p){
 const r=await request(rpc,'service_role',p);
 assert.equal(r.status,200,JSON.stringify(r));
 return r.body;
}
async function state(){
 const [r,s]=await Promise.all([
  request('/registrations?tenant_id=eq.'+tenant+'&select=id,bundle_group_id,session_id,payment_status,paid_amount,total_amount,deposit&order=id','service_role'),
  request('/sessions?tenant_id=eq.'+tenant+'&select=id,current_count&order=id','service_role')
 ]);
 assert.equal(r.status,200,JSON.stringify(r));assert.equal(s.status,200,JSON.stringify(s));
 return {rows:r.body,counts:Object.fromEntries(s.body.map(x=>[x.id,x.current_count]))};
}
function winner(results,loserCode){
 assert.equal(results.filter(r=>r.ok===true&&r.created===2).length,1,JSON.stringify(results));
 assert.equal(results.filter(r=>r.ok===false&&r.code===loserCode).length,1,JSON.stringify(results));
}
test('real PostgREST RPC: permissions, rollback, day-capacity contention, group-key contention and persisted financial state',async()=>{
 const empty=await state();
 assert.equal(empty.rows.length,0);assert.ok(Object.values(empty.counts).every(n=>n===0));
 const valid=payload('ROLLBACK','HTTP_HI',['HTTP_H','HTTP_I'],'ROLLBACK');
 for(const role of [null,'authenticated']){
  const r=await request(rpc,role,valid);
  assert.ok([401,403,404].includes(r.status),JSON.stringify(r));
 }
 assert.deepEqual(await state(),empty,'Browser roles cannot create rows or reserve capacity');
 const bad=structuredClone(valid);
 delete bad.p_rows[1].equipment_json;
 const failure=await invoke(bad);
 assert.deepEqual(failure,{ok:false,code:'transaction-rejected'});
 assert.deepEqual(await state(),empty,'Second leg insertion failure must undo first leg and both counts');
 const day=[payload('DAY_LEFT','HTTP_AB',['HTTP_A','HTTP_B'],'DAY_LEFT'),payload('DAY_RIGHT','HTTP_AC',['HTTP_A','HTTP_C'],'DAY_RIGHT')];
 const dayResults=await Promise.all(day.map(invoke));
 winner(dayResults,'day-capacity-exceeded');
 let s=await state();
 assert.equal(s.rows.length,2);assert.equal(s.counts.HTTP_A,1);
 assert.equal(s.counts.HTTP_B+s.counts.HTTP_C,1);
 assert.equal(s.rows.filter(r=>r.session_id==='HTTP_A').length,1);
 const dayWinner=day[dayResults.findIndex(r=>r.ok)];
 assert.deepEqual(s.rows.map(r=>r.id).sort(),dayWinner.p_rows.map(r=>r.id).sort());
 const daySnapshot=s;
 assert.equal((await invoke(dayWinner)).code,'bundle-group-already-used');
 assert.deepEqual(await state(),daySnapshot,'Retry with same group must not create anything');
 const groups=[payload('SHARED_GROUP','HTTP_DE',['HTTP_D','HTTP_E'],'GROUP_LEFT'),payload('SHARED_GROUP','HTTP_FG',['HTTP_F','HTTP_G'],'GROUP_RIGHT')];
 const groupResults=await Promise.all(groups.map(invoke));
 winner(groupResults,'bundle-group-already-used');
 s=await state();
 assert.equal(s.rows.length,4);
 assert.equal(s.rows.filter(r=>r.bundle_group_id==='SHARED_GROUP').length,2);
 assert.equal(s.counts.HTTP_D+s.counts.HTTP_E+s.counts.HTTP_F+s.counts.HTTP_G,2);
 assert.equal(s.counts.HTTP_H+s.counts.HTTP_I,0);
 const groupWinner=groups[groupResults.findIndex(r=>r.ok)];
 assert.deepEqual(s.rows.filter(r=>r.bundle_group_id==='SHARED_GROUP').map(r=>r.id).sort(),groupWinner.p_rows.map(r=>r.id).sort());
 for(const r of s.rows){
  assert.equal(r.payment_status,'未繳費');assert.equal(Number(r.paid_amount),0);
  assert.equal(Number(r.total_amount),1150);assert.equal(Number(r.deposit),500);
 }
 console.log('Independent real HTTP regression: no partial registrations, no duplicate group, no day overbooking, all persisted rows unpaid. Synthetic fixture only.');
});

const singleRpc='/rpc/create_registration_atomic_v2_candidate';
function single(session,tag,dates=[]){
 const row=payload('unused','unused',[session],tag).p_rows[0];
 return {p_tenant_id:tenant,p_row:{...row,bundle_id:'',bundle_group_id:'',selected_dates_json:dates}};
}
async function invokeSingle(p){
 const response=await request(singleRpc,'service_role',p);
 assert.equal(response.status,200,JSON.stringify(response));return response.body;
}
test('independent single NEW and two-leg candidate transactions share day/total locks',async()=>{
 const baseline=await state(),rollback=single('HTTP_R','SINGLE_ROLLBACK');
 for(const role of [null,'authenticated']){
  const result=await request(singleRpc,role,rollback);
  assert.ok([401,403,404].includes(result.status),JSON.stringify(result));
 }
 const bad=structuredClone(rollback);delete bad.p_row.equipment_json;
 assert.deepEqual(await invokeSingle(bad),{ok:false,code:'transaction-rejected'});
 const bundleSpoof=structuredClone(rollback);bundleSpoof.p_row.bundle_group_id='NOT_A_SINGLE';
 assert.deepEqual(await invokeSingle(bundleSpoof),{ok:false,code:'row-identity-invalid'});
 const paidSpoof=structuredClone(rollback);paidSpoof.p_row.paid_amount=1150;
 assert.deepEqual(await invokeSingle(paidSpoof),{ok:false,code:'row-identity-invalid'});
 assert.deepEqual(await state(),baseline,'rejected single requests must not reserve capacity or write rows');

 const exercise=async({session,other,bundle,tag,dates,loserCode})=>{
  const one=single(session,tag+'_SINGLE',dates);
  const two=payload(tag+'_GROUP',bundle,[session,other],tag+'_BUNDLE');
  two.p_rows[0].selected_dates_json=dates;
  const result=await Promise.all([invokeSingle(one),invoke(two)]);
  assert.equal(result.filter(x=>x.ok===true).length,1,JSON.stringify(result));
  assert.equal(result.filter(x=>x.ok===false&&x.code===loserCode).length,1,JSON.stringify(result));
  const snapshot=await state();
  assert.equal(snapshot.counts[session],1);
  assert.equal(snapshot.counts[other],result[1].ok?1:0);
  const rows=snapshot.rows.filter(x=>[session,other].includes(x.session_id));
  const expected=result[0].ok?[one.p_row.id]:two.p_rows.map(x=>x.id);
  assert.deepEqual(rows.map(x=>x.id).sort(),expected.sort());
  assert.equal(result[0].ok?result[0].created:result[1].created,result[0].ok?1:2);
  assert.equal(rows.filter(x=>x.session_id===session).length,1);
  for(const row of rows){
   assert.equal(row.payment_status,'未繳費');assert.equal(Number(row.paid_amount),0);
   assert.equal(Number(row.total_amount),1150);assert.equal(Number(row.deposit),500);
  }
  const retry=result[0].ok?await invokeSingle(one):await invoke(two);
  assert.equal(retry.ok,false);
  assert.deepEqual(await state(),snapshot,'retry cannot claim a second slot');
 };
 await exercise({session:'HTTP_X',other:'HTTP_Y',bundle:'HTTP_XY',tag:'CROSS_DAY',dates:['2027-01-16'],loserCode:'day-capacity-exceeded'});
 await exercise({session:'HTTP_W',other:'HTTP_V',bundle:'HTTP_WV',tag:'CROSS_TOTAL',dates:[],loserCode:'capacity-exceeded'});

 // Different days may both succeed: do not mistake a per-day cap for a session cap.
 const days=[single('HTTP_Z','SINGLE_DAY1',['2027-01-16']),single('HTTP_Z','SINGLE_DAY2',['2027-01-17'])];
 const dayResult=await Promise.all(days.map(invokeSingle));
 assert.ok(dayResult.every(x=>x.ok&&x.created===1),JSON.stringify(dayResult));
 const done=await state();
 assert.equal(done.counts.HTTP_Z,2);
 assert.equal(done.rows.filter(x=>x.session_id==='HTTP_Z').length,2);
 assert.equal(done.counts.HTTP_R,0);
 console.log('P0 single/bundle candidate shared lock verified: day and total contention, rollback, role boundary, distinct days, persisted unpaid state. Not legacy/manual/payment verification.');
});
