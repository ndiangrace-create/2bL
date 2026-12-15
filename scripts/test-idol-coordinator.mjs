import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const w=fs.readFileSync(process.env.TEST_WORKER_PATH||new URL('./worker.candidate.mjs',import.meta.url),'utf8');
const pick=(a,b)=>{const i=w.indexOf(a),j=w.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return w.slice(i,j)};
const tenant='tuibile',email='collab@example.invalid', valid=(id,event_id,status='報名中',date='2099-01-20',tn=tenant)=>({id,event_id,tenant_id:tn,status,portals:'市集報名',dates_json:[{date}]});
const sessions=[valid('A_TAICHUNG','YE'),valid('B_SINGLE','B'),valid('B_OTHER','B'),valid('C_DEFAULT','C'),valid('CLOSED','YE','已關閉'),valid('PAST','YE','報名中','2020-01-01'),valid('CLOSED_PREV','C','已關閉','2020-01-01'),valid('ARCH','YE','封存'),{...valid('HIDE','YE','已關閉'),portals:''},{...valid('CANCEL','YE','已關閉'),force_cancel:true},{...valid('NO_DATE','YE','已關閉'),dates_json:[]},valid('DOWN','YE','已下架'),valid('EXTERNAL','EX','報名中','2099-01-19','other')];
const events=['YE','B','C','EX','EMPTY'].map(id=>({id,status:'開放',tenant_id:id==='EX'?'other':tenant}));
let rows=[{id:'USER1',email,tenant_id:tenant,role:'onsite_staff',normalized_role:'onsite_staff',scope_type:'session',limit_sessions:'CLOSED_PREV',perms_json:{single_session_coordinator:{sessions:['CLOSED_PREV'],review:false},unrelatedPreference:true},active:true,is_active:true,updated_at:'2026-12-11T10:00:00+00:00'}];
let allow=true,writes=0, drift=false, unreadable=false, presentationWrites=0;
sessions[1].description='原文';sessions[1].fee=850;sessions[1].updated_at='2026-12-15T06:00:00Z';
const parse=q=>new URLSearchParams(q);
const eq=(p,k)=>p.get(k)?.replace(/^eq\./,'');
const inList=(p,k)=>(p.get(k)||'').replace(/^in\.\(|\)$/g,'').split(',').filter(Boolean);
function track(table,q){
 const p=parse(q), t=eq(p,'tenant_id'), ids=inList(p,'id'), es=inList(p,'event_id');
 if(table==='platform_staff')return [];
 assert.equal(t,tenant);
 const base={events,sessions,staff:rows}[table];
 if(!base)throw Error(table);
 if(unreadable&&table==='events')throw Error('fixture data service inaccessible');
 return base.filter(r=>r.tenant_id===t&&(!ids.length||ids.includes(r.id))&&(!es.length||es.includes(r.event_id))&&(!eq(p,'email')||eq(p,'email')===r.email)).map(r=>structuredClone(r));
}
const s=vm.createContext({Date,Intl,__name:()=>{},crypto,dbGet:async(_,t,q)=>track(t,q),safeJson:(x,f)=>typeof x==='string'?JSON.parse(x):x??f,
 verifyAdminToken:async(_,who,t)=>({email:who,tenant_id:t,role:'onsite_staff'}),verifyPlatformSuperAdmin:async()=>allow,_staffActive:r=>r?.is_active===true,
 jsonOk:data=>({data}),jsonErr:(error,status)=>({error,status}),nowIso:()=>new Date().toISOString(),
 sessionDateEntryEndKey:x=>String(x.endDate||x.date||x||'').slice(0,10),
 getSessionRow:async(_,id,t)=>structuredClone(sessions.find(x=>x.id===id&&x.tenant_id===t)),
 dbUpdateReturning:async(_,t,q,x)=>{if(t==='sessions'){
   const p=parse(q), row=sessions.find(x=>x.tenant_id===eq(p,'tenant_id')&&x.id===eq(p,'id')&&x.updated_at===eq(p,'updated_at'));
   if(!row)return [];
   assert.deepEqual(Object.keys(x).sort(),['description','updated_at']);presentationWrites++;Object.assign(row,x);return [row];
  } assert.equal(t,'staff'); if(drift)return []; const p=parse(q); if(rows[0].updated_at!==eq(p,'updated_at'))return []; writes++;Object.assign(rows[0],x);return [rows[0]];},
 dbInsert:async(_,t,r)=>{assert.equal(t,'staff');writes++;rows.push(r);}
});
vm.runInContext(pick('async function loadFreshAdminAuthorization(', 'function _scopeRows(')+pick('function coordinatorIds(', 'async function hAddStaff('),s);
const set=(d,action='sessionCoordinatorSetScope')=>s.hManageSessionCoordinator({},action,{_tenantId:tenant,targetEmail:email,email:'owner@example.invalid',...d});
const auth=()=>s.loadFreshAdminAuthorization({},email,'fixture',tenant);
const allowed=async()=>[...(await auth()).allowedSessionIds].sort();
assert.deepEqual(await allowed(),['CLOSED_PREV']);
allow=false;assert.equal((await set({sessionIds:['B_SINGLE'],eventIds:['YE'],canReview:false})).status,403);assert.equal(writes,0);allow=true;
for(const id of ['PAST','ARCH','HIDE','CANCEL','NO_DATE','DOWN','EXTERNAL'])assert.equal(!!(await set({sessionIds:[id],eventIds:['YE'],canReview:false})).error,true,id);
assert.equal(!!(await set({sessionIds:['B_SINGLE'],eventIds:['EX'],canReview:false})).error,true);
assert.equal(!!(await set({sessionIds:['B_SINGLE'],eventIds:'invalid',canReview:false})).error,true);
assert.equal(writes,0);
assert.equal((await set({sessionIds:['B_SINGLE','CLOSED_PREV','A_TAICHUNG','CLOSED'],eventIds:['YE','C'],canReview:false})).data.success,true);
assert.deepEqual(await allowed(),['A_TAICHUNG','B_SINGLE','CLOSED','CLOSED_PREV','C_DEFAULT']);
assert.equal((await s.hSessionCoordinator({},'sessionCoordinatorRoster',{_tenantId:tenant,email,token:'fixture',sessionId:'B_OTHER'})).status,403);
assert.equal(JSON.parse(rows[0].perms_json).unrelatedPreference,true);
assert.equal(sessions.find(r=>r.id==='CLOSED').status,'已關閉');
assert.ok((await s.hSessionCoordinator({},'sessionCoordinatorSessions',{_tenantId:tenant,email,token:'fixture'})).data.sessions.some(r=>r.id==='CLOSED'));
sessions.push(valid('A_FUTURE','YE'),valid('B_FUTURE','B'),valid('C_FUTURE','C'));
assert.deepEqual(await allowed(),['A_FUTURE','A_TAICHUNG','B_SINGLE','CLOSED','CLOSED_PREV','C_DEFAULT','C_FUTURE']);
assert.equal(!!(await set({sessionIds:['B_SINGLE'],canReview:false})).error,true);
drift=true;assert.equal(!!(await set({sessionIds:['B_SINGLE'],eventIds:[],canReview:false})).error,true);drift=false;
assert.equal((await set({sessionIds:['B_SINGLE'],eventIds:['YE'],canReview:false})).data.success,true);
assert.deepEqual(await allowed(),['A_FUTURE','A_TAICHUNG','B_SINGLE']);
unreadable=true;assert.deepEqual(await allowed(),['B_SINGLE']);unreadable=false;
assert.equal((await set({sessionIds:[],eventIds:['EMPTY'],canReview:false})).data.success,true);
assert.deepEqual(await allowed(),[]);
assert.equal((await s.hSessionCoordinator({},'sessionCoordinatorSessions',{_tenantId:tenant,email,token:'fixture'})).data.sessions.length,0);
sessions.push(valid('E_FUTURE','EMPTY')); assert.deepEqual(await allowed(),['E_FUTURE']);
console.log('PASS multiple direct and dynamic series grants, explicit preassignment is separate, does not open registration, archive/past/unlisted blocked, future events detected, exact tenant scope, revision protection, and legacy grants via mocked data.');

const readonly=async (action,sessionId,fields={})=>s.hSessionCoordinator({},action,{_tenantId:tenant,email,token:'fixture',sessionId,...fields});
assert.equal((await set({sessionIds:['B_SINGLE'],eventIds:['YE'],canReview:false,presentationSessionId:'A_TAICHUNG'})).data,undefined);
await set({sessionIds:['B_SINGLE'],eventIds:['YE'],canReview:false,presentationSessionId:'B_SINGLE'});
assert.equal((await auth()).coordinatorPresentationId,'B_SINGLE');
const {data:m}=await readonly('sessionCoordinatorReadPresentation','B_SINGLE');
assert.equal(m.description,'原文');
assert.equal((await readonly('sessionCoordinatorReadPresentation','A_TAICHUNG')).status,403);
assert.equal((await readonly('sessionCoordinatorSavePresentation','B_SINGLE',{description:'過期',revision:null})).status,409);
assert.equal((await readonly('sessionCoordinatorSavePresentation','B_SINGLE',{description:'展售品項　新版',revision:m.revision,fee:1})).data.success,true);
assert.equal(presentationWrites,1);assert.equal(sessions[1].fee,850);
assert.equal((await readonly('sessionCoordinatorReadPresentation','B_SINGLE')).data.description,'展售品項　新版');
await set({sessionIds:['B_SINGLE'],eventIds:[],canReview:false,presentationSessionId:''});
assert.equal((await readonly('sessionCoordinatorSavePresentation','B_SINGLE',{description:'不應儲存',revision:m.revision})).status,403);
assert.equal(presentationWrites,1);
console.log('PASS per-collaborator single-session text opt-in, optimistic revisions, revocation, no price/group writes, and save-readback');
