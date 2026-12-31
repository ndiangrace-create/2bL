import assert from 'node:assert/strict';
import {draftDuoRepresentativeVersion,contractEdits,publicDescriptionEdits} from './contract-version-patch.mjs';
const kinds=['solo','duo','talent','debut','photographer'],title='【幻日祭活動規範合約｜261230-2】\n',body=['前言',...contractEdits.map(([a])=>a),'保留其餘章節'].join('\n\n');
const snapshot=Object.fromEntries(kinds.map(k=>[k,{version:k+'-old',rule:(k==='duo'?publicDescriptionEdits.map(x=>x[0]).join('\n'):'原 '+k)+'\n\n'+title+body,open:true,availableDates:['2027-03-13','2027-03-14']}]));
const prior=JSON.stringify(snapshot),versions=Object.fromEntries(kinds.map(k=>[k,k+'-new']));
const result=draftDuoRepresentativeVersion(snapshot,{newRuleVersions:versions});
assert.equal(JSON.stringify(snapshot),prior);assert.equal(result.oldContract.body,body);assert.equal(result.oldContract.version,'261230-2');assert.equal(result.newContract.version,'261231-1');
assert.ok(result.newContract.body.endsWith('保留其餘章節'));assert.ok(result.newContract.body.includes('不代替隊友本人簽名'));
for(const k of kinds){assert.equal(result.newRules[k].version,versions[k]);assert.ok(result.newRules[k].rule.includes('【幻日祭活動規範合約｜261231-1】\n'));assert.ok(result.newRules[k].rule.endsWith(result.newContract.body));assert.deepEqual(result.newRules[k].availableDates,snapshot[k].availableDates);if(k!=='duo')assert.ok(result.newRules[k].rule.startsWith('原 '+k));}
assert.throws(()=>draftDuoRepresentativeVersion(snapshot,{newRuleVersions:{...versions,duo:'duo-old'}}));
const changed=structuredClone(snapshot);changed.talent.rule+='意外變更';assert.throws(()=>draftDuoRepresentativeVersion(changed,{newRuleVersions:versions}));
assert.ok(result.newRules.duo.rule.includes('隊友不需提供完整生日或另行登入'));assert.ok(!result.newContract.body.includes('填寫兩位選手資料'));assert.ok(!result.newRules.duo.rule.includes('一次填寫兩位選手資料'));
console.log('PASS five exact shared version markers and fresh rule versions, no original mutation; conflict fails closed; only specific clauses and duo public copy changed');
