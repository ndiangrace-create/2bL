import {CONTEST_SESSION,parseContestApplication,minimalRosterRow} from './duo-contract.mjs';
const text=x=>typeof x==='string'?x.trim():'';
const norm=x=>text(x).normalize('NFKC').toLocaleLowerCase('zh-TW').replace(/\s+/g,'');
const unexpected=new Set(['idNumber','idFront','idBack','signature','signedDate','address','postal','proofs','attachmentClaims','verifiedAssets']);
const fields=['name','alias','publicAs','birth','mobile','email','work','character'];
const bioKey=Object.freeze(['players','team','primary','workType','nonRestricted','performance','intro','times','props','propsDetail','audio','audioDetail','photoMode','photoExpected','photoRef','photoUrl','acceptDoor']);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
export async function compileTeamOnce({scope,version,body,verifyPhoto,day,linkMode=false}){
 if(scope?.tenant!=='tuibile'||scope.sessionId!==CONTEST_SESSION||!uuid(scope.requestId)||!text(scope.memberId)||!text(version))throw Error('Invalid team scope');
 if(!body||Object.keys(body).some(k=>!bioKey.includes(k))||body.acceptDoor!==true||!Array.isArray(body.players)||body.players.length!==2)throw Error('雙人資料須一次填寫，並確認現場核對與親簽');
 const players=body.players.map((p,i)=>{
  if(!p||Object.keys(p).some(k=>unexpected.has(k)||!fields.includes(k)))throw Error('報名不接受證件或簽名資料');
  const out=Object.fromEntries(fields.map(k=>[k,text(p[k])]));
  if(fields.some(k=>!out[k]||out[k].length>(k==='email'?254:160))||!['alias','name'].includes(out.publicAs)||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)||!/^\d{4}-\d{2}-\d{2}$/.test(out.birth))throw Error('選手 '+(i+1)+'：請確認基本資料');
  const dob=new Date(out.birth+'T00:00:00Z');if(!Number.isFinite(+dob)||dob.toISOString().slice(0,10)!==out.birth||out.birth>day)throw Error('出生日期不正確');
  return out;
 });
 const tags=players.map(x=>[norm(x.name),x.birth,norm(x.email),norm(x.mobile)].join('|'));
 if(tags[0]===tags[1])throw Error('兩位選手不可填成同一人');
 if(linkMode&&('photoRef' in body||body.photoMode==='later'&&text(body.photoUrl)))throw Error('請確認定裝照連結或補件選項');
 let refs={};if(!linkMode&&body.photoMode==='now'){
  const wanted=body.photoRef;if(!uuid(wanted)||await verifyPhoto({...scope,kind:'duo',ref:wanted})!==wanted)throw Error('請附已上傳的定裝照');
  refs={costumePhoto:wanted};
 }
 const clean=Object.fromEntries(bioKey.filter(k=>!['players','photoRef','acceptDoor'].includes(k)).map(k=>[k,body[k]]));
 const data=parseContestApplication({...clean,players},{sessionId:CONTEST_SESSION,verifiedAssets:refs,today:day,onsiteOnly:true,linkMode});
 const record={...data,players:data.players,ruleVersion:version,checkIn:{paperSignedAtDoor:true,verifyIdentityAtDoor:true}};
 return {record,initialRefs:[],performers:players.map((p,i)=>({memberId:i===0?scope.memberId:null,displayName:p[p.publicAs]})),
  pairSubjects:tags.sort(),safeRoster:minimalRosterRow(record)};
}
