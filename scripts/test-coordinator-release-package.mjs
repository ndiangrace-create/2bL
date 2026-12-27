import assert from 'node:assert/strict';
import {metadataEqual,versionInput} from './promote-coordinator-registration-details.mjs';
const id='39c63cde-4ac0-4f65-a0d8-2f2f28b06ca2';
const prev={id,compatibility_date:'2026-06-25',compatibility_flags:['nodejs_compat'],main_module:'worker.js',bindings:[
 {type:'secret_text',name:'AUTH_SECRET'},{type:'plain_text',name:'COSER_CONTEST_RELEASE_READY',text:'true'},
 {type:'plain_text',name:'COSER_PRICING_READY',text:'true'},{type:'plain_text',name:'COSER_APPROVED_SESSION',text:'fixture'},
 {type:'ratelimit',name:'FRIENDLY_APPLICATION_LIMITER',namespace_id:'29120731',simple:{limit:12,period:60}}
],modules:[{name:'worker.js',content_type:'application/javascript+module',content_base64:Buffer.from('old').toString('base64')}]};
const next=versionInput(prev,Buffer.from('new'),'a'.repeat(40));
assert.equal(next.deploy,false);
assert.equal(next.modules[0].content_base64,Buffer.from('new').toString('base64'));
assert.deepEqual(next.bindings[0],{type:'inherit',name:'AUTH_SECRET',version_id:id});
assert.deepEqual(next.bindings.slice(1),prev.bindings.slice(1));
metadataEqual(prev,{...next,bindings:[...prev.bindings]});
assert.throws(()=>metadataEqual(prev,{...next,bindings:prev.bindings.slice(0,-1)}),/configuration differs/);
assert.throws(()=>versionInput({...prev,assets:{configured:true}},Buffer.from('new'),'a'.repeat(40)),/separately reviewed/);
console.log('PASS candidate only, retained existing settings and pricing controls, inherited credentials, and blocked unexpected changes.');
