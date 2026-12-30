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
