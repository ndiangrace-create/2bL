/* Native adapter preserves the EXISTING day's eligible check-in roster; never rederive payment eligibility.
 * The reader must use server's hOnsiteRegs exact scope and access guard, and project name, ID, optional
 * real registration_no and day check-in before returning. It must not include signatures or contacts.
 * Coser requires an alternative reader returning each participant with distinct verified role and receipt.
 */
import {duoRepresentativeProjection} from './duo-representative-policy.mjs';
const id=/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const validCursor=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
async function cursorFor(o,x){
 const input=JSON.stringify(['2BL-roster-cursor/v2',o.tenant,o.sessionId,o.activityDate,o.actorId,x.registrationId,x.role]);
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))),b=>b.toString(16).padStart(2,'0')).join('');
}
export function makeDateRoster({readEligibleDay,readState}){
 if(typeof readEligibleDay!=='function'||typeof readState!=='function')throw new TypeError('Scoped existing roster and proof projection required');
 return async function load(env,o){
  const source=await readEligibleDay(env,o);
  const all=Array.isArray(source)?source:source?.records;
  const pending=Array.isArray(source)?0:(source?.dateUnconfirmedCount??0),unknown=Array.isArray(source)?0:(source?.nameUnconfirmedPersonCount??0);
  if(!Array.isArray(all)||(!Number.isInteger(pending)||pending<0||!Number.isInteger(unknown)||unknown<0)||!id.test(o.actorId??'')||(o.cursor!=null&&!validCursor(o.cursor)))return null;
  const roleSet=new Set(['registrant','solo','duo-1','duo-2','guardian','talent','debut','photographer']);
  const rep=x=>duoRepresentativeProjection(x).duoRepresentativeConsent,slot=x=>x?.role==='duo-2'&&x.onsiteParticipantSlot===true&&x.signer?.label===null&&!!rep(x)&&x.onsiteParticipantPending===!x.checkedIn;
  if(all.some(x=>!x||x.tenant!==o.tenant||x.sessionId!==o.sessionId||x.activityDate!==o.activityDate||
    !id.test(x.registrationId??'')||!roleSet.has(x.role)||(!slot(x)&&(typeof x.signer?.label!=='string'||!x.signer.label.trim()||x.signer.label.length>160))||(x.duoRepresentativeConsent&&!rep(x))||(rep(x)&&!['duo-1','duo-2'].includes(x.role))||typeof x.checkedIn!=='boolean'||(x.registrationNumber!=null&&(typeof x.registrationNumber!=='string'||!x.registrationNumber.trim()||x.registrationNumber.length>160))))return null;
  const key=x=>x.registrationId+'__'+x.role;
  const rows=[...all].sort((a,b)=>a.registrationId<b.registrationId?-1:a.registrationId>b.registrationId?1:a.role<b.role?-1:a.role>b.role?1:0);
  if(new Set(rows.map(key)).size!==rows.length)return null;
  // Validate same booking: exact two duo roles, one stable displayed number.
  const groups=new Map();
  for(const row of rows){const g=groups.get(row.registrationId)||[];g.push(row);groups.set(row.registrationId,g);}
  for(const group of groups.values()){
    const pair=group.filter(x=>x.role==='duo-1'||x.role==='duo-2');
    if(pair.length>0&&(pair.length!==2||pair[0].role!=='duo-1'||pair[1].role!=='duo-2'||
       pair[0].registrationNumber!==pair[1].registrationNumber))return null;
    if(pair.length===2&&(rep(pair[0])||rep(pair[1]))&&(!rep(pair[0])||!rep(pair[1])||JSON.stringify(rep(pair[0]))!==JSON.stringify(rep(pair[1]))||pair[0].onsiteParticipantSlot===true||!slot(pair[1])))return null;
  }
  let start=0;
  if(o.cursor!=null){
    let found=-1;
    for(let i=0;i<rows.length;i++){
      // Only accept cursors at complete team/registration boundaries.
      if(i+1<rows.length&&rows[i+1].registrationId===rows[i].registrationId)continue;
      if(await cursorFor(o,rows[i])===o.cursor){found=i;break;}
    }
    if(found<0||found+1>=rows.length)return null;
    start=found+1;
  }
  let end=Math.min(start+o.limit,rows.length);
  while(end>start&&end<rows.length&&rows[end-1].registrationId===rows[end].registrationId)end--;
  if(end===start&&start<rows.length)return null; // never split a team across API pages
  const page=rows.slice(start,end);
  const states=page.length?await readState(env,{tenant:o.tenant,sessionId:o.sessionId,ids:[...new Set(page.map(x=>x.registrationId))]}):[];
  if(!Array.isArray(states)||states.some(x=>!x||!page.some(y=>y.registrationId===x.registrationId)||!roleSet.has(x.role)||!['signed','paper','unsigned'].includes(x.agreementState))||new Set(states.map(key)).size!==states.length)return null;
  const status=new Map(states.map(x=>[key(x),x]));if(page.some(x=>rep(x)&&status.has(key(x))))return null;
  return {rows:page.map(x=>({tenant:x.tenant,sessionId:x.sessionId,activityDate:x.activityDate,
    registrationId:x.registrationId,registrationNumber:x.registrationNumber??null,role:x.role,
    signer:{label:x.signer.label},checkedIn:x.checkedIn,agreementState:status.get(key(x))?.agreementState??'unsigned',...(rep(x)?{...duoRepresentativeProjection(x),onsiteParticipantSlot:slot(x),onsiteParticipantPending:slot(x)&&!x.checkedIn}:{}),requiresGuardian:rep(x)?x.role==='duo-1'&&rep(x).guardianPaperRequired:status.get(key(x))?.requiresGuardian===true,paperRequiredReason:rep(x)?(x.role==='duo-1'&&rep(x).guardianPaperRequired?'guardian':null):['guardian','identity-unverified','shared-contact'].includes(status.get(key(x))?.paperRequiredReason)?status.get(key(x)).paperRequiredReason:null})),
    nextCursor:start+page.length<rows.length?await cursorFor(o,page.at(-1)):null,dateUnconfirmedCount:pending,nameUnconfirmedPersonCount:unknown,complete:pending===0&&unknown===0};
 }
}
