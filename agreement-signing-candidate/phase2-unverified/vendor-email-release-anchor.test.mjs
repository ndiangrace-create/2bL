import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {sha256,patchActiveBundle} from './active-bundle-anchor.mjs';
import {VENDOR_EMAIL_RELEASE_OWNERS,VENDOR_EMAIL_RELEASE_RETAINED} from './signing-overlay-recipe.mjs';
import {verifyVendorEmailDelta} from './verify-vendor-email-delta.mjs';
import {overlay} from './vendor-overlay.fixture.mjs';
const handler=readFileSync(new URL('./vendor-handlers.fixture.js',import.meta.url),'utf8');
const blob=createHash('sha1').update('blob '+Buffer.byteLength(handler)+'\0').update(handler).digest('hex');assert.equal(blob,'f378ab12939d8bca1046507533d0880ec081ed0c');
const original=`const FALLBACK_EMAIL_FROM='fixture',FALLBACK_EMAIL_REPLY='fixture';function verifyStaff(){return false;}function dbGet(){}function dbInsert(){}function dbUpdateReturning(){}function getTenantCtx(){}function emailWrap(){}function corsHeaders(){}function jsonOk(){}function hSendPaymentReminder(){}async function routePost(env,action,b){switch(action){case "sendPaymentReminder": return hSendPaymentReminder(env,b);}}function signatureCandidate(){return false;}`;
// Overlay's exact reviewed baseline validation expects separately declared fallback names.
const base=original.replace("const FALLBACK_EMAIL_FROM='fixture',FALLBACK_EMAIL_REPLY='fixture';","const FALLBACK_EMAIL_FROM='fixture';const FALLBACK_EMAIL_REPLY='fixture';");
const source=overlay(base,handler,{fixture:true}),beforeSha=sha256(source),previousSha=sha256(base);
assert.equal(verifyVendorEmailDelta(source,handler,{activeSha:beforeSha,previousSha}).exactInverse,true);
assert.throws(()=>verifyVendorEmailDelta(source+' ',handler,{activeSha:sha256(source+' '),previousSha}),/OVERLAY_INVERSE_PIN/);
assert.throws(()=>verifyVendorEmailDelta(source,handler+' ',{activeSha:beforeSha,previousSha}),/HANDLER_BLOB_PIN/);
const spec={beforeSha,replacements:[{id:'sign-only',owner:'signatureCandidate',anchor:'return false;',edit:{mode:'replace',text:'return true;'}}],retainedAnchors:VENDOR_EMAIL_RELEASE_RETAINED,preserveOwners:[...VENDOR_EMAIL_RELEASE_OWNERS,'verifyStaff','routePost','hSendPaymentReminder']};
const result=patchActiveBundle(source,spec);assert.equal(result.report.preserved.length,spec.preserveOwners.length);assert.equal(result.report.retained.length,VENDOR_EMAIL_RELEASE_RETAINED.length);
for(const [owner,anchor,edit] of [['vendorEmailContext',"verifyStaff(env,actor,b.token,tenant,'review',session)",'true'],['vendorEmailSendProvider',"p.subject","'changed'"],['hSendVendorRegistrationEmail',"let mayHaveSent=false;","let mayHaveSent=true;"],['routePost','return hSendVendorRegistrationEmail(env,b);','return hPreviewVendorRegistrationEmail(env,b);']]){
 assert.throws(()=>patchActiveBundle(source,{...spec,replacements:[{id:'tamper',owner,anchor,edit:{mode:'replace',text:edit}}]}),/Protected owner content changed|Retained exact behavior anchor changed/);
}
console.log('PASS reviewed real vendor handler blob + overlay inverse, all new mail/permission/ledger/route helpers protected, unauthorized alterations rejected; synthetic base only');
