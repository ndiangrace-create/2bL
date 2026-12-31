// Exact packed plain release flags: preserve all prior bindings and avoid introducing 8 separate variables.
export const HELD_RELEASE_CONFIG_BINDING='AGREEMENT_SIGNING_HELD_RELEASE_CONFIG';
export const HELD_RELEASE_CONFIG_SCHEMA='2bl-held-release-v3';
export const HELD_RELEASE_FLAGS=Object.freeze(['AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY','AGREEMENT_SIGNING_SUBMISSION_HOLD_COSER_READY','AGREEMENT_SIGNING_SUBMISSION_HOLD_NATIVE_READY','AGREEMENT_SIGNING_BUNDLE_CHECKBOX_READY','COSER_DUO_REPRESENTATIVE_SCHEMA_READY','COSER_DUO_REPRESENTATIVE_READY','AGREEMENT_SIGNING_SUBMISSION_CANCEL_READY','AGREEMENT_SIGNING_MANUAL_CONSENT_SCHEMA_READY','AGREEMENT_SIGNING_NEW_CHECKBOX_READY']);
const disabled=()=>Object.fromEntries(HELD_RELEASE_FLAGS.map(k=>[k,'false']));
export function expandHeldReleaseConfig(env){
 if(!env||!Object.hasOwn(env,HELD_RELEASE_CONFIG_BINDING))return {valid:true,env}; // existing unmodified deployments and explicit isolated fixtures
 const fail=()=>({valid:false,env:{...env,...disabled()}});
 const raw=env[HELD_RELEASE_CONFIG_BINDING];if(typeof raw!=='string'||raw.length>3000)return fail();
 try{
  const obj=JSON.parse(raw);if(!obj||Array.isArray(obj)||typeof obj!=='object'||!['2bl-held-release-v2',HELD_RELEASE_CONFIG_SCHEMA].includes(obj.schema))return fail();const fields=obj.schema==='2bl-held-release-v2'?HELD_RELEASE_FLAGS.slice(0,-1):HELD_RELEASE_FLAGS;if(Object.keys(obj).length!==fields.length+1||fields.some(k=>typeof obj[k]!=='boolean'))return fail();
  const exact={schema:obj.schema,...Object.fromEntries(fields.map(k=>[k,obj[k]]))};
  // Exact canonical bytes reject duplicate keys, unknown fields, whitespace, reordered or non-boolean values.
  if(JSON.stringify(exact)!==raw)return fail();
  const schema=obj.AGREEMENT_SIGNING_SUBMISSION_HOLD_SCHEMA_READY;
  if(!schema&&HELD_RELEASE_FLAGS.slice(1).some(k=>obj[k])||obj.COSER_DUO_REPRESENTATIVE_READY&&(!obj.COSER_DUO_REPRESENTATIVE_SCHEMA_READY||!obj.AGREEMENT_SIGNING_SUBMISSION_HOLD_COSER_READY))return fail();
  const flags=Object.fromEntries(HELD_RELEASE_FLAGS.map(k=>[k,obj[k]?'true':'false']));return {valid:true,env:{...env,...flags}};
 }catch{return fail();}
}

