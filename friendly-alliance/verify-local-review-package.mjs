// Detect incomplete, mixed-version or accidentally edited review archives.
// This is an integrity check, not a digital signature or deployment authorization.
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
const [mode,rootArg,...extra]=process.argv.slice(2);
if(!['write','verify'].includes(mode)||!rootArg||extra.length){
 console.error('Usage: node verify-local-review-package.mjs write|verify <archive root>');process.exit(2);
}
const root=resolve(rootArg),manifest=join(root,'REVIEW-SHA256.json');
const roots=['worker.js','friendly-alliance','reviewed-main','reviewed-integrated-main','REVIEW-BUNDLE.txt','START-HERE.txt'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function inventory(){
 const rows=[];
 function walk(relative){
  const path=join(root,relative),stat=lstatSync(path);
  if(stat.isSymbolicLink())throw new Error('不允許符號連結: '+relative);
  if(stat.isDirectory())for(const name of readdirSync(path).sort())walk(relative+'/'+name);
  else if(stat.isFile())rows.push({path:relative,bytes:stat.size,sha256:sha(readFileSync(path))});
  else throw new Error('不允許特殊檔案: '+relative);
 }
 for(const name of roots)walk(name);
 return {version:1,files:rows};
}
try{
 const actual=JSON.stringify(inventory(),null,2)+'\n';
 if(mode==='write')writeFileSync(manifest,actual,{flag:'wx'});
 else{
  if(!lstatSync(manifest).isFile())throw new Error('缺少一般檔案格式的驗收清單');
  if(readFileSync(manifest,'utf8')!==actual)throw new Error('檔案內容或清單不符，請重新下載同一份完整驗收包');
 }
 console.log('2BL 隔離驗收包完整性核對成功 (SHA256 '+sha(actual)+')');
}catch(error){
 console.error('2BL 隔離驗收包完整性核對失敗：'+error.message);process.exitCode=1;
}
