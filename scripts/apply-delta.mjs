import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here=new URL('.',import.meta.url);
const [source,out]=process.argv.slice(2);
if(!source||!out||path.resolve(source)===path.resolve(out)) throw Error('Use separate source and new output paths.');
const d=JSON.parse(fs.readFileSync(fileURLToPath(new URL('worker-delta.json',here)),'utf8'));
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
if(d.schema!==1||d.target!=='2bl-v7'||!Array.isArray(d.edits)||!d.edits.length) throw Error('Unrecognized delta');
const baseline=fs.readFileSync(source,'utf8');
const canon=baseline.endsWith('\n')?baseline.slice(0,-1):baseline;
if(hash(canon)!==d.baselineSha256) throw Error('Live Worker source differs from approved baseline. No patch applied.');
const lines=canon.split('\n');
let cursor=0; const replacement=[];
for(const [start,end,insertions] of d.edits){
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<cursor||end<start||end>lines.length||!Array.isArray(insertions)||insertions.some(x=>typeof x!=='string'||x.includes('\n')))throw Error('Malformed worker delta.');
 replacement.push(...lines.slice(cursor,start),...insertions);cursor=end;
}
replacement.push(...lines.slice(cursor));
const output=replacement.join('\n');
if(hash(output)!==d.outputSha256)throw Error('Unrecognized patched Worker source; no files written.');
fs.writeFileSync(out,output+(baseline.endsWith('\n')?'\n':''),{flag:'wx',mode:0o600});
console.log('Verified exact baseline and patched hashes; candidate written privately.');
