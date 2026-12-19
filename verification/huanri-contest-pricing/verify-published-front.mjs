import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const pairs=['index.html','admin.html','coser-staff-ui.mjs','coser-export.mjs'];
const digest=x=>createHash('sha256').update(x).digest('hex');
const expected=Object.fromEntries(pairs.map(name=>[name,digest(readFileSync(name))]));
const marks=['contestPricing','coserPaymentReport','Coser','coser-staff-ui.mjs?todo=huanri-pricing'];
const index=readFileSync('index.html','utf8'),admin=readFileSync('admin.html','utf8');
assert(index.includes('competitionPricing')&&index.includes(marks[1])&&index.includes(marks[2]));
assert(admin.includes(marks[3]));
for(let tries=0;tries<12;tries++){
 const verified=await Promise.all(pairs.map(async file=>{
  const read=async(name,bust)=>{
   const r=await fetch('https://2b-love.com/'+name+(bust?'?huanri-release='+Date.now():''),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!r.ok)return null;
   return digest(Buffer.from(await r.arrayBuffer()));
  };
  try{const seen=await read(file,true),common=await read(file,false);
   return {file,exact:seen===expected[file],normalUrlExact:common===expected[file],sha256:expected[file]};}
  catch{return {file,exact:false,normalUrlExact:false};}
 }));
 console.log(JSON.stringify(verified));
 if(verified.every(x=>x.exact&&x.normalUrlExact)){
  const r=await fetch('https://2b-love.com/',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  assert(r.ok&&digest(Buffer.from(await r.arrayBuffer()))===expected['index.html'],'Homepage still points to an older file');
  const u='https://2bl-v7.ndiangrace.workers.dev/?action=coserSettings&tenant=tuibile&sessionId=SES_46f5567c897d42a181d6';
  const result=await fetch(u,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});assert(result.ok);
  const d=await result.json();assert(d.readiness?.receive===true&&d.competitionPricing?.active!==true&&d.solo?.open!==true);
  console.log(JSON.stringify({allFourLive:true,homepageVerified:true,oldIntakePreserved:true,feesStillOff:true,writes:0}));
  process.exit(0);
 }
 if(tries<11)await new Promise(r=>setTimeout(r,5000));
}
throw Error('Front publishing not ready; do not switch contest prices');
