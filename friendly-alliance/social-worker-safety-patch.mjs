// Offline candidate only. Never overwrite worker.js or deploy automatically.
import {createHash} from 'node:crypto';
export const BASE_BLOB='8e7d23a56a3a33f51d929d5e09b7bb236ca551a3';
export function blobSha(s){const b=Buffer.from(s,'utf8');return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');}
const retryStart='async function hSocialRetryPost(env,b) {';
const retryEnd='\nfunction socialBase64Url(bytes)';
export const retryReplacement=`async function hSocialRetryPost(env,b) {
  const row=await socialOwnedPost(env,b,b.postId);if(!row)return jsonErr('找不到貼文或沒有權限');
  if(row.status!=='failed')return jsonErr('只有發布失敗的貼文可以重新發布');
  // Preserve attempts: historical failed rows may predate safe remote-outcome tracking.
  let attempts;
  try{attempts=await dbGet(env,'social_publish_attempts',\`tenant_id=eq.\${SOCIAL_TENANT_ID}&post_id=eq.\${encodeURIComponent(row.id)}&select=platform,status,remote_id\`);}catch{return jsonErr('無法核對發布紀錄，暫不可重試');}
  if(!Array.isArray(attempts)||attempts.some(a=>a.status!=='published'||!a.remote_id))return jsonErr('已有發布嘗試需人工核對，不可直接重試');
  const wanted=socialStringArray(row.platforms,['facebook','instagram','threads']);
  if(!wanted.length||wanted.every(p=>attempts.some(a=>a.platform===p&&a.status==='published')))return jsonErr('無待發布平台，請核對貼文狀態');
  // Existing retry cannot alter schedule after alliance approval. The integrated
  // alliance approval transaction must replace this endpoint before enabling alliance posts.
  const updated=await dbUpdateReturning(env,'social_posts',\`tenant_id=eq.\${SOCIAL_TENANT_ID}&id=eq.\${encodeURIComponent(row.id)}&status=eq.failed\`,{status:'scheduled',scheduled_at:nowIso(),last_error:null,updated_at:nowIso()});
  if(!Array.isArray(updated)||updated.length!==1)return jsonErr('貼文狀態已改變，未重複加入發布');
  return jsonOk({ok:true});
}`;
const fbOld="try{out=await publish(ready.length>0);}catch(e){if(!ready.length)throw e;out=await publish(false);mentionResult={state:'unavailable',items:ready.map(x=>({...x,state:'unavailable',message:'Meta 拒絕粉專標註，貼文已改為不標註正常發布'}))};}";
const igOld="try{container=await createContainer(ready.length>0);}catch(e){if(!ready.length)throw e;container=await createContainer(false);mentionResult={state:'unavailable',items:ready.map(x=>({...x,state:'unavailable',message:'Instagram 拒絕帳號標註，貼文已改為不標註正常發布'}))};}";
const remoteOld="{status:'failed',error_message:socialText(e.message,1000),completed_at:nowIso(),updated_at:nowIso()}).catch(()=>{});return{ok:false,error:e.message};";
const remoteNew="{status:'unknown',error_message:'遠端發布結果待人工確認，禁止自動重試',completed_at:nowIso(),updated_at:nowIso()}).catch(()=>{});return{ok:false,error:'遠端發布結果待人工確認，請勿重試'};";
function once(s,old,replacement){if(s.split(old).length!==2)throw new Error('Missing or ambiguous anchor');return s.replace(old,()=>replacement);}
export function patchVerifiedWorker(s){
  if(blobSha(s)!==BASE_BLOB)throw new Error('Worker baseline mismatch; inspect latest source');
  const start=s.indexOf(retryStart),end=s.indexOf(retryEnd,start);
  if(start<0||end<0)throw new Error('Missing retry anchor');
  s=once(s,s.slice(start,end),retryReplacement);
  s=once(s,fbOld,'out=await publish(ready.length>0);');
  s=once(s,igOld,'container=await createContainer(ready.length>0);');
  s=once(s,remoteOld,remoteNew);
  s=once(s,"const row=rows[0];if(row.status==='published'||row.status==='processing'||row.status==='unknown')return null;const claimed=await dbUpdateReturning(env,'social_publish_attempts',`tenant_id=eq.${SOCIAL_TENANT_ID}&id=eq.${encodeURIComponent(row.id)}&status=eq.failed`,{status:'processing',attempt_count:Number(row.attempt_count||1)+1,error_message:null,started_at:nowIso(),completed_at:null,updated_at:nowIso()});return claimed[0]||null;","/* Historical attempts are immutable until explicit reconciliation. */return null;");
  s=once(s,"old&&old.status==='published'?{ok:true,remoteId:old.remote_id,skipped:true}","old&&old.status==='published'&&old.remote_id?{ok:true,remoteId:old.remote_id,skipped:true}");
  return s;
}
