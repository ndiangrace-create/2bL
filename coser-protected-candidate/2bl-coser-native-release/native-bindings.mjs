import {makeNativePhotoStorage} from './photo-storage.mjs';
import {candidateTeamOnceBindings} from '../2bl-coser-worker-wire/team-once-bindings.mjs';
// This candidate intentionally uses the same service-only RPC names as the fixture.
// The release SQL generator implements those names with private object references, never SQL file bytes.
export async function nativeTeamOnceBindings(env,options){
 const {dbRpc,keyBytes,keyId,retentionUntil,day,linkMode=false}=options;
 if(linkMode&&await dbRpc(env,'coser_photo_link_ready',{t:'tuibile',s:options.sessionId})!==true)throw Error('Photo link schema unavailable');
 const storage=linkMode?{}:await makeNativePhotoStorage(env,options);
 const privateMedia={...storage,stageProtected(s){
  if(linkMode)return dbRpc(env,'coser_wire_stage_show_link',{p_t:s.tenant,p_s:s.sessionId,p_m:s.memberId,p_req:s.requestId,p_kind:s.kind,p_hash:s.hmac,p_payload:s.record,p_exp:new Date(retentionUntil).toISOString()});
  return dbRpc(env,'coser_wire_stage_show',{p_t:s.tenant,p_s:s.sessionId,p_m:s.memberId,p_req:s.requestId,p_kind:s.kind,p_photo:s.record.photoRef,p_hash:s.hmac,p_payload:s.record});
 }};
 return candidateTeamOnceBindings(env,{dbRpc,privateMedia,keyBytes,keyId,retentionUntil,day,linkMode});
}
