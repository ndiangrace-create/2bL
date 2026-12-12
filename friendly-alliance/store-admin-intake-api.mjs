import {authorizeFriendlyStoreOwner} from './store-review-api.mjs';
const outcomes=new Set(['added','replayed','duplicate','invalid']);

// This adapter receives only structured rows, not an Excel/CSV upload. Preview
// and parsing should occur in the management UI and must not submit automatically.
export async function addFriendlyStoreRows({env,body,loadFreshAdminAuthorization,dbRpc}) {
  const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!auth.ok) return auth;
  const source=body.source, rows=body.rows;
  if(!['manual','import'].includes(source)||!Array.isArray(rows)||rows.length<1||
     rows.length>(source==='manual'?1:100)||new TextEncoder().encode(JSON.stringify(rows)).length>300000)
    return {ok:false,status:400,error:'名單格式不正確，每批最多 100 筆'};
  try {
    const r=await dbRpc(env,'friendly_add_store_rows',{p_tenant:'tuibile',p_actor:auth.staffId,p_source:source,p_rows:rows});
    if(!Array.isArray(r?.rows)||r.rows.length!==rows.length||
       r.rows.some((x,i)=>x?.row!==i+1||!outcomes.has(x.outcome)))
      return {ok:false,status:503,error:'暫時無法確認收件結果'};
    return {ok:true,status:200,rows:r.rows.map(({row,outcome})=>({row,outcome}))};
  } catch(e){
    if(e?.code==='22023')return {ok:false,status:400,error:'請重新確認名單格式'};
    return {ok:false,status:503,error:'暫時無法儲存名單'};
  }
}
