// Read-only candidate-specific active recipe tool. Uses only authorized ephemeral JS bytes.
// No network, no workflow creation, no deployment. Never prints source or candidate body.
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {discoverActiveAnchorOwners} from './active-bundle-anchor.mjs';
import {inspectFullActiveRecipe,composeFullActiveCandidate} from './signing-overlay-recipe.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
try{
 const [mode,input,optionsPath,output]=process.argv.slice(2);
 if(!['discover','inspect','candidate','verify-candidate'].includes(mode)||!input)throw Error('Usage: discover|inspect|candidate|verify-candidate authorized-active.js [reviewed-options.json] [new-isolated-output.js]');
 const source=readFileSync(input,'utf8');
 if(mode==='discover'){
  const out=discoverActiveAnchorOwners(source,{beforeSha:KNOWN_ACTIVE_SHA256,
   literals:['commit_market_registration','create_bundle_registrations_atomic','coser_priced_receive','coser_wire_team_once_submit','confirmPayment','sendPaymentReminder','coserSubmit','coserMine','getFoodSafetyProof','getStallDisplayPhoto','adminPreviewSafeMemberCleanup','adminRemoveSafeDuplicateMember','foodSafetyProof','registrationFoodSafetyProof','fengleTruckLengthCm','fengleTruckWidthCm','little_boss_food_declaration_v1'],
   ownerWords:['duplicate','cleanup','member','register','coser','payment','onsite','food','truck','stall','littleboss','registrationatomic'],ownerWrapperCallees:['__name'],
   knownIdentifiers:['recv','receiveTeamOnce','handle','handle2','nativeTeamOnceBindings','nativeTeamOnceBindings2','makeCoserAdapter','makeCoserAdapter2','wireCoserStaging','wireCoserStaging2','wireCoserStaffStaging','wireCoserStaffStaging2','hRegister','hRegisterBundle','registrationAtomicEntry','commitRegistrationAtomic','routePost','hSafeDuplicateMemberCleanup'],
   knownCalls:['dbRpc','commitRegistrationAtomic','receiveTeamOnce','receiveWithDuoProofs','receive','bindContestFinance','nativeTeamOnceBindings','nativeTeamOnceBindings2','makeCoserAdapter','makeCoserAdapter2','wireCoserStaging','wireCoserStaging2','registrationAtomicEntry','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos']});
  process.stdout.write(JSON.stringify(out,null,2)+'\n');
 }else{
  if(!optionsPath)throw Error('Explicit private reviewed owner/cleanup options required');
  const options=JSON.parse(readFileSync(optionsPath,'utf8'));
  if(options.fixturePreview===true||options.beforeSha!==KNOWN_ACTIVE_SHA256||options.activeVersion!==KNOWN_ACTIVE_VERSION)
   throw Error('Actual active provenance required; no fixture/older source substitution');
  if(mode==='inspect'){
   const report=inspectFullActiveRecipe(source,options);
   process.stdout.write(JSON.stringify({...report,allAnchorsUnique:report.anchors.every(x=>x.count===1)},null,2)+'\n');
   if(!report.anchors.every(x=>x.count===1))process.exitCode=2;
  }else{
   if(!output||resolve(output)===resolve(input)||resolve(output)===realpathSync(input))throw Error('Distinct isolated candidate path required');
   const result=composeFullActiveCandidate(source,{...options,requireReviewedOutput:mode==='verify-candidate'});
   writeFileSync(output,result.candidateSource,{flag:'wx',mode:0o600});
   process.stdout.write(JSON.stringify(result.report,null,2)+'\n');
  }
 }
}catch(e){process.stderr.write('Aborted: '+String(e?.message??'unknown').slice(0,500)+'\n');process.exitCode=1;}
