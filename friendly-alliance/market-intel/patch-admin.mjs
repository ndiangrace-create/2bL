import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
// Exact reviewed production baseline; output is a separate candidate, not a deployment.
export const reviewedAdminCommit='a891b462b60335f22b1699e5a1c9ffe6a2bdeb3c';
export const reviewedAdminBlob='d2407b69555d2f71facd4924fc4d22eb1f600d9a';
export function gitBlob(source){return createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');}
function once(s,a,b){if(s.split(a).length!==2)throw Error('Admin anchor mismatch');return s.replace(a,()=>b);}
// Keep the stable default. Opt in explicitly to a reviewed current-main candidate.
export const reviewedIntegratedMain='d2f7e1425161dcfbe5232999040b4aa242c35f04';
export const reviewedAdminBaselines=Object.freeze({
 [reviewedAdminCommit]:reviewedAdminBlob,
 'f1f9fbcca71b5812254ef78b0d5972f85937ad73':'54bcc55a657b8feabe7cc17a0bb05bc45dab030c',
 [reviewedIntegratedMain]:'42ba3a1c4440b1ad5d4d34c97a8af8a12bd782ac'
});
export function patchMarketAdmin(source,{reviewedCommit=reviewedAdminCommit}={}){
 if(!Object.hasOwn(reviewedAdminBaselines,reviewedCommit)||gitBlob(source)!==reviewedAdminBaselines[reviewedCommit])throw Error('Admin source differs from reviewed main');
 const hook='function applyAdminAuthorizationUI(){';
 const extension=`let marketOwnerDialog=null, marketOwnerOpening=false;
function installMarketIntelTile(){
 const grid=document.querySelector('#page-settings .settings-grid');
 if(!grid)return;
 const session=getFriendlyOwnerSession();
 let tile=grid.querySelector('[data-market-intel]');
 if(!session){if(tile)tile.hidden=true;if(marketOwnerDialog)marketOwnerDialog.close();return;}
 if(tile){tile.hidden=false;return;}
 tile=document.createElement('button');tile.type='button';tile.className='settings-tile';tile.dataset.marketIntel='true';
 tile.innerHTML='<div class="ico" aria-hidden="true">＋</div><b>全台市集情報</b><span>Facebook 月串整理、活動審核與地圖上下架</span>';
 tile.addEventListener('click',async()=>{
  if(!getFriendlyOwnerSession()||marketOwnerOpening||marketOwnerDialog?.isOpen())return;
  marketOwnerOpening=true;
  try{
   const mod=await import('/alliance/market-intel/admin-host.mjs?v=20261222-write-close-guard');
   if(getFriendlyOwnerSession())marketOwnerDialog=await mod.openMarketAdminDialog({getSession:getFriendlyOwnerSession,getSessions:async()=>{if(!getFriendlyOwnerSession())return [];const rows=await api({action:'getSessionDashboard'});if(!getFriendlyOwnerSession())return [];return Array.isArray(rows)?rows.map(s=>({id:String(sessionId(s)),name:String(sessionName(s))})):[];}});
  }catch{toast('暫時無法開啟市集情報管理');}
  finally{marketOwnerOpening=false;}
 });
 grid.append(tile);
}
`;
 let next=once(source,hook,extension+hook+'\n  installMarketIntelTile();');
 const login='function showAdminLogin(msg){';
 next=once(next,login,login+'\n  if(marketOwnerDialog)marketOwnerDialog.close();');
 return once(next,"const ADMIN_BUILD = '20261213-friendly-alliance-owner-candidate-2';","const ADMIN_BUILD = '20261216-market-intel-owner-candidate-2';");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,input,output]=process.argv;
 if(!input||!output)throw Error('Provide reviewed admin.html and isolated output');
 await writeFile(output,patchMarketAdmin(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
