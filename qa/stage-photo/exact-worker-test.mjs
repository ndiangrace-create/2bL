import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [,,source,testFile]=process.argv;
writeFileSync(testFile,readFileSync(source,'utf8')+'\nexport {validateSoloEntry,normalizeShow2,compileTeamOnce2,prepareStagePhotoEntries};\n',{mode:0o600,flag:'wx'});
globalThis.fetch=async()=>{throw Error('network prohibited in synthetic test')};
const m=await import(pathToFileURL(testFile).href);
const photo='44444444-0000-4000-8000-000000000000',scope={tenant:'tuibile',sessionId:'SES_46f5567c897d42a181d6',memberId:'fixture-member',requestId:'11111111-0000-4000-8000-000000000000'};
const player={name:'合成選手',alias:'合成暱稱',birth:'2000-01-01',mobile:'0912345678',email:'fixture@example.test',work:'作品',character:'角色',publicAs:'alias'};
const solo={players:[player],performance:'演出',intro:'簡介',photoRef:photo};
const opts={photoLink:u=>typeof u==='string'&&u.startsWith('https://')?u:'',activityDate:'2027-03-13',stagePhotoUploadV1:true};
const a=m.validateSoloEntry(solo,opts);assert.equal(a.photoRef,photo);assert.equal(a.review.externalPhotoUrl,undefined);
assert.throws(()=>m.validateSoloEntry({...solo,photoRef:undefined,photoUrl:'https://fixture.invalid/photo'},opts));
const old=m.validateSoloEntry({...solo,photoRef:undefined,photoUrl:'https://fixture.invalid/photo'},{...opts,stagePhotoUploadV1:false});assert.equal(old.review.externalPhotoUrl,'https://fixture.invalid/photo');
for(const k of ['debut','talent']){
 const item={performer:'applicant',character:'角色',social:'@fixture',title:'舞台',description:'演出',duration:20,needs:'',photoRef:photo};
 const prepare=m.normalizeShow2(item,false,k,false);assert.equal(prepare.photoRef,photo);assert.equal(prepare.externalPhotoUrl,undefined);
 assert.equal(m.normalizeShow2({...item,photoRef:null},false,k,false),null);
 const {photoRef,...legacyItem}=item;assert.equal(m.normalizeShow2({...legacyItem,photoUrl:'https://fixture.invalid/photo'},false,k,true).externalPhotoUrl,'https://fixture.invalid/photo');
}
const duo={players:[player],team:'合成雙人',primary:'1',workType:'animation',nonRestricted:true,performance:'演出',intro:'簡介',times:{setup:0,show:60,clear:0},props:'none',audio:'none',photoMode:'now',photoRef:photo,acceptDoor:true};
const d=await m.compileTeamOnce2({scope,version:'fixture-v',body:duo,verifyPhoto:async ({ref})=>ref,day:'2027-03-13',linkMode:false,representativeOnly:true});
assert.ok(d.record);
console.log('PASS patched active solo, show and representative duo photo shape');
let saved=[];
const prepared=await m.prepareStagePhotoEntries({scope,entries:{duo:{photoRef:photo,photoMode:'now',supplementalPhotoUrl:'https://fixture.invalid/optional'},debut:{photoRef:photo}},enabled:true,verifyPhoto:async p=>p.photoRef,saveSupplementalLink:async p=>{saved.push(p);return true}});
assert.equal(prepared.duo.supplementalPhotoUrl,undefined);assert.equal(saved[0].supplementalPhotoUrl,'https://fixture.invalid/optional');assert.equal(saved[1].supplementalPhotoUrl,null);
await assert.rejects(m.prepareStagePhotoEntries({scope,entries:{duo:{photoRef:photo,photoMode:'now'}},enabled:true,verifyPhoto:async()=>null,saveSupplementalLink:async()=>true}));
console.log('PASS patched exact helper rejects unowned upload and preserves optional metadata');
