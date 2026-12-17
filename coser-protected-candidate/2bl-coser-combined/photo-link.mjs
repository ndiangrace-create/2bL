// Store an applicant-supplied URL as text. Never fetch it on the server.
export function photoLink(raw){
 if(typeof raw!=='string')return '';
 const value=raw.trim();
 if(value.length>1200||!/^https:\/\//i.test(value)||/[\s\u0000-\u001f\u007f\\]/u.test(value))return '';
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||u.href.length>1200)return '';
  return u.href;
 }catch{return '';}
}
