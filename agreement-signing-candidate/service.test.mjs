import {agreementRevision,createAgreementSigningService} from './service.mjs';
import assert from 'node:assert/strict';
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const A={title:'幻日祭合約',version:'2027-v1',content:'規範第一條\n第二條。',privacyDisclosure:{title:'個資告知',version:'privacy-v1',content:'合約與簽名保存期限及用途。'}};
A.revision=await agreementRevision(A);
const mk=(id,aid,registrationId,role)=>({id:uuid(id),tenant:'tuibile',sessionId:'SES_test',registrationId,role,signerId:uuid(aid),signerLabel:'測試簽署者',enabled:true,isEligibleNewRegistration:true,agreement:A});
const scopes=[mk(1,7,'REG_solo','registrant'),mk(2,7,'REG_duo','duo-1'),mk(3,8,'REG_duo','duo-2'),mk(4,7,'REG_paper','registrant')];
const time=new Date('2027-01-01T00:00:00.000Z'), rows=new Map(), used=new Set(), exportCalls=[];
const store={
 find:async id=>rows.get(id),
 async commit(record){
   const existing=rows.get(record.scopeId);
   if(existing) return existing.fingerprint===record.fingerprint ? {status:'same',proof:existing}:{status:'conflict'};
   if(record.verificationId&&used.has(record.verificationId))return {status:'verification-required'};
   if(record.verificationId)used.add(record.verificationId);
   rows.set(record.scopeId,record);
   return {status:'inserted',proof:record};
 },
 async pageRoster(opts){return {rows:[...scopes,{...scopes[0],id:uuid(19),registrationId:'REG_legacy'}].map(s=>({tenant:s.tenant,sessionId:s.sessionId,registrationId:s.registrationId,activityDate:opts.activityDate,registrationNumber:'R-TEST',role:s.role,signer:{label:s.signerLabel},checkedIn:false,agreementState:rows.get(s.id)?.mode==='electronic'?'signed':rows.get(s.id)?.mode==='paper'?'paper':'unsigned',signature:sign})),nextCursor:null}},
 async pageExport(opts){exportCalls.push(opts);return {rows:[...rows.values()].filter(r=>r.tenant===opts.tenant&&r.sessionId===opts.sessionId&&r.mode===opts.mode&&(!opts.proofIds||opts.proofIds.includes(r.id))).slice(0,opts.limit),nextCursor:null}}
};
let step=true, sk=20;
const service=createAgreementSigningService({store,now:()=>time,genId:()=>uuid(sk++),
 resolveMemberScope:async p=>{
   const scope=scopes.find(s=>s.registrationId===p.registrationId && s.role===(p.role??'registrant'));
   const actor={id:p.testActor??uuid(7)};
   const verification=step&&scope?{id:uuid(Number(scope.id.slice(-3))+40),scopeId:scope.id,actorId:actor.id,revision:scope.agreement.revision,purpose:'agreement-signing',verifiedAt:'2026-12-31T23:59:00.000Z',expiresAt:'2027-01-01T00:05:00.000Z'}:null;
   return {scope,actor,verification};
 },
 resolveRosterScope:async p=>p.testOnsite?{tenant:'tuibile',sessionId:'SES_test',actorId:uuid(98),activityDate:p.activityDate,canPrintOnsiteRoster:true}:null,
 resolveAdminScope:async p=>p.testAdmin?{tenant:'tuibile',sessionId:'SES_test',actorId:uuid(99),canExportSignedAgreements:true}:null
});
const sign={width:600,height:200,strokes:[[[20,90],[40,42],[70,70],[84,33],[101,60]]]};
const solo={tenant:'tuibile',registrationId:'REG_solo',revision:A.revision,requestId:uuid(90),mode:'electronic',consentElectronic:true,signature:sign};
assert.equal((await service.read(solo)).state,'unsigned');
assert.equal((await service.read({...solo,tenant:'other'})).code,'unavailable');
assert.equal((await service.read({...solo,role:'duo-2'})).code,'unavailable');
assert.equal((await service.submit({...solo,revision:'a'.repeat(64)})).code,'agreement-changed');
assert.equal((await service.submit({...solo,signature:{width:600,height:200,strokes:[[[1,1]]]}})).code,'signature-required');
assert.equal((await service.submit({...solo,consentElectronic:false})).code,'signature-required');
step=false;assert.equal((await service.submit(solo)).code,'verification-required');step=true;
const [a,b]=await Promise.all([service.submit(solo),service.submit(solo)]);
assert.equal(a.state,'signed');assert.deepEqual(a,b);assert.equal(rows.size,1);
step=false;assert.deepEqual(await service.submit(solo),a);step=true;
assert.equal((await service.submit({...solo,requestId:uuid(91)})).code,'already-recorded');
assert.equal((await service.submit({...solo,signature:{...sign,strokes:[[[21,90],[40,42],[70,70],[84,33],[101,60]]]}})).code,'already-recorded');
const duo={...solo,registrationId:'REG_duo',role:'duo-2',requestId:uuid(92)};
assert.equal((await service.submit(duo)).code,'unavailable');
assert.equal((await service.submit({...duo,testActor:uuid(8)})).state,'signed');
assert.equal((await service.submit({...duo,role:'duo-1',requestId:uuid(93)})).state,'signed');
assert.equal((await service.submit({...solo,registrationId:'REG_paper',requestId:uuid(94),mode:'paper',consentElectronic:false})).code,'paper-cannot-include-electronic-signature');
assert.equal((await service.submit({...solo,registrationId:'REG_paper',requestId:uuid(94),mode:'paper',consentElectronic:false,signature:null})).state,'paper');
const admin={tenant:'tuibile',sessionId:'SES_test'};
assert.equal((await service.adminExport(admin)).code,'unavailable');assert.equal(exportCalls.length,0);
assert.equal((await service.adminExport({...admin,testAdmin:true,sessionId:'OTHER'})).code,'unavailable');
const roster=await service.onsiteRoster({...admin,activityDate:'2027-01-16',testOnsite:true});
assert.equal((await service.onsiteRoster({...admin,activityDate:'2027-01-16',testAdmin:true})).code,'unavailable');
assert.equal(roster.records.length,5);
assert.deepEqual(roster.records.map(x=>x.agreementState),['signed','signed','signed','paper','unsigned']);
assert.ok(roster.records.every(x=>!('signature'in x)&&!('agreement'in x)&&!('proof'in x)));
const p=await service.adminExport({...admin,testAdmin:true});
assert.equal(p.records.length,3);
assert.equal(p.records[0].agreement.content,A.content);
assert.equal(p.records[0].agreement.privacyDisclosure.content,A.privacyDisclosure.content);
assert.equal(await agreementRevision({...A,privacyDisclosure:null}),null);
assert.notEqual(await agreementRevision({...A,privacyDisclosure:{...A.privacyDisclosure,version:'notice-v2'}}),A.revision);
assert.equal(p.records[0].signature.strokes.length,1);
assert.equal(p.records[0].proofDigest.length,64);
assert.ok(!('verificationId'in p.records[0])&&!('signerId'in p.records[0]));
assert.equal((await service.adminExport({...admin,testAdmin:true,limit:500})).code,'invalid-request');
const first=rows.get(uuid(1)); rows.set(uuid(1),{...first,signature:{...sign,strokes:[[[22,90],[40,42],[70,70],[84,33],[101,60]]]}});
assert.equal((await service.adminExport({...admin,testAdmin:true})).code,'temporarily-unavailable');
scopes[0].isEligibleNewRegistration=false;assert.equal((await service.read(solo)).code,'unavailable');
assert.equal(rows.size,4);
console.log('PASS: snapshot, role, tenant, proof-only export, concurrent replay, paper and tampering (isolated fixtures)');