// Isolated draft only: accepts a saved GET-only snapshot of five public rules.
// Does not write DB, request any API or change existing signed proofs.
const OLD='261230-2', NEXT='261231-1';
const KINDS=['solo','duo','talent','debut','photographer'];
const oldTitle='【幻日祭活動規範合約｜'+OLD+'】\n',newTitle='【幻日祭活動規範合約｜'+NEXT+'】\n';
const edits=[
 ['全國賽單人組由本人報名，雙人組由一位代表填寫兩位選手資料；兩位選手均須知悉及各自確認合約。','全國賽單人組由本人報名；雙人組由一位代表填寫本人、隊友姓名、角色、年齡、電話、電子郵件及共同演出資料；代表須先向隊友說明活動規範與個資告知，取得其同意提供上述資料及代表本組報名。隊友無須另行網路報名。'],
 ['全國大賽選手須本人攜帶證件供核對，雙人組各自確認；不收證件字號或影本。','全國大賽選手須本人攜帶證件供現場核對；雙人組兩位選手均須到場，本人確認規範及親簽簽到，不收證件字號或影本。'],
 ['雙人組每位選手各自確認；現場報到由本人依主辦流程核對及親簽簽到。','雙人組由代表勾選確認已向隊友說明並取得同意提供上述五項資料及代表本組報名，不代替隊友本人簽名。現場報到時，兩位選手各自依主辦流程核對、確認規範及親簽簽到。']
];
const descriptionEdits=[
 ['先組隊，由一位代表一次填寫兩位選手資料、作品／角色、演出名稱及內容，附可檢視的出角照片連結。','先組隊，由一位代表填寫本人資料、隊友姓名、角色、年齡、電話、電子郵件及共同演出作品／角色、演出名稱與內容，附可檢視的出角照片連結；隊友不需提供完整生日或另行登入。'],
 ['送出後待審核；兩位選手皆須參加報到及各自確認合約。','代表於送出前勾選同意活動規範及個資告知，確認已向隊友說明並取得同意提供五項資料及代表本組報名，送出後待審核。兩位選手均須參加現場報到、本人核對及親簽；未滿18歲須取得家長或法定代理人同意。']
];
const exactlyOnce=(s,a,b)=>{if(typeof s!=='string'||s.split(a).length!==2)throw Error('Version source conflict: '+a);return s.replace(a,b);};
export function draftDuoRepresentativeVersion(snapshot,{newRuleVersions}={}){
 const source={};for(const k of KINDS){const item=snapshot?.[k];if(typeof item?.rule!=='string'||!item.rule.includes(oldTitle)||item.rule.split(oldTitle).length!==2||typeof item.version!=='string'||!item.version)throw Error('Missing exact old rule '+k);const [intro,body]=item.rule.split(oldTitle);source[k]={intro,body,version:item.version};}
 const old=source.solo.body;if(!old.trim()||KINDS.some(k=>source[k].body!==old))throw Error('Five existing shared body markers are not identical; do not auto-patch.');
 let newBody=old;for(const [a,b] of edits)newBody=exactlyOnce(newBody,a,b);
 let description=source.duo.intro;for(const [a,b] of descriptionEdits)description=exactlyOnce(description,a,b);
 // Never infer an actual database version. The caller must supply fresh version IDs using the supported revision architecture.
 if(!newRuleVersions||KINDS.some(k=>typeof newRuleVersions[k]!=='string'||newRuleVersions[k]===source[k].version||!newRuleVersions[k]))throw Error('New immutable per-kind rule revisions required for all five.');
 const newRules=Object.fromEntries(KINDS.map(k=>[k,{...snapshot[k],version:newRuleVersions[k],rule:(k==='duo'?description:source[k].intro)+newTitle+newBody}]));
 return {oldContract:Object.freeze({version:OLD,body:old}),newContract:Object.freeze({version:NEXT,body:newBody}),oldRuleVersions:Object.fromEntries(KINDS.map(k=>[k,source[k].version])),newRules};
}
export const contractEdits=Object.freeze(edits.map(x=>Object.freeze(x))),publicDescriptionEdits=Object.freeze(descriptionEdits.map(x=>Object.freeze(x))),oldVersion=OLD,newVersion=NEXT;
