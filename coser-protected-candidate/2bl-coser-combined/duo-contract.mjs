// Candidate for the existing 2BL closed draft. No production routes are enabled here.
export const CONTEST_SESSION = 'SES_46f5567c897d42a181d6';
export const TITLE = '幻日祭 Cosplay 大賽｜表演組・雙人賽';
export const RULES_VERSION = 'duo-rules-2026-12-16';
export const PLAYER_FIELDS = [
 ['name','姓名'],['alias','暱稱'],['publicAs','公開稱呼'],['birth','出生日期'],['age','年齡'],
 ['idNumber','身分證字號'],['postal','郵遞區號'],['address','通訊地址'],['mobile','手機'],
 ['landline','市話（如有）'],['email','電子信箱'],['work','作品名稱'],['character','角色名稱']
];
export const PLAYER_UPLOADS = [['idFront','身分證正面'],['idBack','身分證反面'],['signature','選手簽名']];
const kinds = [['animation','動畫'],['manga','漫畫'],['game','遊戲'],['tokusatsu','特攝']];
export const WORK_TYPES=kinds;
const text = v => typeof v === 'string' ? v.trim() : '';
function requireText(v, label, max=300) {
 const x=text(v);
 if(!x||x.length>max) throw Error(label+'未填或超過字數');
 return x;
}
const iso = (v,label) => {
 const s=text(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw Error(label+'格式錯誤');
 const d=new Date(s+'T00:00:00Z');
 if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw Error(label+'格式錯誤');
 return s;
};
const number = (v,min,max,label) => {
 if((typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''||!/^\d+$/.test(String(v)))throw Error(label+'須填整數');
 const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error(label+'超出範圍');return n;
};
// Only server-verified, private uploads scoped to this application are admitted.
// Do not accept public URLs, client File objects, or storage references as proof.
function asset(verified,slot) {
 const id=verified?.[slot];
 if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))throw Error('缺少已驗證附件：'+slot);
 return id;
}
import {photoLink} from './photo-link.mjs';
export function parseContestApplication(body,{sessionId,verifiedAssets={},today,onsiteOnly=false,linkMode=false}={}) {
 if(sessionId!==CONTEST_SESSION) throw Error('不適用此場次');
 if(!Array.isArray(body?.players)||body.players.length!==2)throw Error('每隊必須填寫兩位選手');
 const day=iso(today,'驗證日期');
 const players=body.players.map((p,i)=>{
  const label='選手 '+(i+1)+'：';const out={};
  for(const [k,n] of PLAYER_FIELDS) {
   if(['publicAs','birth','age','landline'].includes(k)||onsiteOnly&&['idNumber','postal','address'].includes(k))continue;
   out[k]=requireText(p?.[k],label+n,k==='address'?400:k==='email'&&onsiteOnly?254:160);
  }
  out.landline=text(p.landline).slice(0,40);
  if(!['alias','name'].includes(p.publicAs))throw Error(label+'請選擇公開稱呼');
  out.publicAs=p.publicAs;out.birth=iso(p.birth,label+'出生日期');out.age=onsiteOnly?Number(day.slice(0,4))-Number(out.birth.slice(0,4))-(day.slice(5)<out.birth.slice(5)?1:0):number(p.age,0,120,label+'年齡');
  if(out.birth>day)throw Error(label+'出生日期不得晚於今天');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))throw Error(label+'Email 格式錯誤');
  if(onsiteOnly)return out;
  if(p.acceptRules!==true||p.acceptDisplay!==true)throw Error(label+'請確認參賽規則及公開稱呼');
  out.signedDate=iso(p.signedDate,label+'簽名日期');
  if(out.signedDate>day)throw Error(label+'簽名日期不得晚於今天');
  for(const [k] of PLAYER_UPLOADS)out[k]=asset(verifiedAssets,'p'+(i+1)+'_'+k);
  return out;
 });
 if(!onsiteOnly&&new Set(players.map(x=>x.idNumber.replace(/[\s-]/g,'').toUpperCase())).size!==2)throw Error('同一人不可填在兩個選手欄位');
 const primary=number(body.primary,1,2,'主要聯絡人');
 if(!kinds.some(([k])=>k===body.workType)||body.nonRestricted!==true)throw Error('請確認作品類型與非限制級規則');
 const times={setup:number(body.times?.setup,0,240,'布置秒數'),show:number(body.times?.show,1,240,'演出秒數'),clear:number(body.times?.clear,0,240,'撤收秒數')};
 if(times.setup+times.show+times.clear>240)throw Error('整段表演不得超過 240 秒');
 if(!['none','yes'].includes(body.props)||!['none','mp3'].includes(body.audio))throw Error('請確認道具及音檔需求');
 const photo=body.photoMode==='now'?{mode:'now',...(onsiteOnly&&linkMode?{url:photoLink(body.photoUrl)}:{attachment:asset(verifiedAssets,'costumePhoto')})}:
 body.photoMode==='later'?{mode:'later',expected:iso(body.photoExpected,'補件日期')}:null;
 if(!photo||(onsiteOnly&&linkMode&&photo.mode==='now'&&!photo.url)||photo.mode==='later'&&photo.expected<day)throw Error('請附定裝照或填寫預計補交日期');
 return {team: text(body.team)?requireText(body.team,'隊名',160):players.map(p=>p.alias).join(' ＋ '),
  primary,performance:requireText(body.performance,'演出名稱',180),intro:requireText(body.intro,'演出簡介',2500),
  workType:body.workType,times,props:body.props,propsDetail:body.props==='yes'?requireText(body.propsDetail,'道具尺寸、數量與協助事項',1500):'',
  audio:body.audio,audioDetail:body.audio==='mp3'?requireText(body.audioDetail,'曲目及起播提示',1500):'',
  photo,players,rulesVersion:RULES_VERSION};
}
// Do not pass the parsed record into standard 2BL customFields, email, exports or logs.
export function minimalRosterRow(record) {
 return {team:record.team,performance:record.performance,players:record.players.map(p=>p[p.publicAs])};
}
