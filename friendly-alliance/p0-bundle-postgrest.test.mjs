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
async function request(path,role,body,method){
 const response=await fetch(root+path,{
   method:method||(body===undefined?'GET':'POST'),
   headers:{...(role?{Authorization:'Bearer '+jwt(role)}:{}),'Content-Type':'application/json',...(method==='PATCH'?{Prefer:'return=representation'}:{})},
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
 const [r,s,items,invoices]=await Promise.all([
  request('/registrations?tenant_id=eq.'+tenant+'&select=id,bundle_group_id,session_id,payment_status,paid_amount,total_amount,deposit&order=id','service_role'),
  request('/sessions?tenant_id=eq.'+tenant+'&select=id,current_count&order=id','service_role'),
  request('/registration_items?tenant_id=eq.'+tenant+'&select=registration_id,item_type,amount&order=registration_id,item_type','service_role'),
  request('/invoices?tenant_id=eq.'+tenant+'&select=registration_id,amount,status,email&order=registration_id','service_role')
 ]);
 assert.equal(r.status,200,JSON.stringify(r));assert.equal(s.status,200,JSON.stringify(s));
 assert.equal(items.status,200);assert.equal(invoices.status,200);
 return {rows:r.body,counts:Object.fromEntries(s.body.map(x=>[x.id,x.current_count])),items:items.body,invoices:invoices.body};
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


// Actual reviewed main registration handlers composed with the independent
// pricing/ownership/module candidates and invoked against real disposable RPCs.
import {readFile} from 'node:fs/promises';
import {makeAtomicRouteHarness,buildAtomicRouteCandidate} from './p0-route-rpc-candidate.mjs';

test('reviewed Worker handler composition -> real PostgREST: price, race, rejection, unknown outcome and no historical merge', {timeout:90000}, async()=>{
 const dir=process.env.P0_LATEST_MAIN;
 assert.ok(dir,'Expected pinned main checkout for real handler test');
 const input={front:await readFile(dir+'/index.html','utf8'),worker:await readFile(dir+'/worker.js','utf8')};
 const calls=[],finals=[],logs=[];
 let serial=0,gate=null,mode='normal',readFault=null;
 async function dbGet(_env,table,query){
  assert.ok(['sessions','session_bundles','registrations','members','tenant_settings'].includes(table),table);
  if(readFault===table)throw Error('synthetic pre-write read failure');
  const response=await request('/'+table+'?'+query,'service_role');
  assert.equal(response.status,200,JSON.stringify(response));
  assert.ok(Array.isArray(response.body));
  return response.body;
 }
 const handler=makeAtomicRouteHarness(input,{
  dbGet,
  getSessionRow:async(env,id,t)=>{
   assert.equal(t,tenant);const rows=await dbGet(env,'sessions','tenant_id=eq.'+t+'&id=eq.'+encodeURIComponent(id)+'&select=*');
   return rows[0]||null;
  },
  dbRpc:async(_e,name,p)=>{
   assert.ok(['create_registration_finance_guard_candidate','create_bundle_finance_guard_candidate'].includes(name),name);
   calls.push({name,p:structuredClone(p)});
   if(gate)await gate();
   const result=await request('/rpc/'+name,'service_role',p);
   assert.equal(result.status,200,JSON.stringify(result));
   if(mode==='lost'&&result.body.ok)throw Error('synthetic response lost after DB commit');
   if(mode==='mismatch'&&result.body.ok)return {...result.body,id:'WRONG_ID'};
   return result.body;
  },
  genId:prefix=>'ROUTE_'+prefix+'_'+(++serial),nowIso:()=>new Date().toISOString(),
  finalizeRegistrationSafely:async(_env,t,b,_s,id,meta)=>{
   assert.equal(t,tenant);
   assert.equal(meta.financeCommitted,true,'Only a confirmed atomic finance receipt may skip legacy finance inserts');
   const snapshot=await state();
   const persisted=snapshot.rows.find(x=>x.id===id);
   const expected=Object.fromEntries(Object.entries({stall_fee:meta.fee,deposit:meta.deposit,equipment:meta.equipTotal,addon:meta.addonTotal}).filter(([,n])=>n>0));
   assert.deepEqual(Object.fromEntries(snapshot.items.filter(x=>x.registration_id===id).map(x=>[x.item_type,Number(x.amount)])),expected);
   const invoices=snapshot.invoices.filter(x=>x.registration_id===id);
   assert.equal(invoices.length,meta.invoiceStatus&&meta.total-meta.deposit>0?1:0);
   if(invoices.length){assert.equal(Number(invoices[0].amount),meta.total-meta.deposit);assert.equal(invoices[0].status,'待開立');}
   assert.ok(persisted,'Finalization must follow an actual committed registration');
   assert.equal(persisted.session_id,b.sessionId);assert.equal(Number(persisted.total_amount),meta.total);
   assert.equal(persisted.payment_status,'未繳費');
   finals.push({id,total:meta.total});
  },
  jsonErr:error=>({error}),jsonOk:value=>value,logError:(_e,event)=>logs.push(event),
  console:{error:()=>{}}
 });
 const body=(session,tag,more={})=>({_tenantId:tenant,sessionId:session,email:tag+'@example.invalid',phone:'0912345678',name:'Synthetic',stallCount:1,selectedDates:['2027-01-16'],equip:{desk:2,hidden:5},addonQty:{0:2,1:9},agreementAccepted:true,agreementViewed:true,...more});
 const singleRoute=(p)=>handler.hRegister({},p);
 const bundleRoute=(p)=>handler.hRegisterBundle({},p);
 const initial=await state();
 assert.ok(!initial.rows.some(x=>x.id.startsWith('ROUTE_')));

 const spoof=await singleRoute(body('ROUTE_A','spoof',{bundleFee:0,bundleGroupId:'SPOOF'}));
 assert.ok(spoof.error);assert.equal(calls.length,0);assert.deepEqual(await state(),initial);
 const closed=await bundleRoute(body('ROUTE_G','closed',{bundleId:'ROUTE_GH'}));
 assert.ok(closed.error);assert.equal(calls.length,0);assert.deepEqual(await state(),initial);

 // The odd bundle price must be allocated on the server. The second session
 // uses its own dates, and closed equipment/add-ons cannot inflate charges.
 const paidQuote=await bundleRoute(body('ROUTE_C','fresh',{bundleId:'ROUTE_CD',bundleFee:1,bundleGroupId:'SPOOF'}));
 assert.equal(paidQuote.success,true,JSON.stringify(paidQuote));
 assert.equal(paidQuote.count,2);assert.equal(paidQuote.mergedCount,0);
 assert.equal(paidQuote.dueTotal,2481);
 assert.deepEqual(paidQuote.registrations.map(x=>x.total),[1241,1240]);
 const createdCall=calls[0];
 assert.equal(createdCall.name,'create_bundle_finance_guard_candidate');
 assert.deepEqual(createdCall.p.p_merges,[]);
 assert.deepEqual(createdCall.p.p_rows.map(x=>x.selected_dates_json),[['2027-01-16'],['2027-02-13','2027-02-14']]);
 assert.ok(createdCall.p.p_rows.every(x=>x.bundle_group_id===paidQuote.bundleGroupId&&x.bundle_group_id!=='SPOOF'&&x.paid_amount===0));
 assert.equal(finals.length,2);
 const afterBundle=await state();
 assert.equal(afterBundle.items.filter(x=>paidQuote.registrations.some(y=>y.id===x.registration_id)).length,8);
 assert.equal(afterBundle.invoices.filter(x=>paidQuote.registrations.some(y=>y.id===x.registration_id)).length,2);
 // No direct HTTP finance backfill, even for service_role. The helper
 // must be reachable only from the guarded registration transactions.
 const beforeDirect=await state();
 const direct={p_tenant:tenant,p_id:paidQuote.registrations[0].id,p_finance:{fee:650,equipment:50}};
 for(const role of [null,'authenticated','service_role']){
  const blocked=await request('/rpc/p0_write_registration_finance_candidate',role,direct);
  assert.ok([401,403,404].includes(blocked.status),JSON.stringify(blocked));
 }
 assert.deepEqual(await state(),beforeDirect);
 // A second-leg finance insert error must undo both registrations, both counters,
 // all items and any invoice inserted for the first leg.
 const beforeFinanceFault=await state(),beforeFaultFinals=finals.length;
 const financeFault=await bundleRoute(body('ROUTE_C','finance-fault',{bundleId:'ROUTE_CD'}));
 assert.ok(financeFault.error,JSON.stringify(financeFault));
 assert.deepEqual(await state(),beforeFinanceFault);
 assert.equal(finals.length,beforeFaultFinals);
 // The same request with the test-only fault absent is not required to repair
 // a partial state: a different valid request can use the untouched capacity.
 assert.equal(afterBundle.counts.ROUTE_C,1);assert.equal(afterBundle.counts.ROUTE_D,1);
 assert.ok(paidQuote.registrations.every(x=>afterBundle.rows.some(y=>y.id===x.id&&Number(y.total_amount)===x.total)));

 // Both real handler preparations finish before either enters the shared lock.
 let arrivals=0,release;
 const both=new Promise(resolve=>{release=resolve});
 gate=async()=>{
  if(++arrivals===2)release();
  let timer;try{await Promise.race([both,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('race barrier timed out')),10000)})]);}finally{clearTimeout(timer);}
 };
 const race=await Promise.all([singleRoute(body('ROUTE_A','race-one')),bundleRoute(body('ROUTE_A','race-two',{bundleId:'ROUTE_AB'}))]);
 gate=null;
 assert.equal(arrivals,2,'Both prepared requests reached the actual RPC boundary');
 assert.equal(race.filter(x=>x.success===true).length,1,JSON.stringify(race));
 assert.equal(race.filter(x=>x.error).length,1,JSON.stringify(race));
 const afterRace=await state();
 assert.equal(afterRace.counts.ROUTE_A,1);
 assert.equal(afterRace.counts.ROUTE_B,race[1].success?1:0);
 assert.equal(finals.length,2+(race[1].success?2:1));
 if(race[0].success)assert.equal(race[0].total,1340);

 // Lost response is not evidence of rollback. The row exists, finalization
 // is not claimed, and neither a retry nor a mixed bundle may rewrite it.
 const beforeLostFinals=finals.length;
 mode='lost';
 const lost=await singleRoute(body('ROUTE_E','lost'));
 mode='normal';
 assert.ok(lost.error?.includes('勿重複報名或付款'),JSON.stringify(lost));
 const lostId=calls.at(-1).p.p_row.id;
 assert.ok(lost.error.includes(lostId));
 const afterLost=await state();
 assert.equal(afterLost.counts.ROUTE_E,1);
 assert.equal(afterLost.rows.filter(x=>x.id===lostId).length,1);
 assert.equal(afterLost.items.filter(x=>x.registration_id===lostId).length,4);
 assert.equal(afterLost.items.filter(x=>x.registration_id===lostId).reduce((n,x)=>n+Number(x.amount),0),1340);
 assert.equal(Number(afterLost.invoices.find(x=>x.registration_id===lostId).amount),840);
 assert.equal(finals.length,beforeLostFinals);
 const beforeRetry=calls.length;
 assert.ok((await singleRoute(body('ROUTE_E','lost'))).error);
 assert.ok((await bundleRoute(body('ROUTE_E','lost',{bundleId:'ROUTE_EF'}))).error);
 assert.equal(calls.length,beforeRetry);assert.deepEqual(await state(),afterLost);

 mode='mismatch';
 const ambiguous=await singleRoute(body('ROUTE_I','mismatch'));
 mode='normal';
 assert.ok(ambiguous.error?.includes('勿重複報名或付款'));
 assert.equal(finals.length,beforeLostFinals);
 assert.ok(logs.some(x=>x.detail?.registrationId===lostId));
 const end=await state();
 assert.equal(end.counts.ROUTE_I,1);
 assert.equal(end.counts.ROUTE_F,0);assert.equal(end.counts.ROUTE_G,0);assert.equal(end.counts.ROUTE_H,0);
 assert.ok(end.rows.filter(x=>x.id.startsWith('ROUTE_')).every(x=>x.payment_status==='未繳費'&&Number(x.paid_amount)===0));
 // Deterministically edit configuration AFTER the real handler has calculated
 // its quote but BEFORE its RPC. Only disposable fixture rows are modified.
 const change=async(table,id,patch)=>{
  const result=await request('/'+table+'?tenant_id=eq.'+tenant+'&id=eq.'+id,'service_role',patch,'PATCH');
  assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.body.length,1);
 };
 const beforeConfig=await state(),beforeConfigFinals=finals.length;
 for(const [submit,table,id,patch] of [
  [()=>singleRoute(body('ROUTE_F','stale-single',{selectedDates:['2027-02-13']})),'sessions','ROUTE_F',{deposit:900}],
  [()=>bundleRoute(body('ROUTE_C','stale-pair-price',{bundleId:'ROUTE_CD'})),'session_bundles','ROUTE_CD',{bundle_price:1701}],
  [()=>bundleRoute(body('ROUTE_C','stale-second-leg',{bundleId:'ROUTE_CD'})),'sessions','ROUTE_D',{deposit:800}]
 ]){
  let reached=false;
  gate=async()=>{assert.equal(reached,false);reached=true;await change(table,id,patch)};
  const rejected=await submit();gate=null;
  assert.ok(reached,'The mutation must occur after preparation at the RPC boundary');
  assert.ok(rejected.error?.includes('設定已更新'),JSON.stringify(rejected));
  assert.deepEqual(await state(),beforeConfig,'No stale registration or capacity write');
  assert.equal(finals.length,beforeConfigFinals,'No finalization of stale quote');
  const guarded=calls.at(-1);
  for(const role of [null,'authenticated']){
   const denied=await request('/rpc/'+guarded.name,role,guarded.p);
   assert.ok([401,403,404].includes(denied.status),JSON.stringify(denied));
  }
  const missing=structuredClone(guarded.p);
  if(guarded.name==='create_registration_finance_guard_candidate')missing.p_session_snapshot=null;
  else missing.p_bundle_snapshot=null;
  const invalid=await request('/rpc/'+guarded.name,'service_role',missing);
  assert.equal(invalid.status,200);assert.equal(invalid.body.code,'quote-snapshot-invalid');
 }
 const freshSingle=await singleRoute(body('ROUTE_F','fresh-single',{selectedDates:['2027-02-13']}));
 assert.equal(freshSingle.success,true,JSON.stringify(freshSingle));assert.equal(freshSingle.total,1740);
 const freshBundle=await bundleRoute(body('ROUTE_C','fresh-pair',{bundleId:'ROUTE_CD'}));
 assert.equal(freshBundle.success,true,JSON.stringify(freshBundle));
 assert.equal(freshBundle.dueTotal,3181);
 assert.equal(finals.length,beforeConfigFinals+3);
 console.log('Configuration snapshot guard: session deposit, bundle price and second-leg deposit changes rejected before any writes; fresh quotes persisted.');
 // Use the real clock and an unchanged canonical schedule. The handler sees
 // an active window, then waits at the RPC boundary until it has expired.
 // Also cover a later second window, which must not make the gap bookable.
 const beforeTime=await state(),beforeTimeFinals=finals.length;
 for(const [id,submit] of [
  ['ROUTE_F',()=>singleRoute(body('ROUTE_F','expired-single',{selectedDates:['2027-02-13']}))],
  ['ROUTE_D',()=>bundleRoute(body('ROUTE_C','expired-second',{bundleId:'ROUTE_CD'}))]
 ]){
  const now=Date.now(),deadline=now+5000;
  const iso=ms=>new Date(ms).toISOString();
  const schedule={enabled:true,windows:[
   {stage:1,openAt:iso(now-60000),closeAt:iso(deadline)},
   {stage:2,openAt:iso(deadline+60000),closeAt:iso(deadline+120000)}
  ]};
  await change('sessions',id,{registration_schedule_json:schedule});
  let reached=false;
  gate=async()=>{reached=true;assert.ok(Date.now()<deadline,'Handler must have reached RPC while the window is active');await new Promise(resolve=>setTimeout(resolve,Math.max(0,deadline-Date.now()+100)));};
  const expired=await submit();gate=null;
  assert.ok(reached,'Real handler preparation must precede time-based rejection');
  assert.ok(expired.error?.includes('報名時段已關閉或暫停'),JSON.stringify(expired));
  assert.deepEqual(await state(),beforeTime,'Unchanged schedule must not permit writes after the window closes');
  assert.equal(finals.length,beforeTimeFinals);
  // Reopen using a new, currently active canonical window and keep the
  // original fixture intact for the next independent scenario.
  await change('sessions',id,{registration_schedule_json:null});
 }
 const resumed=await singleRoute(body('ROUTE_F','after-window-reset',{selectedDates:['2027-02-13']}));
 assert.equal(resumed.success,true,JSON.stringify(resumed));assert.equal(resumed.total,1740);
 assert.equal(finals.length,beforeTimeFinals+1);
 console.log('Registration window guard: real clock crossing and paused gap on single and second bundle leg rejected before writes; open registration resumed.');

 // Real member rows and real scoped settings reads, with explicit pre-write
 // transport failure injection. Neither an ambiguous member nor a lost read
 // may create a registration, reserve capacity, or create finance records.
 const beforeIdentity=await state(),beforeIdentityCalls=calls.length,beforeIdentityFinals=finals.length;
 for(const tag of ['known-mismatch','ambiguous-member']){
  for(const submit of [
   ()=>singleRoute(body('ROUTE_J',tag)),
   ()=>bundleRoute(body('ROUTE_C',tag,{bundleId:'ROUTE_CD'}))
  ]){
   const denied=await submit();
   assert.ok(denied.error?.includes(tag==='known-mismatch'?'手機不一致':'無法核對會員資料'),JSON.stringify(denied));
   assert.equal(calls.length,beforeIdentityCalls);
   assert.equal(finals.length,beforeIdentityFinals);
   assert.deepEqual(await state(),beforeIdentity);
  }
 }
 for(const table of ['members','tenant_settings']){
  for(const submit of [
   ()=>singleRoute(body('ROUTE_J','read-failed-'+table)),
   ()=>bundleRoute(body('ROUTE_C','read-failed-'+table,{bundleId:'ROUTE_CD'}))
  ]){
   readFault=table;
   let denied;
   try{denied=await submit();}finally{readFault=null;}
   assert.ok(denied.error?.includes(table==='members'?'無法核對會員資料':'無法核對報名設定'),JSON.stringify(denied));
   assert.equal(calls.length,beforeIdentityCalls);
   assert.equal(finals.length,beforeIdentityFinals);
   assert.deepEqual(await state(),beforeIdentity);
  }
 }
 const verified=await singleRoute(body('ROUTE_J','verified-member'));
 assert.equal(verified.success,true,JSON.stringify(verified));
 assert.equal(verified.total,1340);
 assert.equal(calls.length,beforeIdentityCalls+1);
 assert.equal(finals.length,beforeIdentityFinals+1);
 const verifiedId=calls.at(-1).p.p_row.id;
 const memberReg=await request('/registrations?tenant_id=eq.'+tenant+'&id=eq.'+verifiedId+'&select=id,review_status,payment_status,paid_amount','service_role');
 assert.equal(memberReg.status,200);
 assert.equal(memberReg.body.length,1);
 assert.equal(memberReg.body[0].review_status,'已錄取');
 assert.equal(memberReg.body[0].payment_status,'未繳費');
 assert.equal(Number(memberReg.body[0].paid_amount),0);
 console.log('Member and tenant setting pre-write read guard: single/bundle mismatch, ambiguous identity, injected lookup failure rejected; verified fast-pass persisted. No transactional member/settings lock yet.');
 console.log('Atomic finance verified: registration items and pending invoice records commit with registration/capacity, second-leg SQL failure rolls back both legs, response loss retains complete finance detail. Mail/member/seat effects remain spies.');
});

test('candidate actual finalizer skips legacy finance ONLY for confirmed internal meta flag',async()=>{
 const dir=process.env.P0_LATEST_MAIN;
 const input={front:await readFile(dir+'/index.html','utf8'),worker:await readFile(dir+'/worker.js','utf8')};
 const {worker}=buildAtomicRouteCandidate(input);
 const start=worker.indexOf('async function finalizeRegistration('),end=worker.indexOf('async function finalizeRegistrationSafely(',start);
 assert.ok(start>=0&&end>start);
 let finance=0,members=0,mails=0;
 const build=new Function('createRegistrationFinanceRecords','upsertMember','getTenantCtx','getDisplayName','mailRegConfirm','logError',worker.slice(start,end)+'\nreturn finalizeRegistration;');
 const finalize=build(async()=>{finance++},async()=>{members++},async()=>({}),()=>'',async()=>{mails++},()=>{});
 const pending=[];const ctx={waitUntil:p=>pending.push(p)};
 for(const committed of [true,false]){
  await finalize({},tenant,{sessionId:'TEST',email:'synthetic@example.invalid'}, {},'TEST',{financeCommitted:committed},ctx);
 }
 await Promise.all(pending);
 assert.equal(finance,1);assert.equal(members,2);assert.equal(mails,2);
});
