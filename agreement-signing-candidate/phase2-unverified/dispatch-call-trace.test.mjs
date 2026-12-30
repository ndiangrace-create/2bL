import assert from 'node:assert/strict';import {sha256,discoverScopedCallShapes} from './active-bundle-anchor.mjs';import {runDispatchProbe} from './active-dispatch-vm-probe.mjs';
const src=`function makeCoserAdapter(deps){return {async handle(req){return deps.receiveWithDuoProofs(req);}};}function makeCoserAdapter2(deps2){return {async handle(req){return deps2.receiveTeamOnce(req);}};}
const old=makeCoserAdapter({receiveWithDuoProofs:async()=>new Response('old')}),outer=makeCoserAdapter2({receiveTeamOnce:async()=>new Response('outer')});
export default {async fetch(req){return new URL(req.url).searchParams.get('action')==='coserSubmit'?outer.handle(req):old.handle(req);}};`;
const beforeSha=sha256(src),out=discoverScopedCallShapes(src,{beforeSha,owners:['handle'],callees:['receiveTeamOnce','receiveWithDuoProofs']});const hash=out.calls.find(x=>x.callee==='receiveTeamOnce').callSha256;
const callSelectors=[{id:'legacy-handle',owner:'handle',parents:['makeCoserAdapter'],callee:'receiveWithDuoProofs'},{id:'outer-handle',owner:'handle',parents:['makeCoserAdapter2'],callee:'receiveTeamOnce',callSha:hash}];
const cases=[{id:'submit',action:'coserSubmit',method:'POST',origin:'https://fixture.invalid'},{id:'mine',action:'coserMine',method:'GET',origin:'https://fixture.invalid'}];
const r=await runDispatchProbe(src,{beforeSha,callSelectors,cases});assert.deepEqual(r.results.map(x=>x.observed.trace),[['outer-handle'],['legacy-handle']]);assert.ok(r.results.every(x=>x.responseMatch&&x.blockedFetchCountMatch));
await assert.rejects(runDispatchProbe(src,{beforeSha,callSelectors:callSelectors.map(x=>x.id==='outer-handle'?{...x,callSha:'0'.repeat(64)}:x),cases}),/trace-call-sha-mismatch/);
console.log('PASS exact receipt call hash identifies enclosing legacy/outer handle bodies and proves actual VM dispatch on isolated synthetic module');
