import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const [source,out]=process.argv.slice(2);
if(!source||!out||path.resolve(source)===path.resolve(out)) throw Error('Supply distinct input and output.');
let page=fs.readFileSync(source,'utf8');
const blob=createHash('sha1').update('blob '+Buffer.byteLength(page)+'\0').update(page).digest('hex');
if(blob!=='ab1b11267558c1582177becd2a99b4078e685d7b') throw Error('Unexpected base: '+blob+'; rebase and review anchors.');
function replace(before,after){
 const i=page.indexOf(before);
 if(i===-1||page.indexOf(before,i+before.length)!==-1)throw Error('Anchor mismatch: '+before.slice(0,70));
 page=page.slice(0,i)+after+page.slice(i+before.length);
}
replace('查看原報名與付款狀態</button></article>`;', '查看原報名與付款狀態</button>${agreementSigningButton(r)}</article>`;');
replace('let actions=memberReportedPaymentCopyButton(r);','let actions=memberReportedPaymentCopyButton(r)+legs.map(x=>agreementSigningButton(x,u.bundle?\'合約簽署／查看：\'+(x.sessionName||x.sesName||\'場次\'):\'合約簽署／查看\')).join(\'\');');
replace("    document.body.appendChild(d);\n    document.body.style.overflow='hidden';\n  }catch(e){ console.warn('[showRegisterSuccess]',e); }",
 "    document.body.appendChild(d);\n    appendAgreementSigningContinuation(d.firstElementChild,res?.agreementSigning);\n    document.body.style.overflow='hidden';\n  }catch(e){ console.warn('[showRegisterSuccess]',e); }");
replace("function memberLogout(){\n  window.clearCoserGuestDraft", "function memberLogout(){\n  closeMemberAgreementSigning();\n  window.clearCoserGuestDraft");
replace("function memberClearToken(){\n  memberSaveToken('');","function memberClearToken(){\n  closeMemberAgreementSigning();\n  memberSaveToken('');");
replace("function memberSaveToken(token){\n  const value=String(token||'').trim();","function memberSaveToken(token){\n  const value=String(token||'').trim();\n  if(value!==memberSafeToken())closeMemberAgreementSigning();");
replace("join('');}\n   else {const error=typeof r?.error", "join('');for(const slot of Array.isArray(r.agreementSigning)?r.agreementSigning:[])appendAgreementSigningContinuation(status.parentElement,slot);}\n   else {const error=typeof r?.error");
replace(" if(authenticated&&pricing)void appendContestPayments(root,api,existing);"," if(authenticated&&pricing)void appendContestPayments(root,api,existing);\n if(authenticated){const signSection=document.createElement('section');for(const item of Object.values(existing))appendAgreementSigningContinuation(signSection,item?.agreementSigning);if(signSection.childElementCount){const label=document.createElement('h2');label.textContent='我的參加活動合約';signSection.prepend(label);root.prepend(signSection);}}");
const module=fs.readFileSync(path.join(here,'agreement-signing.mjs'),'utf8').replace(/^export function mountAgreementSigning/m,'function mountAgreementSigning');
const adapter=fs.readFileSync(path.join(here,'agreement-signing-adapter.js'),'utf8');
if([module,adapter].some(code=>code.includes('</script>')))throw Error('Script terminator in candidate.');
replace('<head>', '<head>\n<script>\n'+module+'\n'+adapter+'\n</script>');
fs.writeFileSync(out,page,{flag:'wx'});
console.log('Wrote isolated candidate from',blob);

