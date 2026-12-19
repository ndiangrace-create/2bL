// Native Web Crypto storage adapter for the existing Coser protected-profile channel.
// Never exposes participant details in settings, summaries, roster, or payment.
const T='tuibile', S='SES_46f5567c897d42a181d6';
const utf8=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const scope=(p)=>p?.tenant===T&&p?.sessionId===S&&typeof p?.memberId==='string'&&p.memberId.length>0&&p.memberId.length<=160&&
 typeof p.requestId==='string'&&typeof p.ruleVersion==='string'&&p.ruleVersion.length>0&&p.ruleVersion.length<=100;
const aad=(p,keyId,expiry)=>utf8.encode(JSON.stringify(['2BL-solo-profile-v1',p.tenant,p.sessionId,p.memberId,p.requestId,p.ruleVersion,keyId,expiry]));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const fromHex=s=>Uint8Array.from(s.match(/../g),b=>parseInt(b,16));
const b64=b=>btoa(String.fromCharCode(...b));
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
function ageAsOfDate(birth,activityDate){
 if(!/^\d{4}-\d\d-\d\d$/.test(birth)||!/^\d{4}-\d\d-\d\d$/.test(activityDate))return null;
 return Number(activityDate.slice(0,4))-Number(birth.slice(0,4))-(activityDate.slice(5)<birth.slice(5)?1:0);
}
export async function makeSoloProtectedProfile({keyBytes,keyId,readKey,clock=Date.now}){
 if(!(keyBytes instanceof Uint8Array)||keyBytes.length!==32||typeof keyId!=='string'||!keyId||typeof readKey!=='function')
  throw Error('Native protected data binding missing');
 const activeKey=await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
 return {
  async sealPrivateProfile(p){
   if(!scope(p)||p.entryKind!=='solo'||!Number.isSafeInteger(p.retentionUntil)||p.retentionUntil<=clock()||p.players?.length!==1)
    throw Error('Invalid native solo profile scope');
   const plain=utf8.encode(JSON.stringify(p.players[0]));
   if(plain.byteLength>4500)throw Error('Native solo profile too large');
   const iv=crypto.getRandomValues(new Uint8Array(12));
   const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(p,keyId,p.retentionUntil)},activeKey,plain);
   return {keyId,expiry:p.retentionUntil,iv:hex(iv),cipher:b64(new Uint8Array(cipher))};
  },
  async openDoorProfile(p,{onsiteAllowed,accepted,activityDate}={}){
   if(onsiteAllowed!==true||accepted!==true||!scope(p))return null;
   const vault=p.sealed;
   if(!vault||typeof vault.keyId!=='string'||!Number.isSafeInteger(vault.expiry)||vault.expiry<=clock()||
     !/^[0-9a-f]{24}$/.test(vault.iv??'')||typeof vault.cipher!=='string'||vault.cipher.length>7000)return null;
   try{
    const old=await readKey(vault.keyId);
    if(!(old instanceof Uint8Array)||old.length!==32)return null;
    const unseal=await crypto.subtle.importKey('raw',old,'AES-GCM',false,['decrypt']);
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromHex(vault.iv),additionalData:aad(p,vault.keyId,vault.expiry)},unseal,un64(vault.cipher));
    const f=JSON.parse(decoder.decode(plain)),name=typeof f?.name==='string'?f.name.trim():'';
    const age=typeof f?.birth==='string'&&typeof activityDate==='string'?ageAsOfDate(f.birth,activityDate):null;
    return name&&name.length<=160&&Number.isInteger(age)&&age>=0?{name,minor:age<18}:null;
   }catch{return null;}
  }
 };
}
