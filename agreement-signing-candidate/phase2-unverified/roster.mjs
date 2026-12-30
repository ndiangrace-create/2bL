/* Native adapter preserves the EXISTING day's eligible check-in roster; never rederive payment eligibility.
 * The reader must use server's hOnsiteRegs exact scope and access guard, and project name, ID, optional
 * real registration_no and day check-in before returning. It must not include signatures or contacts.
 * Coser requires an alternative reader returning each participant with distinct verified role and receipt.
 */
export function makeDateRoster({readEligibleDay,readState}){
 if(typeof readEligibleDay!=='function'||typeof readState!=='function')throw new TypeError('Scoped existing roster and proof projection required');
 return async function load(env,o){
  const all=await readEligibleDay(env,o);
  if(!Array.isArray(all))return null;
  const roleSet=new Set(['registrant','solo','duo-1','duo-2','guardian','talent','debut','photographer']);
  if(all.some(x=>x.tenant!==o.tenant||x.sessionId!==o.sessionId||x.activityDate!==o.activityDate||
    typeof x.registrationId!=='string'||!roleSet.has(x.role)||typeof x.signer?.label!=='string'||typeof x.checkedIn!=='boolean'))return null;
  const key=x=>x.registrationId+'__'+x.role;
  const rows=[...all].sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
  if(new Set(rows.map(key)).size!==rows.length)return null;
  const start=o.cursor==null?0:rows.findIndex(x=>key(x)===o.cursor)+1;
  if(o.cursor!=null&&start===0)return null;
  let end=Math.min(start+o.limit,rows.length);
  while(end>start&&end<rows.length&&rows[end-1].registrationId===rows[end].registrationId)end--;
  if(end===start&&start<rows.length)return null; // never split a team across API pages
  const page=rows.slice(start,end);
  const states=page.length?await readState(env,{tenant:o.tenant,sessionId:o.sessionId,ids:[...new Set(page.map(x=>x.registrationId))]}):[];
  if(!Array.isArray(states))return null;
  const status=new Map(states.map(x=>[key(x),x.agreementState]));
  return {rows:page.map(x=>({tenant:x.tenant,sessionId:x.sessionId,activityDate:x.activityDate,
    registrationId:x.registrationId,registrationNumber:x.registrationNumber??null,role:x.role,
    signer:{label:x.signer.label},checkedIn:x.checkedIn,agreementState:status.get(key(x))??'unsigned'})),
    nextCursor:start+page.length<rows.length?key(page.at(-1)):null};
 }
}
