import assert from 'node:assert/strict';import {sha256,discoverScopedCallShapes,patchActiveBundle} from './active-bundle-anchor.mjs';import {fullActiveRecipe} from './signing-overlay-recipe.mjs';
const source=`function candidateTeamOnceBindings(){const recv=(x)=>rpc1(env,'coser_wire_team_once_submit',x);return recv;}
function candidateTeamOnceBindings2(){const recv=(x)=>rpc2(env,'coser_wire_team_once_submit',x);return recv;}
function withContestPricingBindings(){const receiveTeamOnce=function(x){return rpc2(env,'coser_priced_receive',x);};return receiveTeamOnce;}
function bindContestFinance(config){return config;}
const verifyMemberSessionToken=()=>{},__blBuild={};
function __blMakeCoserReceive(_e,_d){return async q=>({ok:true,agreementSigning:[{role:q.reviewed.role}],selected:q.selected});}
function nativeTeamOnceBindings2(env,dbRpc2,options){const solo={readPublicSettings(){return {};}};return {...solo,contestFinance:bindContestFinance({env,dbRpc:dbRpc2,memberBinding:options.memberBinding,readTransferSnapshot:options.readTransferSnapshot})};}
function makeCoserAdapter(){return {async handle(){return {body:{ok:false}};}};}
function makeCoserAdapter2(deps2){return {async handle(input){const reviewed=input.reviewed,identity=input.identity,binding=input.binding,teamOnce=input.teamOnce,keys=input.keys,p=input.p,duoInitialRefs=input.duoInitialRefs;const project2=x=>({body:{ok:x.ok,selected:x.selected}});if(teamOnce || keys.includes("solo")) {return project2(await deps2.receiveTeamOnce({...binding,priceRevision:p.priceRevision}));}if(duoInitialRefs.length){return project2(await deps2.receiveWithDuoProofs({...binding,initialRefs:duoInitialRefs}));}return project2(await deps2.receive(binding));}};}
export {makeCoserAdapter2,nativeTeamOnceBindings2};const worker={};export default worker;`;
const beforeSha=sha256(source),report=discoverScopedCallShapes(source,{beforeSha,owners:['handle','nativeTeamOnceBindings2'],callees:['receiveTeamOnce','receiveWithDuoProofs','receive','bindContestFinance']});
const ids=[['coser-price-call','receiveTeamOnce'],['coser-old-proof-call','receiveWithDuoProofs'],['coser-generic-call','receive'],['coser-bind-finance','bindContestFinance']];
const coserCallAnchors=Object.fromEntries(ids.map(([id,c])=>[id,report.calls.find(x=>x.callee===c).callSha256]));
const opts={beforeSha,fixturePreview:true,protectedOwners:['makeCoserAdapter','candidateTeamOnceBindings','candidateTeamOnceBindings2','withContestPricingBindings'],coserCallAnchors,coserOwners:{handleOwner:'handle',handleOwnerParents:['makeCoserAdapter2'],nativeBindingsOwner:'nativeTeamOnceBindings2',pricedOwner:'receiveTeamOnce',pricedOwnerParents:['withContestPricingBindings'],wireOwner:'recv',wireOwnerParents:['candidateTeamOnceBindings2'],retainedOtherWireParents:[['candidateTeamOnceBindings']]}};
const spec=fullActiveRecipe(source,opts);assert.throws(()=>fullActiveRecipe(source,{...opts,coserCallAnchors:{...coserCallAnchors,'coser-price-call':'0'.repeat(64)}}),/hash mismatch/);
const result=patchActiveBundle(source,{beforeSha,replacements:spec.replacements.filter(x=>x.id.startsWith('coser-')),retainedAnchors:spec.retainedAnchors.filter(x=>x.id.startsWith('coser-')),preserveOwners:opts.protectedOwners});
assert.equal(result.report.replacementCount,2);assert.equal(result.report.retained.length,6);
const m=await import('data:text/javascript;base64,'+Buffer.from(result.candidateSource).toString('base64'));
const bindings=m.nativeTeamOnceBindings2({},()=>{},{});assert.equal(typeof bindings.blAgreementSigningReceive,'function');assert.ok(bindings.contestFinance);
const deps={...bindings,receiveTeamOnce:async()=>({ok:true,selected:'original-priced'}),receiveWithDuoProofs:async()=>({ok:true,selected:'original-proof'}),receive:async()=>({ok:true,selected:'original-generic'})};
const input={reviewed:{role:'duo-1'},identity:{memberToken:'synthetic'},binding:{},teamOnce:true,keys:['duo'],p:{priceRevision:'fixture'},duoInitialRefs:[]};
const a=m.makeCoserAdapter2(deps);const got=await a.handle(input);assert.deepEqual(got.body.agreementSigning,[{role:'duo-1'}]);assert.equal(got.body.selected,'team-once');
const old=await a.handle({...input,teamOnce:false,duoInitialRefs:['old-proof']});assert.equal(old.body.selected,'original-proof');assert.equal(old.body.agreementSigning,undefined);
const disabled=m.makeCoserAdapter2({...deps,blAgreementSigningReceive:async()=>undefined});assert.equal((await disabled.handle(input)).body.selected,'original-priced');assert.equal((await disabled.handle({...input,teamOnce:false,keys:[]})).body.selected,'original-generic');
console.log('PASS compiler alias project2/deps2/dbRpc2 exact Coser call hashes, legacy adapter/paid/proof branches and finance copied unchanged, own descriptor solely enabled synthetic hook');
