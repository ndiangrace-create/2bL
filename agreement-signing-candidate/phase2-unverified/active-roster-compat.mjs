// Active metadata compatibility: exact eligible-day source only, never duplicate eligibility or finance logic.
import {makeDateRoster} from './roster.mjs';
const iso=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
/* Native trusted loader must reuse active hOnsiteRegs's own validated list and dayMap.
 * Input is private paired raw registration+day op AFTER existing eligibility check.
 * We do not call the public hOnsiteRegs HTTP endpoint or read unrelated records.
 */
export function projectNativeDay(o,{row,dayOp}){
 if(!row||row.tenant_id!==o.tenant||row.session_id!==o.sessionId||typeof row.id!=='string'||!iso(o.activityDate))return null;
 if(dayOp&&(dayOp.tenant_id!==o.tenant||dayOp.session_id!==o.sessionId||dayOp.registration_id!==row.id||String(dayOp.activity_date).slice(0,10)!==o.activityDate))return null;
 const label=typeof row.name==='string'&&row.name.trim()?row.name.trim():'（未填姓名）';
 const no=typeof row.roster_number==='string'&&row.roster_number.trim()?row.roster_number.trim():null;
 return {tenant:o.tenant,sessionId:o.sessionId,activityDate:o.activityDate,registrationId:row.id,
   registrationNumber:no,role:'registrant',signer:{label},checkedIn:dayOp?.checkin_status==='已報到'};
}
export function makeActiveDateRoster({readNativeEligibleDay,readCoserEligibleDay,isCoserSession,readState}){
 if(typeof readNativeEligibleDay!=='function'||typeof isCoserSession!=='function')throw Error('Verified date source required');
 return makeDateRoster({readState,readEligibleDay:async(env,o)=>{
   if(await isCoserSession(env,o)){
    // Live coser_wire_staff_roster is session-level only; it is NOT an exact date/person source.
    // Fail closed until approved explicit day assignment / participant checkin source is implemented.
    if(typeof readCoserEligibleDay!=='function')return null;
    return readCoserEligibleDay(env,o);
   }
   const pairs=await readNativeEligibleDay(env,o);if(!Array.isArray(pairs))return null;
   const rows=pairs.map(x=>projectNativeDay(o,x));return rows.some(x=>!x)?null:rows;
 }});
}

/* Dedicated new Coser day table; caller authorization is already enforced by signing Worker staff gates.
 * Optional legacy name resolver must be existing authorized minimal participant reader; never derive from email/summary.
 */
export function makeCoserDateEligibleLoader({dbRpc,readApprovedLabels}){
 if(typeof dbRpc!=='function')throw Error('Scoped RPC required');
 return async(env,o)=>{
  const result=await dbRpc(env,'bl_agreement_candidate_coser_day_roster',{t:o.tenant,s:o.sessionId,d:o.activityDate});
  if(!result?.ok||!Array.isArray(result.records)||result.records.length>5000||
   !Number.isInteger(result.dateUnconfirmedCount)||result.dateUnconfirmedCount<0)return null;
  const rows=[];
  for(const x of result.records){
   if(!x||x.tenant!==o.tenant||x.sessionId!==o.sessionId||x.activityDate!==o.activityDate||
    typeof x.registrationId!=='string'||typeof x.signer?.label!=='string')return null;
   let label=x.signer.label;
   if(label==='（姓名待核）'&&typeof readApprovedLabels==='function'){
    const approved=await readApprovedLabels(env,{...o,registrationId:x.registrationId,role:x.role});
    if(typeof approved==='string'&&approved.trim()&&approved.trim().length<=160)label=approved.trim();
   }
   rows.push({...x,signer:{label}});
  }
  return {records:rows,dateUnconfirmedCount:result.dateUnconfirmedCount};
 };
}
