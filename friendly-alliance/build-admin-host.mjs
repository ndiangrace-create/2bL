import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const reviewedAdminSha='b73251dbd8dcdadc0d6606d398709831005b38fd95f161e7b52edbb6c2abf4a3';
function once(s,anchor,changed){
  if(s.split(anchor).length!==2)throw new Error('Reviewed admin anchor must be unique');
  return s.replace(anchor,()=>changed);
}
export function buildAdminHost(source){
  if(createHash('sha256').update(source).digest('hex')!==reviewedAdminSha)throw new Error('Admin source differs from reviewed production baseline');
  const hook='function applyAdminAuthorizationUI(){';
  const extension=`let friendlyOwnerDialog=null, friendlyOwnerOpening=false;
function getFriendlyOwnerSession(){
  const scope=AdminState.authorization;
  const owner=scope?.role==='organizer_owner'&&scope.scopeType==='all';
  const platform=scope?.role==='platform_super_admin'&&scope.scopeType==='platform'&&scope.capabilities?.canPlatform===true;
  const valid=location.origin==='https://2b-love.com' && activeTenant()==='tuibile' &&
    (owner||platform) && scope.allowedSessionIds===null && AdminState.role===scope.role &&
    !!AdminState.email && AdminState.token.split('.').length===3;
  return valid?{tenantId:'tuibile',email:AdminState.email,token:AdminState.token}:null;
}
function installFriendlyAllianceTile(){
  const grid=document.querySelector('#page-settings .settings-grid');
  if(!grid)return;
  const valid=!!getFriendlyOwnerSession();
  let tile=grid.querySelector('[data-friendly-alliance]');
  if(!valid){if(tile)tile.hidden=true;if(friendlyOwnerDialog)friendlyOwnerDialog.close();return;}
  if(tile){tile.hidden=false;return;}
  tile=document.createElement('button');tile.type='button';tile.className='settings-tile';tile.dataset.friendlyAlliance='true';
  tile.innerHTML='<div class="ico" aria-hidden="true">＋</div><b>友善店家聯盟</b><span>審核、匯入與地圖上下架</span>';
  tile.addEventListener('click',async()=>{
    if(!getFriendlyOwnerSession()||friendlyOwnerOpening||friendlyOwnerDialog?.isOpen())return;
    friendlyOwnerOpening=true;
    try{
      const mod=await import('/alliance/admin/admin-host.mjs');
      if(getFriendlyOwnerSession())friendlyOwnerDialog=await mod.openStoreAdminDialog({getSession:getFriendlyOwnerSession});
    }catch{toast('暫時無法開啟友善店家管理');}
    finally{friendlyOwnerOpening=false;}
  });
  grid.append(tile);
}
`;
  const logout='function showAdminLogin(msg){';
  const withHook=once(source,hook,extension+hook+'\n  installFriendlyAllianceTile();');
  const withLogout=once(withHook,logout,logout+'\n  if(friendlyOwnerDialog)friendlyOwnerDialog.close();');
  return once(withLogout,"const ADMIN_BUILD = '20260905-session-date-range-14';","const ADMIN_BUILD = '20261213-friendly-alliance-owner-candidate-2';");
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  const [,,input,output]=process.argv;
  if(!input||!output)throw new Error('Supply reviewed admin.html and isolated output');
  await writeFile(output,buildAdminHost(await readFile(input,'utf8')),{flag:'wx',mode:0o600});
}
