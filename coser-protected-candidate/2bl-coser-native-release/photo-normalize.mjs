// Use the original Worker deployment's build budget and a pinned jpeg-js 0.4.4.
const sizeLimit=2*1024*1024,maxPixels=1400000,maxSide=1600;
export function makeJpegSanitizer(jpeg){
 if(typeof jpeg?.decode!=='function'||typeof jpeg?.encode!=='function')throw Error('Pinned JPEG decoder missing');
 return async (bytes,type)=>{
  if(type!=='image/jpeg'||!(bytes instanceof Uint8Array)||bytes.length<8||bytes.length>sizeLimit
    ||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return null;
  try{
   const decoded=jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,maxResolutionInMP:2,maxMemoryUsageInMB:32,tolerantDecoding:false});
   if(!Number.isSafeInteger(decoded.width)||!Number.isSafeInteger(decoded.height)||decoded.width<1||decoded.height<1||decoded.width>maxSide||decoded.height>maxSide||decoded.width*decoded.height>maxPixels)return null;
   const clean=jpeg.encode(decoded,84).data;
   return clean?.length>=8&&clean.length<=sizeLimit?{bytes:Uint8Array.from(clean),mediaType:'image/jpeg'}:null;
  }catch{return null;}
 };
}
