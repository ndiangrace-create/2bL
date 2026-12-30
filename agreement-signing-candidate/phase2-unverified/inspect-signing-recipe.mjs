// Read-only candidate-specific active recipe tool. Uses only authorized ephemeral JS bytes.
// No network, no workflow creation, no deployment. Never prints source or candidate body.
import {readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {discoverActiveAnchorOwners,discoverCompositionPaths,discoverScopedCallShapes,discoverDefaultFetchShape,discoverRpcLiteralShapes,discoverProjectionShapes,inspectActiveBundle} from './active-bundle-anchor.mjs';
import {inspectFullActiveRecipe,inspectNativeRecipe,composeFullActiveCandidate,coserRecipe} from './signing-overlay-recipe.mjs';
import {KNOWN_ACTIVE_SHA256,KNOWN_ACTIVE_VERSION} from './active-provenance.mjs';
try{
 const [mode,input,optionsPath,output]=process.argv.slice(2);
 if(!['discover','discover-composition','discover-shapes','discover-default-dispatch','discover-review-rpcs','inspect-native','inspect','candidate','verify-candidate'].includes(mode)||!input)throw Error('Usage: discover|discover-composition|discover-shapes|discover-default-dispatch|discover-review-rpcs|inspect-native|inspect|candidate|verify-candidate authorized-active.js [reviewed-options.json] [new-isolated-output.js]');
 const source=readFileSync(input,'utf8');
 if(mode==='discover-review-rpcs'){
  const report=discoverRpcLiteralShapes(source,{beforeSha:KNOWN_ACTIVE_SHA256,literals:['coser_review_native_transfer','coser_native_review','coser_confirm_native_transfer','coser_prepare_native_transfer','coser_read_native_charge','coser_review','coser_payment_confirm','coser_report_native_transfer','coser_confirm_transfer','coser_wire_staff_roster','coser_wire_read_mine','coser_native_staff_roster','coser_native_read_mine','coser_priced_receive','coser_wire_team_once_submit']});
  const owners=discoverActiveAnchorOwners(source,{beforeSha:KNOWN_ACTIVE_SHA256,literals:[],knownIdentifiers:['hApproveReg','hUpdateRegStatus','hBatchUpdateStatus','wireCoserStaffStaging2','candidateRpcBindings','candidateRpcBindings2','safeRows','safeRows2','ownMine','ownMine2'],ownerWrapperCallees:['__name']});
  const projections=discoverProjectionShapes(source,{beforeSha:KNOWN_ACTIVE_SHA256,owners:['safeRows','safeRows2','ownMine','ownMine2']});
  process.stdout.write(JSON.stringify({...report,ownerCandidates:owners.ownerCandidates,projectionObjects:projections.objects},null,2)+'\n');
 }else if(mode==='discover-default-dispatch'){
  const report=discoverDefaultFetchShape(source,{beforeSha:KNOWN_ACTIVE_SHA256,binding:'huanri_entry_122fdb43_76c4_430c_a3e8_9a03ebd6c1c4_default',
   allowedLiterals:['action','coser','coserSubmit','coserMine','configured','staging','off','true','false','COSER_INTEGRATION_MODE']});
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
 }else if(mode==='discover-shapes'){
  const report=discoverScopedCallShapes(source,{beforeSha:KNOWN_ACTIVE_SHA256,
   owners:['prepareRegistration','collectFoodSafetyProof','hRegister','hRegisterBundle','commitRegistrationAtomic','handle','handle2','nativeTeamOnceBindings2','recv','receiveTeamOnce','wireCoserStaging2','wireCoserStaging','fetch','hOnsiteRegs'],
   callees:['collectFoodSafetyProof','foodSafetyFilePath','foodSafetyScoped','commitRegistrationAtomic','registrationAtomicEntry','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos','finalizeRegistrationSafely','jsonOk','dbRpc','receiveTeamOnce','receiveWithDuoProofs','receive','project','bindContestFinance','makeCoserAdapter','makeCoserAdapter2','safeRows','safeRows2','ownMine','ownMine2','nativeTeamOnceBindings','nativeTeamOnceBindings2','fetch'],
   allowedLiterals:['coser_priced_receive','coser_wire_team_once_submit','commit_market_registration','create_bundle_registrations_atomic','solo','duo','coserSubmit','coserMine']});
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
 }else if(mode==='discover-composition'){
  const targets=['makeCoserAdapter','makeCoserAdapter2','wireCoserStaging','wireCoserStaging2','wireCoserStaffStaging','wireCoserStaffStaging2','nativeTeamOnceBindings','nativeTeamOnceBindings2','candidateTeamOnceBindings','candidateTeamOnceBindings2','withContestPricingBindings','hRegisterBundle','commitRegistrationAtomic','hOnsiteRegs','routePost','hSafeDuplicateMemberCleanup'];
  const report=discoverCompositionPaths(source,{beforeSha:KNOWN_ACTIVE_SHA256,defaultBinding:'huanri_entry_122fdb43_76c4_430c_a3e8_9a03ebd6c1c4_default',targets});
  const variants=['makeCoserAdapter','makeCoserAdapter2'].map(handleParent=>{
   const spec=coserRecipe({handleOwner:'handle',handleOwnerParents:[handleParent],nativeBindingsOwner:'nativeTeamOnceBindings2',pricedOwner:'receiveTeamOnce',pricedOwnerParents:['withContestPricingBindings'],wireOwner:'recv',wireOwnerParents:['candidateTeamOnceBindings2'],retainedOtherWireParents:[['candidateTeamOnceBindings']]});
   const result=inspectActiveBundle(source,{beforeSha:KNOWN_ACTIVE_SHA256,anchors:[...spec.replacements,...spec.retainedAnchors],ownerWrapperCallees:['__name']});
   return {handleParent,anchorCounts:result.anchors.map(a=>({id:a.id,count:a.count}))};
  });
  process.stdout.write(JSON.stringify({...report,variants},null,2)+'\n');
 }else if(mode==='discover'){
  const out=discoverActiveAnchorOwners(source,{beforeSha:KNOWN_ACTIVE_SHA256,
   literals:['commit_market_registration','create_bundle_registrations_atomic','coser_priced_receive','coser_wire_team_once_submit','confirmPayment','sendPaymentReminder','coserSubmit','coserMine','getFoodSafetyProof','getStallDisplayPhoto','adminPreviewSafeMemberCleanup','adminRemoveSafeDuplicateMember','foodSafetyProof','registrationFoodSafetyProof','fengleTruckLengthCm','fengleTruckWidthCm','little_boss_food_declaration_v1','previewVendorRegistrationEmail','sendVendorRegistrationEmail','vendor_registration_email_attempts'],
   ownerWords:['duplicate','cleanup','member','register','coser','payment','onsite','food','truck','stall','littleboss','registrationatomic','vendoremail','vendorregistrationemail'],ownerWrapperCallees:['__name'],
   knownIdentifiers:['recv','receiveTeamOnce','handle','handle2','nativeTeamOnceBindings','nativeTeamOnceBindings2','makeCoserAdapter','makeCoserAdapter2','wireCoserStaging','wireCoserStaging2','wireCoserStaffStaging','wireCoserStaffStaging2','hRegister','hRegisterBundle','registrationAtomicEntry','commitRegistrationAtomic','routePost','hSafeDuplicateMemberCleanup','hPreviewVendorRegistrationEmail','hSendVendorRegistrationEmail','vendorEmailContext','vendorEmailSendProvider'],
   knownCalls:['dbRpc','commitRegistrationAtomic','receiveTeamOnce','receiveWithDuoProofs','receive','bindContestFinance','nativeTeamOnceBindings','nativeTeamOnceBindings2','makeCoserAdapter','makeCoserAdapter2','wireCoserStaging','wireCoserStaging2','registrationAtomicEntry','saveRegistrationStallPhotos','cleanupRejectedRegistrationPhotos']});
  process.stdout.write(JSON.stringify(out,null,2)+'\n');
 }else{
  if(!optionsPath)throw Error('Explicit private reviewed owner/cleanup options required');
  const options=JSON.parse(readFileSync(optionsPath,'utf8'));
  if(options.fixturePreview===true||options.beforeSha!==KNOWN_ACTIVE_SHA256||options.activeVersion!==KNOWN_ACTIVE_VERSION)
   throw Error('Actual active provenance required; no fixture/older source substitution');
  if(mode==='inspect'||mode==='inspect-native'){
   const report=mode==='inspect-native'?inspectNativeRecipe(source,options):inspectFullActiveRecipe(source,options);
   process.stdout.write(JSON.stringify({...report,allAnchorsUnique:report.anchors.every(x=>x.count===1)},null,2)+'\n');
   if(!report.anchors.every(x=>x.count===1))process.exitCode=2;
  }else{
   if(options.reviewState!=='reviewed-private-composition')throw Error('Only privately reviewed composition options can generate candidate');
   if(!output||resolve(output)===resolve(input)||resolve(output)===realpathSync(input))throw Error('Distinct isolated candidate path required');
   const result=composeFullActiveCandidate(source,{...options,requireReviewedOutput:mode==='verify-candidate'});
   writeFileSync(output,result.candidateSource,{flag:'wx',mode:0o600});
   process.stdout.write(JSON.stringify(result.report,null,2)+'\n');
  }
 }
}catch(e){process.stderr.write('Aborted: '+String(e?.message??'unknown').slice(0,500)+'\n');process.exitCode=1;}
