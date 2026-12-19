// Server validation for the original experience form's optional solo contest route.
const word=(s,max)=>typeof s==='string'&&s.trim().length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)?s.trim():'';
const phone=v=>/^\+?[0-9][0-9 -]{5,20}$/.test(v);
const mail=v=>/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(v);
const date=v=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T00:00:00.000Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;
};
const err=(field,message)=>{throw Object.assign(new Error(message),{field});};
export function validateSoloEntry(body,{photoLink,activityDate}){
 if(!date(activityDate)||typeof photoLink!=='function')throw Error('solo contest needs the original event date and photo validator');
 if(!Array.isArray(body?.players)||body.players.length!==1||!body.players[0]||typeof body.players[0]!=='object')err('players','單人組請填寫一位選手');
 const input=body.players[0],p={};
 for(const key of ['name','alias','mobile','email','work','character'])p[key]=word(input[key],160);
 for(const [key,label] of [['name','姓名'],['alias','暱稱'],['work','作品名稱'],['character','角色名稱']])if(!p[key])err(key,'請填寫選手'+label);
 if(!date(input.birth)||input.birth>=activityDate)err('birth','請填寫正確的出生日期');
 if(!phone(p.mobile))err('mobile','請填寫正確的聯絡電話');
 if(!mail(p.email))err('email','請填寫正確的電子信箱');
 if(!['name','alias'].includes(input.publicAs))err('publicAs','請選擇舞台稱呼');
 const performance=word(body.performance,180),intro=word(body.intro,2500);
 if(!performance)err('performance','請填寫演出名稱');
 if(!intro)err('intro','請填寫演出簡介');
 const externalPhotoUrl=photoLink(body.photoUrl);
 if(!externalPhotoUrl)err('photoUrl','請提供有效的出角照片連結');
 // Public/staff summary must never expose the submitted contact or birth date.
 return {privatePlayer:{...p,birth:input.birth},review:{performance,intro,work:p.work,character:p.character,
  stageName:p[input.publicAs],externalPhotoUrl},safeSummary:p[input.publicAs]+'｜'+performance};
}
export function confirmSoloDoor({entry,actor,idChecked,paperSigned}){
 if(entry?.kind!=='solo'||entry.status!=='accepted'||!actor?.canCheckIn||actor.sessionId!==entry.sessionId)
  return {ok:false,code:'scope'};
 if(idChecked!==true||paperSigned!==true)return {ok:false,code:'onsite-verification-required'};
 return {ok:true};
}
