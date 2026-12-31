// Candidate wiring for the retained 2026-12-19 native Worker interface.
// Deliberately separate: the active Worker overlay has not been reverified.
import {wrapCoserFullExport} from './full-export.mjs';
const SESSION='SES_46f5567c897d42a181d6', TENANT='tuibile';
const PRODUCTION_URL='https://douhmxipedgpfbvfynbq.supabase.co';
function nativeConfigured(env){
 return env?.COSER_NATIVE_MODE==='configured'&&env.COSER_APPROVED_SESSION===SESSION&&env.SUPABASE_URL?.replace(/\/$/,'')===PRODUCTION_URL&&typeof env.COSER_PROFILE_KEY_ID==='string'&&env.COSER_PROFILE_KEY_ID.length>0&&/^[a-f0-9]{64}$/.test(env.COSER_PROFILE_KEY_HEX??'');
}
function nativeKey(env,id){
 if(!nativeConfigured(env)||env.COSER_PROFILE_KEY_ID!==id)return null;
 return Uint8Array.from(env.COSER_PROFILE_KEY_HEX.match(/../g),v=>parseInt(v,16));
}
// The three trusted dependencies are the actual native adapter exports, not a second login or broadened permission model.
export function bindCoserFullExport(base,{dbRpc,loadFreshAdminAuthorization,_authAllowsSession,clock=Date.now}){
 if([dbRpc,loadFreshAdminAuthorization,_authAllowsSession].some(fn=>typeof fn!=='function'))throw TypeError('missing native adapter binding');
 return wrapCoserFullExport(base,{
  async loadFreshAdminAuthorization(env,email,token,tenant){
   if(!nativeConfigured(env)||tenant!==TENANT)throw Error('native export config unavailable');
   return loadFreshAdminAuthorization(env,email,token,tenant);
  },
  authAllowsSession:_authAllowsSession,
  async readSnapshot({env,tenant,sessionId,kind,actorId}){
   if(!nativeConfigured(env)||tenant!==TENANT||sessionId!==SESSION)throw Error('native export scope unavailable');
   // Existing adapter dbRpc uses server-only Supabase service-role transport.
   // No member or raw envelope query from browser; exact scope is in SQL.
   return dbRpc(env,'coser_full_export_snapshot_v3',{p_t:tenant,p_s:sessionId,p_kind:kind,p_actor:actorId});
  },
  readKey:nativeKey,clock,
 });
}
