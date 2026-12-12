import {authorizeFriendlyStoreOwner} from './store-review-api.mjs';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const states=new Set(['pending','discussing','active','paused']);
const sources=new Set(['application','manual','import']);
const bad={ok:false,status:400,error:'請重新確認店家查詢條件'};
const unavailable={ok:false,status:503,error:'暫時無法讀取店家資料'};

export async function readFriendlyStoreAdmin({env,body,loadFreshAdminAuthorization,dbRpc}) {
  const auth=await authorizeFriendlyStoreOwner({env,body,loadFreshAdminAuthorization});
  if(!auth.ok) return auth;
  const state=body.storeStatus??'pending', after=body.after??null, id=body.storeId??null, limit=body.limit??20;
  if(!states.has(state)||!Number.isInteger(limit)||limit<1||limit>50||
     (after!==null&&(typeof after!=='string'||!uuid.test(after)))||
     (id!==null&&(typeof id!=='string'||!uuid.test(id)||after!==null))) return bad;
  try {
    const r=await dbRpc(env,'friendly_store_admin_read',{
      p_tenant:'tuibile',p_actor:auth.staffId,p_status:state,p_after:after,p_limit:id?1:limit+1,p_id:id
    });
    if(id!==null) {
      if(r?.store===null) return {ok:false,status:404,error:'查無此店家'};
      if(r?.store?.id!==id.toLowerCase()||!states.has(r.store.status)||!Number.isInteger(r.store.revision))return unavailable;
      return {ok:true,status:200,store:r.store};
    }
    if(!Array.isArray(r?.rows)||r.rows.length>limit+1) return unavailable;
    let previous=after?.toLowerCase()??'';
    const rows=[];
    for(const row of r.rows) {
      if(typeof row?.id!=='string'||!uuid.test(row.id)||row.id<=previous||row.status!==state||
         !sources.has(row.source)||!Number.isInteger(row.revision)) return unavailable;
      previous=row.id;
      rows.push({id:row.id,name:row.name,city:row.city,source:row.source,status:row.status,
        revision:row.revision,consent:row.consent===true,created_at:row.created_at});
    }
    return {ok:true,status:200,rows:rows.slice(0,limit),nextCursor:rows.length>limit?rows[limit-1].id:null};
  } catch(e){
    return e?.code==='22023'?bad:unavailable;
  }
}
