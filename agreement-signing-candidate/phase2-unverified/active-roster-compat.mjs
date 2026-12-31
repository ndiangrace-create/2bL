// Exact native eligible roster + current dedicated canonical Coser dated attendance source.
import {makeDateRoster} from './roster.mjs';
import {duoRepresentativeProjection} from './duo-representative-policy.mjs';
const iso=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const label=x=>typeof x==='string'&&x.trim()&&x.trim().length<=160?x.trim():null;
export function projectNativeDay(o,{row,dayOp}){
 if(!row||row.tenant_id!==o.tenant||row.session_id!==o.sessionId||typeof row.id!=='string'||!iso(o.activityDate))return null;
 if(dayOp&&(dayOp.tenant_id!==o.tenant||dayOp.session_id!==o.sessionId||dayOp.registration_id!==row.id||String(dayOp.activity_date).slice(0,10)!==o.activityDate))return null;
 const name=label(row.name),no=typeof row.roster_number==='string'&&row.roster_number.trim()?row.roster_number.trim():null;
 return {tenant:o.tenant,sessionId:o.sessionId,activityDate:o.activityDate,registrationId:row.id,
  registrationNumber:no,role:'registrant',signer:{label:name??'（姓名待核）'},nameUnconfirmed:!name,checkedIn:dayOp?.checkin_status==='已報到'};
}
export function makeActiveDateRoster({readNativeEligibleDay,readCoserEligibleDay,isCoserSession,readState}){
 if(typeof readNativeEligibleDay!=='function'||typeof isCoserSession!=='function')throw Error('Verified date source required');
 return makeDateRoster({readState,readEligibleDay:async(env,o)=>{
   if(await isCoserSession(env,o)){
    if(typeof readCoserEligibleDay!=='function')return null;return readCoserEligibleDay(env,o);
   }
   const pairs=await readNativeEligibleDay(env,o);if(!Array.isArray(pairs))return null;
   const rows=pairs.map(x=>projectNativeDay(o,x));return rows.some(x=>!x)?null:{records:rows,dateUnconfirmedCount:0,nameUnconfirmedPersonCount:rows.filter(x=>x.nameUnconfirmed).length};
 }});
}
export function makeCoserDateEligibleLoader({dbRpc,readApprovedLabels}){
 if(typeof dbRpc!=='function')throw Error('Scoped RPC required');
 return async(env,o)=>{
  if(env.COSER_NATIVE_ATTENDANCE_READY!=='true'||o.tenant!=='tuibile'||o.sessionId!=='SES_46f5567c897d42a181d6'||!iso(o.activityDate))return null;
  const result=await dbRpc(env,env.COSER_DUO_REPRESENTATIVE_SCHEMA_READY==='true'?'coser_native_date_roster_rep':'coser_native_date_roster',{p_t:o.tenant,p_s:o.sessionId,p_date:o.activityDate});
  if(!result?.ok||!Array.isArray(result.rows)||result.rows.length>5000||result.personCount!==result.rows.length||
   !Number.isInteger(result.unassignedRegistrationCount)||result.unassignedRegistrationCount<0)return null;
  const keys=new Set(),ids=[];
  for(const x of result.rows){
   if(!x||x.activityDate!==o.activityDate||typeof x.registrationId!=='string'||typeof x.receipt!=='string'||!['solo','duo','talent','debut','photographer'].includes(x.kind)||
    x.registrationId!=='REG-COSER-'+x.receipt.replace(/-/g,'').toLowerCase()+'-'+x.kind||!(x.kind==='duo'?['duo-1','duo-2'].includes(x.role):x.role===x.kind)||typeof x.checkedIn!=='boolean')return null;
   const key=x.registrationId+'__'+x.role;if(keys.has(key))return null;keys.add(key);if(!ids.includes(x.registrationId))ids.push(x.registrationId);
  }
  if(result.registrationCount!==ids.length)return null;
  const states=new Map();
  for(let i=0;i<ids.length;i+=100){const batch=ids.slice(i,i+100),st=await dbRpc(env,'bl_agreement_candidate_roster_states',{t:o.tenant,s:o.sessionId,ids:batch});
   if(!Array.isArray(st))return null;for(const v of st){const key=v.registrationId+'__'+v.role;if(!batch.includes(v.registrationId)||!keys.has(key)||states.has(key)||!['signed','unsigned','paper'].includes(v.agreementState))return null;states.set(key,v);}}
  const rows=[];let unknown=0;
  for(const x of result.rows){
   const rep=duoRepresentativeProjection(x),decl=rep.duoRepresentativeConsent;
   if(x.duoRepresentativeConsent&&!decl)return null;
   if(decl){if(x.kind!=='duo'||!['duo-1','duo-2'].includes(x.role)||states.has(x.registrationId+'__'+x.role)||typeof x.guardianRequiredForRole!=='boolean'||typeof x.guardianPaperVerified!=='boolean'||(x.guardianPaperVerified&&!x.guardianRequiredForRole)||(x.checkedIn&&x.guardianRequiredForRole&&!x.guardianPaperVerified)||(!decl.guardianPaperRequired&&x.guardianRequiredForRole)||typeof readApprovedLabels!=='function')return null;
    const name=label(await readApprovedLabels(env,{...o,registrationId:x.registrationId,receipt:x.receipt,kind:x.kind,role:x.role,...rep}));if(!name)unknown++;
    rows.push({tenant:o.tenant,sessionId:o.sessionId,activityDate:o.activityDate,registrationId:x.registrationId,registrationNumber:label(x.registrationNumber)??null,role:x.role,signer:{label:name??'（姓名待核）'},checkedIn:x.checkedIn,...rep,guardianRequiredForRole:x.guardianRequiredForRole,guardianPaperVerified:x.guardianPaperVerified,representativeSupplied:x.role==='duo-2'});continue;}
   let name=label(states.get(x.registrationId+'__'+x.role)?.signer?.label);
   if(!name&&typeof readApprovedLabels==='function')name=label(await readApprovedLabels(env,{...o,registrationId:x.registrationId,receipt:x.receipt,kind:x.kind,role:x.role}));
   if(!name)unknown++;
   rows.push({tenant:o.tenant,sessionId:o.sessionId,activityDate:o.activityDate,registrationId:x.registrationId,registrationNumber:label(x.registrationNumber)??null,role:x.role,signer:{label:name??'（姓名待核）'},checkedIn:x.checkedIn});
  }
  return {records:rows,dateUnconfirmedCount:result.unassignedRegistrationCount,nameUnconfirmedPersonCount:unknown};
 };
}
