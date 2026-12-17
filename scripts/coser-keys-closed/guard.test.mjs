import {build, check, sha, SID} from './core.mjs';
import assert from 'node:assert/strict';
const current='fixture';const b=Buffer.from('const previousBuild = 1;');
const old={id:current,main_module:'worker.js',modules:[{name:'worker.js',content_type:'application/javascript+module',content_base64:b.toString('base64')}],bindings:[
{name:'SUPABASE_URL',type:'plain_text',text:'https://douhmxipedgpfbvfynbq.supabase.co'},{name:'SAME_EXISTING',type:'secret_text'},
{name:'COSER_APPROVED_SESSION',type:'plain_text',text:SID},{name:'COSER_NATIVE_MODE',type:'plain_text',text:'configured'}]};
const opts={expected:current,digest:sha(b),generate:n=>Buffer.alloc(n,17)};
const {body,expectedBindings}=build(old,'2027-09-30T15:59:59.000Z',opts);
assert.equal(body.deploy,false);
assert.equal(body.bindings.find(x=>x.name==='SAME_EXISTING').type,'inherit');
assert.equal(body.bindings.find(x=>x.name==='COSER_PROFILE_KEY_HEX').text.length,64);
assert.ok(!expectedBindings.some(x=>x.name==='COSER_PROFILE_KEY_HEX'&&'text'in x));
check(old,{...old,id:'candidate',bindings:expectedBindings},expectedBindings);
assert.throws(()=>check(old,{...old,bindings:[...expectedBindings,{name:'COSER_RETENTION_ENABLED',type:'plain_text',text:'true'}]},expectedBindings));
assert.throws(()=>build({...old,id:'wrong'},'2027-09-30T15:59:59.000Z',opts));
console.log('Protected version inherits original secrets; no code, traffic, or purge change.');
