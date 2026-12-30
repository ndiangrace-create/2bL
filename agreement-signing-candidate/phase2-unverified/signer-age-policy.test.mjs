import assert from 'node:assert/strict';import {taipeiDate,knownMinor,coserAgePolicy,adultEligibleOn} from './signer-age-policy.mjs';
const before=new Date('2026-12-30T15:59:59.999Z'),after=new Date('2026-12-30T16:00:00.000Z');
assert.equal(taipeiDate(before),'2026-12-30');assert.equal(taipeiDate(after),'2026-12-31');
assert.equal(knownMinor('2008-12-31',before),true);assert.equal(knownMinor('2008-12-31',after),false);
assert.equal(coserAgePolicy('2009-03-13',after),'guardian');assert.equal(adultEligibleOn('2009-03-13',after),'2027-03-13');
assert.equal(coserAgePolicy('2009-03-13',new Date('2027-03-12T16:00:00.000Z')),null);
assert.equal(coserAgePolicy('',after),'identity-unverified');assert.equal(knownMinor('2009-02-30',after),null);
assert.equal(adultEligibleOn('2008-02-29',new Date('2025-12-31T16:00:00Z')),'2026-03-01');
console.log('PASS actual Taipei midnight age boundary, future event adult not current adult, conservative leap birthday and invalid DOB');
