import assert from 'node:assert/strict';
import {createAdminAgreementActions} from './admin-agreement-tools.mjs';
const activityDate='2027-03-13',sessionId='TEST-SID';
let tenant='TEST',prints=[],called=[],errors=[],deny=false,panel;
const roster=[{registrationId:'raw-001',registrationNumber:'TEST001',sessionId,activityDate,role:'participant',signer:{label:'TEST PERSON'},checkedIn:true,agreementState:'signed'}];
const windows=[];
const fakeWindow=()=>{const w={closed:false,document:{content:'',open(){this.content=''},write(s){this.content=s},close(){}},close(){this.closed=true},focus(){},print(){prints.push(this.document.content)}};windows.push(w);return w};
const a=createAdminAgreementActions({
 api:async(action,payload)=>{called.push({action,payload});switch(action){
 case 'agreementSigningAdminAvailability':return {ok:true,agreementSigningRosterAvailable:!deny,agreementSigningAdminExportAvailable:!deny};
 case 'agreementSigningOnsiteRoster':return {ok:true,records:roster,nextCursor:null};
 default:throw Error('unexpected API '+action);
 }},getTenant:()=>tenant,getSession:()=>({name:'合成測試場',days:[activityDate]}),getDays:s=>s.days,getDefaultDay:()=>activityDate,openPanel:o=>panel=o,notify:e=>errors.push(e),openWindow:fakeWindow
});
await a.exportRoster(sessionId,activityDate);
assert.equal(prints.length,1);assert.equal(called[0].action,'agreementSigningAdminAvailability');
assert.equal(called[1].payload.activityDate,activityDate);assert.match(prints[0],/TEST001/);assert.match(prints[0],/親簽/);
deny=true;await a.exportRoster(sessionId,activityDate);assert.equal(prints.length,1);assert.equal(windows.at(-1).closed,true);
assert.equal(called.filter(x=>x.action==='agreementSigningOnsiteRoster').length,1);
await a.exportRoster(sessionId,'2027-03-14');assert.equal(prints.length,1);assert.equal(errors.length,2);
console.log('PASS admin one-click action uses current date and real availability; unauthorized and wrong-date requests do not print any roster.');
