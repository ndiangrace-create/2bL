import assert from 'node:assert/strict';import {sha256,discoverScopedCallShapes} from './active-bundle-anchor.mjs';
const src=`async function hRegister(env,b){let result2=await commitRegistrationAtomic(env,b.tenant,[entry],[],"",b.email);return jsonOk({success:true,ok:true,id,status:meta.status,total:meta.total,secret:"do-not-report"});}
function makeCoserAdapter2(){return {async handle(){if(newGate) return project(await deps.receiveTeamOnce({...bind,priceRevision:p.rev}));return project(await deps.receive(bind));}};}
function candidateTeamOnceBindings2(){const recv=(args)=>dbRpc(env,"coser_wire_team_once_submit",args);return recv;}`;
const out=discoverScopedCallShapes(src,{beforeSha:sha256(src),owners:['hRegister','handle','recv'],callees:['commitRegistrationAtomic','jsonOk','receiveTeamOnce','receive','dbRpc'],allowedLiterals:['coser_wire_team_once_submit']});
const call=out.calls.find(x=>x.callee==='commitRegistrationAtomic');assert.equal(call.args.length,6);assert.equal(call.variable.name,'result2');assert.equal(call.args[4].value,'');
const wire=out.calls.find(x=>x.callee==='dbRpc');assert.equal(wire.args[1].value,'coser_wire_team_once_submit');assert.equal(wire.ownerChain[1].names[0],'candidateTeamOnceBindings2');
const pr=out.calls.find(x=>x.callee==='receiveTeamOnce');assert.equal(pr.ownerChain[1].names[0],'makeCoserAdapter2');assert.equal(pr.branchTest.name,'newGate');
assert.ok(!JSON.stringify(out).includes('do-not-report'));console.log('PASS exact call/response/branch AST metadata, local names and known literals only, secret literal suppressed');
