// Run precisely the originally approved Coser mock suite, substituting only its candidate loader.
// Source never written or logged; only the pinned candidate hash and fixture result labels leave the runner.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
let step='INPUT';
const hash=s=>createHash('sha256').update(s).digest('hex');
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
try{
 const [testPath,activePath,combinedPath,expectedCombinedHash]=process.argv.slice(2);
 assert.ok(testPath&&activePath&&combinedPath&&/^[0-9a-f]{64}$/.test(expectedCombinedHash||''));
 const test=fs.readFileSync(testPath,'utf8'),active=fs.readFileSync(activePath,'utf8'),combined=fs.readFileSync(combinedPath,'utf8');
 step='PINS';assert.equal(blob(test),'ab03c842c8ea022d69a32bbcda6a3ae6fa16def7');assert.equal(hash(active),'0e88caab6f1885d4791e5084048d6d1bbdc4aff45a5f1f81a79d2c83acc63c9e');assert.equal(hash(combined),expectedCombinedHash);
 step='LOADER_SUBSTITUTION';
 const imp="import {overlayCoserEmail,COSER_MAIL_ACTIVE_SHA as ACTIVE_SHA} from './coser-mail-overlay.mjs';";
 const loader="const patched=overlayCoserEmail(original,readFileSync(new URL('./coser-mail-handlers.js',import.meta.url),'utf8'));";
 const args="const [,,activePath]=process.argv;";
 for(const a of [imp,loader,args])assert.equal(test.split(a).length,2);
 let transformed=test.replace(imp,'const ACTIVE_SHA="0e88caab6f1885d4791e5084048d6d1bbdc4aff45a5f1f81a79d2c83acc63c9e";').replace(args,'const activePath='+JSON.stringify(activePath)+';').replace(loader,'const patched=readFileSync('+JSON.stringify(combinedPath)+',"utf8");');
 step='COSER_MOCK';await import('data:text/javascript;base64,'+Buffer.from(transformed).toString('base64'));
 console.log('PASS combined Coser fixture preserved original suite');
}catch{console.error('COMBINED_COSER_SMOKE_REJECTED:'+step);process.exitCode=1;}
