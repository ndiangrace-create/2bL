import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {applyCoordinatorRegistrationDetail} from './coordinator-registration-detail.mjs';

const root=new URL('../',import.meta.url);
const base=fs.readFileSync(new URL('worker.js',root),'utf8');
const extract=(name,next)=>base.slice(base.indexOf(name),base.indexOf(next,base.indexOf(name)+name.length));
const fixture=extract('function _registrationDates(', 'function _sessionDates(')+`
function stallDisplayPhotoPath(t,id){return t+'/'+id+'.jpg'}
function stallDisplayStorage(){return {base:'https://storage.example.invalid',headers:{}}}
const STALL_DISPLAY_PHOTO_BUCKET='review-photos';
function stallDisplayPhotoLink(s){return String(s||'').startsWith('https://')?s:''}
function _effectiveEquipmentMapForReg(r,s){return r.equipment_json}
function _equipmentTextFromMap(x){return equipSummaryFromJson(x)}
function normalizeEquipName(k){return k}
function _reviewStatus(r){return r.review_status}
function _payStatus(r){return r.payment_status}
function _checkinStatus(r){return r.checkin_status}
`+extract('function equipSummaryFromJson(', 'function addonSummaryFromJson(')+extract('function addonSummaryFromJson(', '\nfunction ')+`
async function loadFreshAdminAuthorization(...args){return freshFixtureAuth(...args)}
async function getSessionRow(...args){return fixtureSession(...args)}
async function hSessionCoordinator(env,action,b){
 const tid=b._tenantId,auth=await loadFreshAdminAuthorization(env,b.email,b.token,tid);
 if(auth?.role!=='session_coordinator')return jsonErr('無權限',403);
 const ids=auth.allowedSessionIds;
 if(action==='sessionCoordinatorSessions')return jsonOk({ids,canReview:auth.coordinatorCanReview,presentationSessionId:auth.coordinatorPresentationId||''});
 const sid=String(b.sessionId||'');
 if(!ids.includes(sid))return jsonErr('這場不在你的授權清單',403);
 if(action==='sessionCoordinatorRoster')return jsonOk({capacityUnchanged:true});
 if(action==='sessionCoordinatorCheckin')return jsonOk({checkinUnchanged:true});
 if(action==='sessionCoordinatorSavePresentation')return jsonOk({presentationUnchanged:true});
 if(action==='sessionCoordinatorReview'&&auth.coordinatorCanReview){
  const r=rows.find(x=>x.id===b.regId&&x.tenant_id===tid&&x.session_id===sid);
  if(!r)return jsonErr('無權限',403);
  r.review_status=b.status;return jsonOk({success:true});
 }
 return jsonErr('unsupported',400);
}
async function hAddStaff(){}
async function post(env,action,b) {
 if(action==='sessionCoordinatorReview'||action==='sessionCoordinatorCheckin'||action==='sessionCoordinatorSavePresentation')return hSessionCoordinator(env,action,b);
 return jsonErr('unsupported',400);
}
`;
const mockReg={
 id:'reg-idol',tenant_id:'tuibile',session_id:'idol',name:'測試聯絡人',brand_name:'測試攤位',phone:'0900000000',email:'vendor@example.invalid',sell_category:'文創',sell_items:'測試商品',
 brand_intro:'品牌介紹',fb_url:'https://social.example.invalid/profile',review_status:'待審核',payment_status:'未繳費',selected_dates_json:'["2027-03-06",{"date":"2027-03-07"}]',
 equipment_json:{桌子:2},addon_qty_json:{椅子:1},tax_id:'forbidden-tax',payment_last5:'forbidden-transfer',invoice_email:'forbidden-invoice',admin_note:'forbidden-internal',
 custom_fields_json:[{key:'boothWidth',label:'攤位寬度',value:'2 公尺'},{key:'registrationProductPhoto',kind:'registration_product_photo_v1',label:'商品照片',value:'https://photos.example.invalid/example'},{key:'stallDisplayPhoto',kind:'stall_display_photo_v1',label:'陳列照',value:'已上傳照片',path:'tuibile/reg-idol.jpg'}]
};
const rows=[mockReg,{...mockReg,id:'reg-ye',session_id:'future-ye'},{...mockReg,id:'reg-other',session_id:'other'},{...mockReg,id:'reg-cross',tenant_id:'other'}];
let queries=0,signs=0,role='session_coordinator',canReview=true,revoked=false,ignoreFilters=false;
const session={id:'idol',addons_json:[]};
const ctx=vm.createContext({
 rows, jsonOk:x=>x,jsonErr:(error,status)=>({error,status}),safeJson:(v,f)=>typeof v==='string'?JSON.parse(v):v??f,
 freshFixtureAuth:async()=>revoked?null:({role,allowedSessionIds:['idol','future-ye'],coordinatorCanReview:canReview}),
 fixtureSession:async(_,id,tenant)=>tenant==='tuibile'?{...session,id}:null,
 dbGet:async(_,table,q)=>{
  queries++;assert.equal(table,'registrations');
  const params=new URLSearchParams(q);
  if(ignoreFilters)return [rows[2]];
  return rows.filter(r=>['id','tenant_id','session_id'].every(k=>params.get(k)==='eq.'+r[k]));
 },
 fetch:async(url,opts)=>{
   signs++;assert.equal(url,'https://storage.example.invalid/object/sign/review-photos/tuibile/reg-idol.jpg');
   assert.equal(JSON.parse(opts.body).expiresIn,120);
   return {ok:true,json:async()=>({signedURL:'/object/sign/review-photos/tuibile/reg-idol.jpg?token=fixture'})};
 }
});
const worker=applyCoordinatorRegistrationDetail(fixture);
vm.runInContext(worker,ctx);
const D='sessionCoordinatorRegistrationDetail',P='sessionCoordinatorRegistrationPhoto';
const call=(act=D, sessionId='idol',regId='reg-idol')=>ctx.post({},act,{_tenantId:'tuibile',email:'lead@example.invalid',token:'fixture',sessionId,regId});
const {detail:d}=await call();
assert.equal((await ctx.post({},D,{_tenantId:'tuibile',sessionId:'idol',probe:true})).supported,true);
assert.equal((await ctx.post({},D,{_tenantId:'other',sessionId:'idol',probe:true})).status,403);
assert.deepEqual(JSON.parse(JSON.stringify(d.selectedDates)),['2027-03-06','2027-03-07']);
for(const key of ['name','phone','email','brandIntro','products','category','fb','equipmentText','addonText','reviewStatus','paymentStatus'])assert.ok(d[key],key);
assert.equal(d.customFields[0].value,'2 公尺');
assert.doesNotMatch(JSON.stringify(d),/forbidden-|reg-idol\.jpg/);
assert.equal((await call(P)).imageUrl,'https://storage.example.invalid/object/sign/review-photos/tuibile/reg-idol.jpg?token=fixture');
assert.equal((await call(D,'future-ye','reg-ye')).detail.id,'reg-ye');
const initial=queries;
assert.equal((await call(D,'other','reg-other')).status,403);
assert.equal((await call(P,'other','reg-other')).status,403);
canReview=false;assert.equal((await call()).status,403);assert.equal((await call(P)).status,403);
assert.equal((await call('sessionCoordinatorCheckin')).checkinUnchanged,true);
canReview=true;revoked=true;assert.equal((await call()).status,403);revoked=false;
role='onsite_staff';assert.equal((await call()).status,403);role='session_coordinator';
assert.equal(queries,initial);assert.equal(signs,1);
assert.equal((await call(P,'idol','reg-cross')).status,404);assert.equal((await call(D,'idol','reg-other')).status,404);
ignoreFilters=true;assert.equal((await call(P)).status,404);ignoreFilters=false;
mockReg.custom_fields_json[2].path='tuibile/reg-other.jpg';assert.equal((await call(P)).status,404);assert.equal(signs,1);
assert.ok((await call('sessionCoordinatorSavePresentation')).presentationUnchanged);
await ctx.post({},'sessionCoordinatorReview',{_tenantId:'tuibile',sessionId:'idol',regId:'reg-idol',status:'已錄取'});
assert.equal((await call()).detail.reviewStatus,'已錄取');
assert.throws(()=>applyCoordinatorRegistrationDetail(worker),/already present/);
assert.throws(()=>applyCoordinatorRegistrationDetail(fixture.replace('return hSessionCoordinator(env,action,b);','return null;')),/POST dispatcher/);
console.log('PASS original routes, assigned IDOL + existing series, field projection, review readback, cross-session/tenant, check-in-only, revoked, photo path/TTL, and overlay guards.');
