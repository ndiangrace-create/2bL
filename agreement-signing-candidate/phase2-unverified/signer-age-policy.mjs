// Age at actual signing/registration date in Taiwan, not future event date.
export function taipeiDate(now=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
export function preciseBirth(value,now=new Date()){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value||value<'1900-01-01'||value>taipeiDate(now))return null;
 return value;
}
export function knownMinor(value,now=new Date()){
 const dob=preciseBirth(value,now);if(dob===null)return null;
 const d=taipeiDate(now),threshold=String(Number(d.slice(0,4))-18).padStart(4,'0')+d.slice(4);
 return dob>threshold;
}
export function coserAgePolicy(value,now=new Date()){
 const result=knownMinor(value,now);return result===null?'identity-unverified':result?'guardian':null;
}
export function adultEligibleOn(value,now=new Date()){
 const b=preciseBirth(value,now);if(!b)return null;
 const y=Number(b.slice(0,4))+18,day=String(y).padStart(4,'0')+b.slice(4);
 // Conservative leap-day rule: if no Feb 29 in eighteenth year, wait until March 1.
 return Number.isFinite(Date.parse(day+'T00:00:00Z'))&&new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day?day:String(y).padStart(4,'0')+'-03-01';
}
