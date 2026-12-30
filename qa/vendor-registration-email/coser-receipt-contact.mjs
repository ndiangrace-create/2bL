// Isolated adapter draft. Not wired to production or ordinary registration email routes.
export const COSER_CONTACT_SESSION='SES_46f5567c897d42a181d6';
const allowedKinds=new Set(['solo','duo','talent','debut','photographer']);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const validEmail=x=>typeof x==='string'&&x.trim()===x&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x)&&!x.includes('..');
const one=x=>Array.isArray(x)&&x.length===1?x[0]:null;
export async function resolveCoserReceiptContact(env,input,{authorizeStaff,dbGet}){
 const tenant=input?.tenant,session=input?.sessionId,receipt=input?.receipt,kind=input?.kind;
 if(tenant!=='tuibile'||session!==COSER_CONTACT_SESSION||!uuid(receipt)||!allowedKinds.has(kind))return {error:'NO_SCOPE'};
 const staff=await authorizeStaff({email:input.email,token:input.token},{tenant,sessionId:session,permission:'review-registrations'});
 if(!staff?.actorId||staff.tenant!==tenant)return {error:'NO_SCOPE'};
 const r=receipt.toLowerCase();
 const base='tenant_id=eq.'+tenant+'&session_id=eq.'+session;
 const entry=one(await dbGet(env,'coser_entry',base+'&receipt_id=eq.'+r+'&kind=eq.'+kind+'&select=tenant_id,session_id,receipt_id,kind,member_id&limit=2'));
 if(!entry||entry.tenant_id!==tenant||entry.session_id!==session||entry.receipt_id!==r||entry.kind!==kind||!id(entry.member_id))return {error:'MISSING_OR_AMBIGUOUS_ENTRY'};
 const owner=entry.member_id;
 const receiptRow=one(await dbGet(env,'coser_receipt',base+'&id=eq.'+r+'&member_id=eq.'+encodeURIComponent(owner)+'&select=tenant_id,session_id,id,member_id&limit=2'));
 if(!receiptRow||receiptRow.tenant_id!==tenant||receiptRow.session_id!==session||receiptRow.id!==r||receiptRow.member_id!==owner)return {error:'MISSING_OR_AMBIGUOUS_RECEIPT'};
 const member=one(await dbGet(env,'members','tenant_id=eq.'+tenant+'&member_id=eq.'+encodeURIComponent(owner)+'&select=tenant_id,member_id,email&limit=2'));
 if(!member||member.tenant_id!==tenant||member.member_id!==owner||!validEmail(member.email))return {error:'MISSING_OR_AMBIGUOUS_CONTACT'};
 // Internal output only. Do not put owner member id in a roster or user-facing response.
 return {source:'coser_receipt',tenant,session,receipt:r,kind,memberId:owner,actorId:staff.actorId,to:member.email};
}
