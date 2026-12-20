import test from 'node:test';
import assert from 'node:assert/strict';
import {dateOnly,eventRange,previewBatch,publicEvent,manualDrafts,splitPastedMonth,planPastedMonth} from './event-contract.mjs';
const now=new Date('2027-01-03T16:00:00Z'),url='https://www.facebook.com/groups/example/posts/123/';
const e={name:'測試市集',organizer:'測試主辦',city:'臺中市',address:'測試路1號',start_date:'2027-01-09',end_date:'2027-01-10',deadline:'2027-01-07',application_url:'https://example.org/form',evidence:'測試市集 1月9日至10日',phone:'private'};
const input={source_kind:'original',thread_month:'2027-01',thread_url:url,source_text:e.evidence,events:[e]};
const row=previewBatch(input)[0];
test('pending only, no private contact field, duplicate flags',()=>{assert.deepEqual(row.issues,[]);assert.equal(row.record.status,'pending');assert.equal(Object.hasOwn(row.record,'phone'),false);assert.deepEqual(previewBatch({...input,events:[e,e]})[1].issues,['possible_duplicate']);assert.deepEqual(previewBatch(input,[row.key])[0].issues,['possible_duplicate']);});
test('no invented evidence or invalid date, cross-month, summary needs review',()=>{assert.equal(dateOnly('2027-02-30'),null);assert.deepEqual(previewBatch({...input,source_kind:'ai_summary'})[0].issues,['verify_original_comment']);assert.deepEqual(previewBatch({...input,events:[{...e,end_date:'2027-02-01'}]})[0].issues,['month_confirmation']);assert.deepEqual(previewBatch({...input,events:[{...e,start_date:'2027-02-30',evidence:'invented'}]})[0].issues,['invalid_event_dates','evidence_missing']);});
test('unsafe URL and wrong thread fail closed',()=>{assert.throws(()=>previewBatch({...input,thread_url:'https://facebook.com.evil.org/groups/a/posts/b'}));assert.throws(()=>previewBatch({...input,events:Array(101).fill(e)}));assert.deepEqual(previewBatch({...input,events:[{...e,application_url:'javascript:alert(1)',comment_url:'https://www.facebook.com/groups/example/posts/456/'}]})[0].issues,['application_url_confirmation','comment_thread_mismatch']);});
test('Taipei day, Monday week, rollover, leap year, invalid custom',()=>{assert.deepEqual(eventRange('today',now),['2027-01-04','2027-01-04']);assert.deepEqual(eventRange('week',now),['2027-01-04','2027-01-10']);assert.deepEqual(eventRange('nextMonth',new Date('2026-12-31T00:00:00Z')),['2027-01-01','2027-01-31']);assert.deepEqual(eventRange('month',new Date('2028-02-10T00:00:00Z')),['2028-02-01','2028-02-29']);assert.throws(()=>eventRange('custom',now,'2027-01-05','2027-01-01'));});
const approved={...row.record,id:'event-1',status:'active',public_consent:true,location_verified:true,source_verified:true,application_verified_url:e.application_url,latitude:24.1,longitude:120.6,recruitment_status:'open'};
test('public allowlist and approval, cancel, URL mutation, date overlap',()=>{assert.equal(publicEvent(row.record,now),null);const p=publicEvent(approved,now,eventRange('week',now),true);assert.equal(p.recruitment_status,'open');assert.equal(Object.hasOwn(p,'evidence'),false);assert.equal(Object.hasOwn(p,'tenant_id'),false);for(const change of [{application_url:'https://example.net/new'},{public_consent:false},{location_verified:false},{source_verified:false},{status:'cancelled'}])assert.equal(publicEvent({...approved,...change},now),null);assert.equal(publicEvent(approved,now,eventRange('today',now)),null);});
test('unknown recruitment excluded, closed and expired hidden correctly',()=>{assert.equal(publicEvent({...approved,deadline:null},now,null,true),null);assert.equal(publicEvent(approved,new Date('2027-01-08T00:00:00Z')).recruitment_status,'closed');assert.equal(publicEvent(approved,new Date('2027-01-10T16:00:00Z')),null);});

import {ownSessionDates,projectOwnSession} from './own-session-map.mjs';
const own={id:'SES-test-1',tenant_id:'tuibile',status:'報名中',force_cancel:false,name:'自家市集',organizer:'兔彼樂',venue:'測試場域',region:'台中',dates_json:JSON.stringify([{date:'2027-01-09'},{value:'2027-01-16'},{key:'2027-01-09'}]),assigned_staff:'private',payment_profile_id:'private'};
const ownLocation={tenant_id:'tuibile',session_id:own.id,verified:true,enabled:true,verified_venue:own.venue,verified_region:own.region,city:'臺中市',address:'測試地址',latitude:24.1,longitude:120.6,reviewer:'private'};
const ownProjection=(session=own,location=ownLocation,extra={})=>projectOwnSession({session,location,now,registrationOpen:true,...extra});
test('own session uses current public record, verified venue and original 2BL detail link',()=>{
 const p=ownProjection();assert.equal(p.resource_type,'own_market_session');assert.equal(p.origin,'2bl');assert.equal(p.city,'台中市');assert.deepEqual(p.dates,['2027-01-09','2027-01-16']);assert.equal(p.application_url,'https://2b-love.com/?page=session&ses=SES-test-1');
 for(const k of ['assigned_staff','payment_profile_id','reviewer','tenant_id','verified_venue','source_url'])assert.equal(Object.hasOwn(p,k),false);
});
test('own session location invalidates on venue/region change, cancellation or revocation',()=>{
 for(const change of [{tenant_id:'other'},{id:'other'},{venue:'changed'},{region:'changed'},{status:'關閉'},{force_cancel:true},{force_cancel:'true'},{name:''}])assert.equal(ownProjection({...own,...change}),null);
 for(const change of [{tenant_id:'other'},{session_id:'other'},{verified:false},{enabled:false},{city:'未知'},{address:''},{latitude:0},{longitude:180}])assert.equal(ownProjection(own,{...ownLocation,...change}),null);
 assert.equal(ownProjection(own,null),null);
});
test('own session uses discrete dates, Taipei cutoff and trusted registration availability',()=>{
 assert.equal(ownProjection(own,ownLocation,{range:['2027-01-10','2027-01-15']}),null);
 assert.deepEqual(ownProjection(own,ownLocation,{range:['2027-01-10','2027-01-16']}).dates,['2027-01-16']);
 assert.deepEqual(ownProjection(own,ownLocation,{now:new Date('2027-01-09T16:00:00Z')}).dates,['2027-01-16']);
 assert.equal(ownProjection(own,ownLocation,{registrationOpen:false,recruiting:true}),null);
 assert.equal(ownProjection(own,ownLocation,{registrationOpen:undefined,recruiting:true}),null);
 assert.equal(ownProjection(own,ownLocation,{registrationOpen:false}).recruitment_status,'closed');
 assert.equal(ownProjection(own,ownLocation,{registrationOpen:undefined}).recruitment_status,'unknown');
 assert.equal(ownProjection(own,ownLocation,{now:new Date('2027-01-16T16:00:00Z')}),null);
});
test('own session date parser refuses invalid or ambiguous values',()=>{
 assert.deepEqual(ownSessionDates(['2027-01-16','2027-01-09','2027-01-09']),['2027-01-09','2027-01-16']);
 for(const invalid of ['bad','{}',[],['2027-02-30'],['2027-01-09T00:00:00Z'],['2027-01-09',{}],Array(367).fill('2027-01-09')])assert.deepEqual(ownSessionDates(invalid),[]);
 assert.equal(ownProjection({...own,dates_json:'["2027-02-30"]'}),null);
});

test('manual fallback prefills explicit fields, splits labelled entries and never guesses',()=>{
 const a='活動名稱：甲市集\r\n主辦單位：甲主辦\r\n縣市：臺中市\r\n地址：測試路1號\r\n開始日期：2027/1/9\r\n結束日期：2027-01-10\r\n招募截止：2027-01-07\r\n報名網址：https://example.org/form\r\n類別：手作、二手\r\n費用：650';
 const b='市集名稱：乙市集\n開始日期：1/9\n結束日期：2027-02-30\n報名網址：javascript:alert(1)\n縣市：不確定\n地址：甲\n活動地址：乙';
 const raw=a+'\r\n\r\n'+b,drafts=manualDrafts([raw,'自由文字 1/9 https://example.org/other']);
 assert.deepEqual(drafts,[{evidence:a,name:'甲市集',organizer:'甲主辦',city:'台中市',address:'測試路1號',start_date:'2027-01-09',end_date:'2027-01-10',deadline:'2027-01-07',application_url:'https://example.org/form',categories:['手作','二手'],fee:'650'},{evidence:b,name:'乙市集'},{evidence:'自由文字 1/9 https://example.org/other'}]);
 assert.deepEqual(previewBatch({...input,source_text:raw,events:[drafts[0]]})[0].issues,[]);
 assert.equal(previewBatch({...input,source_text:raw,events:[drafts[0]]})[0].record.status,'pending');
 assert.deepEqual(manualDrafts(['前言\n活動名稱：甲\n活動名稱：乙']),[{evidence:'前言\n活動名稱：甲\n活動名稱：乙'}]);
 assert.deepEqual(manualDrafts(['字'.repeat(4001)]),[{evidence:''}]);
 assert.throws(()=>manualDrafts([Array.from({length:101},(_,i)=>'活動名稱：'+i).join('\n')]),/too many/);
});

test('one-paste passages preserve exact source and existing UTF-8 limits',()=>{
 const two='第一段\n地址：台中\n\n第二段\n報名網址：https://example.invalid/form';
 assert.deepEqual(splitPastedMonth(two),two.split('\n\n'));
 const many=Array.from({length:8},(_,i)=>String(i)+'字'.repeat(1200)).join('\n\n');
 const chunks=splitPastedMonth(many);
 assert.equal(chunks.length,4);
 assert.equal(chunks.join('\n\n'),many);
 assert.ok(chunks.every(c=>Buffer.byteLength(c)<=12000));
 const extra='第一段\n\n\n  第二段\n\n第三段';
 assert.equal(splitPastedMonth(extra).join('\n\n'),extra);
 for(const value of ['', '字'.repeat(4001),Array(5).fill('字'.repeat(2000)).join('\n\n'),Array(4).fill('字'.repeat(4000)).join('\n\n')])assert.throws(()=>splitPastedMonth(value));
});

test('long month plan keeps every byte, order and existing per-request limits',()=>{
 const raw=Array.from({length:9},(_,i)=>String(i)+'字'.repeat(3000)).join('\n\n');
 const batches=planPastedMonth(raw);assert.equal(batches.length,3);assert.equal(batches.flat().join('\n\n'),raw);
 for(const batch of batches){assert.ok(batch.length<=4);assert.ok(Buffer.byteLength(batch.join('\n\n'))<=40000);assert.ok(batch.every(c=>Buffer.byteLength(c)<=12000));}
 assert.deepEqual(planPastedMonth('甲\n\n乙'),[['甲\n\n乙']]);
 for(const s of ['', '字'.repeat(4001),Array(21).fill('字'.repeat(3999)).join('\n\n')])assert.throws(()=>planPastedMonth(s));
});
