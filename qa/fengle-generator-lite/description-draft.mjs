// Isolated description draft, no API mutation. Exact four public session descriptions only.
const SCOPE=new Set(["SES_5c1f464a6844423b9bc3","SES_2a3b25f33d1c4419a8c9","SES_283ad4d2f6054181845a","SES_bf847a1e79114d31a87d"]);
export const PREVIOUS="如需靜音型汽油發電機，可事前向主辦申報設備型號及用電需求；須經主辦與場地方審核同意，並完成本場補充規範確認，方可例外使用。未完成上述程序前，仍依共用合約禁止燃油式發電機。";
export const NEXT="如需靜音型汽油發電機，請於本場報名表勾選申請、上傳一張設備照片並同意使用規範；須經主辦單位與場地方雙方審查明確同意後，方可依核准條件使用。申請或報名錄取不代表設備已獲核准；未取得雙方同意前，仍依共用合約禁止燃油式發電機。";
export function prepareGeneratorDescription(session){
 if(!SCOPE.has(session?.id))throw Error('Outside the four-session generator scope');
 const source=String(session.desc??session.description??'');
 if(source.split(PREVIOUS).length!==2)throw Error('Exact old generator sentence missing or repeated; do not overwrite unrelated copy');
 return source.replace(PREVIOUS,NEXT);
}
