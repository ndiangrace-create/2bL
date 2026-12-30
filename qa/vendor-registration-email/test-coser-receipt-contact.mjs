import assert from 'node:assert/strict';
import {resolveCoserReceiptContact,COSER_CONTACT_SESSION} from './coser-receipt-contact.mjs';
const tenant='tuibile',session_id=COSER_CONTACT_SESSION,receipt='11111111-1111-4111-8111-111111111111',member_id='MEM_fixture';
const scope={tenant_id:tenant,session_id};
const input={tenant,sessionId:session_id,receipt,kind:'duo',email:'staff@example.test',token:'fixture',to:'arbitrary@example.test'};
let allowed=true,kind='duo',duplicated=false,memberEmail='owner@example.test',receiptOwner=member_id,entryOwner=member_id;
const asked=[];
const deps={authorizeStaff:async(i,s)=>{assert.equal(s.permission,'review-registrations');return allowed?{tenant,actorId:'staff-fixture'}:null;},dbGet:async(e,t,q)=>{
 asked.push(t);assert.doesNotMatch(q,/private_profile|birth|phone|performer_member_id/);
 if(t==='coser_entry')return [{...scope,receipt_id:receipt,kind,member_id:entryOwner}];
 if(t==='coser_receipt')return [{...scope,id:receipt,member_id:receiptOwner}];
 if(t==='members'){assert.match(q,/member_id=eq.MEM_fixture/);const m={tenant_id:tenant,member_id,email:memberEmail};return duplicated?[m,m]:[m];}
 throw Error('unexpected table');
}};
const run=(add={})=>resolveCoserReceiptContact({}, {...input,...add},deps);
assert.equal((await run()).to,'owner@example.test');
assert.equal((await run()).memberId,member_id);
assert.equal((await run({tenant:'other'})).error,'NO_SCOPE');
assert.equal((await run({sessionId:'other'})).error,'NO_SCOPE');
allowed=false;assert.equal((await run()).error,'NO_SCOPE');allowed=true;
assert.equal((await run({kind:'solo'})).error,'MISSING_OR_AMBIGUOUS_ENTRY');
receiptOwner='other';assert.equal((await run()).error,'MISSING_OR_AMBIGUOUS_RECEIPT');receiptOwner=member_id;
duplicated=true;assert.equal((await run()).error,'MISSING_OR_AMBIGUOUS_CONTACT');duplicated=false;
memberEmail='';assert.equal((await run()).error,'MISSING_OR_AMBIGUOUS_CONTACT');memberEmail='new-owner@example.test';
assert.equal((await run()).to,'new-owner@example.test');
assert.ok(asked.every(t=>['coser_entry','coser_receipt','members'].includes(t)));
console.log('PASS exact Coser item receipt owner, scoped reviewer, no arbitrary contact, no private profile, fail closed ambiguity and owner mismatch');
