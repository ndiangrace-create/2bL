// Browser canvas emits a static WebP. Check container boundaries and the
// coded dimensions, not just RIFF magic. Not a full codec/entropy decoder.
export function validStaticWebPBase64(value){
 if(typeof value!=='string'||value.length>266668||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
 try{
  const raw=atob(value);
  if(btoa(raw)!==value||raw.length<20||raw.length>200000||raw.slice(0,4)!=='RIFF'||raw.slice(8,12)!=='WEBP')return false;
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0)),d=new DataView(bytes.buffer);
  if(d.getUint32(4,true)!==bytes.length-8)return false;
  const u24=p=>bytes[p]+256*bytes[p+1]+65536*bytes[p+2];
  const bounded=(w,h)=>w>=1&&h>=1&&w<=1280&&h<=1280;
  let canvas=null,alpha=false,icc=false,image=null;
  for(let p=12;p<bytes.length;){
   if(p+8>bytes.length||image)return false;
   const type=raw.slice(p,p+4),n=d.getUint32(p+4,true),s=p+8,end=s+n,next=end+(n&1);
   if(next>bytes.length||(n&1&&bytes[end]!==0))return false;
   if(type==='VP8X'){
    if(p!==12||n!==10||(bytes[s]&~0x30)!==0||bytes[s+1]||bytes[s+2]||bytes[s+3])return false;
    canvas={w:1+u24(s+4),h:1+u24(s+7),alpha:!!(bytes[s]&0x10),icc:!!(bytes[s]&0x20)};
    if(!bounded(canvas.w,canvas.h))return false;
   }else if(type==='ICCP'){
    // Chromium canvas exports a bounded RGB ICC color profile, even for sRGB.
    // Accept it only once, before alpha/image, with a consistent ICC header.
    if(!canvas?.icc||icc||alpha||n<132||n>16384||d.getUint32(s,false)!==n||raw.slice(s+16,s+20)!=='RGB '||raw.slice(s+36,s+40)!=='acsp')return false;
    icc=true;
   }else if(type==='ALPH'){
    if(!canvas?.alpha||alpha||n<2)return false;
    alpha=true;
   }else if(type==='VP8 '){
    if(n<10||(bytes[s]&1)||bytes[s+3]!==0x9d||bytes[s+4]!==0x01||bytes[s+5]!==0x2a)return false;
    image={w:d.getUint16(s+6,true)&0x3fff,h:d.getUint16(s+8,true)&0x3fff};
    if(canvas&&canvas.alpha!==alpha)return false;
   }else if(type==='VP8L'){
    if(alpha||n<5||bytes[s]!==0x2f)return false;
    const bits=d.getUint32(s+1,true);
    if(bits>>>29)return false;
    image={w:1+(bits&0x3fff),h:1+((bits>>>14)&0x3fff)};
    if(canvas&&canvas.alpha!==!!(bits&0x10000000))return false;
   }else return false;
   p=next;
  }
  return !!image&&bounded(image.w,image.h)&&(!canvas||(canvas.w===image.w&&canvas.h===image.h&&canvas.icc===icc));
 }catch{return false;}
}
