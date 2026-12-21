import {test} from 'node:test';
import assert from 'node:assert/strict';
import {marketQuery,marketResult,ownMarketQuery,ownMarketResult} from '../site/market-map-client.mjs';
const id='10000000-0000-4000-a000-000000000001';
const row={id,resource_type:'market_event',origin:'external_facebook',name:'測試市集',city:'台中市',address:'隔離地址',organizer:'測試主辦',start_date:'2027-01-16',end_date:'2027-01-17',deadline:'2027-01-15',latitude:24.1,longitude:120.6,application_url:'https://example.invalid/form',source_url:'https://www.facebook.com/groups/example/posts/123/',recruitment_status:'open',evidence:'not public',reviewed_by:'secret'};
test('public query only sends date, recruitment and pagination parameters',()=>{
 for(const kind of ['today','week','month','nextMonth'])assert.equal(new URL(marketQuery({kind})).searchParams.get('kind'),kind);
 const u=new URL(marketQuery({kind:'custom',from:'2027-01-01',to:'2027-01-31',recruiting:true,after:id}));
 assert.equal(u.pathname,'/market-intel/public');assert.deepEqual(Object.fromEntries(u.searchParams),{kind:'custom',recruiting:'true',limit:'30',from:'2027-01-01',to:'2027-01-31',after:id});
 for(const q of [{kind:'bad'},{after:'bad'},{recruiting:'true'},{kind:'custom',from:'2027-02-29',to:'2027-03-01'},{kind:'custom',from:'2027-01-31',to:'2027-01-01'}])assert.throws(()=>marketQuery(q));
});
test('map contract only returns public fields and rejects malformed coordinates and URLs',()=>{
 const r=marketResult({ok:true,rows:[row],next:id});assert.equal(r.after,id);assert.equal(r.events[0].application,row.application_url);assert.equal(r.events[0].lat,24.1);
 assert.equal(Object.hasOwn(r.events[0],'evidence'),false);assert.equal(Object.hasOwn(r.events[0],'reviewed_by'),false);
 for(const bad of [{latitude:0},{longitude:180},{application_url:'javascript:alert(1)'},{source_url:'https://name:secret@example.invalid'},{start_date:'2027-02-30'},{origin:'internal'},{id:'bad'}])assert.throws(()=>marketResult({ok:true,rows:[{...row,...bad}]}));
 assert.throws(()=>marketResult({ok:true,rows:[],next:'bad'}));
 assert.deepEqual(marketResult({ok:true,rows:[]}),{events:[],after:null});
});

test('market client rejects duplicate, overlapping and reversed terminal pages and cursor gaps',()=>{
 const a=row,b={...row,id:'10000000-0000-4000-a000-000000000002'},c={...row,id:'10000000-0000-4000-a000-000000000003'};
 const page=(rows,next=null)=>({ok:true,rows,next});
 assert.equal(marketResult(page([b,c],c.id),a.id).after,c.id);
 assert.equal(marketResult(page([b,c]),a.id).events.length,2);
 for(const bad of [page([a,b]),page([c,b]),page([b,b]),page([b],c.id),page([],c.id),page([b],a.id),page([b],'')])assert.throws(()=>marketResult(bad,a.id));
 assert.throws(()=>marketResult(page([a]),'bad'));
});

test('own source accepts filtered empty pages and source cursors, isolates identity and exact booking URL',()=>{
 const own={id:'S_1',resource_type:'own_market_session',origin:'2bl',name:'自家活動',city:'台中市',address:'測試地址',dates:['2027-01-16','2027-01-19'],start_date:'2027-01-16',end_date:'2027-01-19',latitude:24.1,longitude:120.6,application_url:'https://2b-love.com/?page=session&ses=S_1',registration_schedule_json:'private'};
 const u=new URL(ownMarketQuery({kind:'custom',from:'2027-01-01',to:'2027-01-31',recruiting:true,after:'A_0'}));
 assert.equal(u.pathname,'/market-intel/own-public');assert.equal(u.searchParams.get('after'),'A_0');assert.equal(u.searchParams.get('recruiting'),'true');
 assert.deepEqual(ownMarketResult({ok:true,rows:[],next:'S_0'},'A_0'),{events:[],after:'S_0'});
 const p=ownMarketResult({ok:true,rows:[own],next:'S_9'},'S_0');
 assert.equal(p.after,'S_9');assert.equal(p.events[0].id,'own-S_1');assert.deepEqual(p.events[0].dates,own.dates);
 assert.equal(Object.hasOwn(p.events[0],'registration_schedule_json'),false);
 assert.equal(p.events[0].application,'https://2b-love.com/?tenant=tuibile&page=session&ses=S_1');
 for(const bad of [{dates:['2027-01-19','2027-01-16']},{dates:['2027-01-16','2027-01-16']},{end_date:'2027-01-18'},{application_url:'https://example.invalid/'},{application_url:own.application_url+'&redirect=x'},{application_url:own.application_url+'&tenant=other'},{origin:'external_facebook'},{latitude:0}])assert.throws(()=>ownMarketResult({ok:true,rows:[{...own,...bad}]}));
 for(const bad of [{rows:[],next:'S_0'},{rows:[own],next:'S_0'},{rows:[own,own]},{rows:[own],next:''}])assert.throws(()=>ownMarketResult({ok:true,...bad},'S_0'));
 assert.throws(()=>ownMarketQuery({after:'a/b'}));
 assert.throws(()=>marketResult({ok:true,rows:[own]}));
});
