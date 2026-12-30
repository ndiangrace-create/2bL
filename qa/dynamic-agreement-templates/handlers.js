async function hGetAgreementTemplate(env,p){
 const TENANT=p&&p._tenantId;
 if(!await verifyStaff(env,p.email,p.token,TENANT,'sessions'))return jsonErr('無權限',403);
 const rows=await dbGet(env,'tenant_agreement_templates',`tenant_id=eq.${TENANT}&select=*&order=created_at.asc`);
 const map=new Map(),legacy=[];
 for(const r of rows){const slot=Number(r.slot_no);if(Number.isSafeInteger(slot)&&slot>0&&!map.has(slot))map.set(slot,{...r,persisted:true});else legacy.push(r);}
 // Preserve original virtual slots for old unnumbered rows, never allocate over them.
 for(const r of legacy){const slot=[1,2,3].find(n=>!map.has(n));if(slot)map.set(slot,{...r,persisted:false});}
 for(const slot of [1,2,3])if(!map.has(slot))map.set(slot,{});
 return jsonOk([...map].sort((a,b)=>a[0]-b[0]).map(([slot,r])=>({slot_no:slot,label:r.label||'範本'+slot,title:r.title||'',content:r.content||'',version:r.version||'',persisted:r.persisted===true,dynamicTemplates:env.AGREEMENT_TEMPLATE_V2_ENABLED==='true'})));
}
async function hCreateAgreementTemplate(env,b){
 const TENANT=b&&b._tenantId;
 if(!await verifyStaff(env,b.email,b.token,TENANT,'superadmin'))return jsonErr('無權限',403);
 if(env.AGREEMENT_TEMPLATE_V2_ENABLED!=='true')return jsonErr('新增合約尚未啟用',503);
 const fields={};
 for(const [k,max] of Object.entries({label:100,title:200,version:100,content:100000})){
   if(typeof b[k]!=='string'||!b[k].trim()||b[k].length>max)return jsonErr('合約欄位無效：'+k,400);
   fields[k]=k==='content'?b[k]:b[k].trim();
 }
 try{
   const result=await dbRpc(env,'create_agreement_template_v2',{p_tenant:TENANT,p_id:genId('AGT'),p_label:fields.label,p_title:fields.title,p_version:fields.version,p_content:fields.content});
   if(result?.ok!==true||!Number.isSafeInteger(result.slot_no)||result.slot_no<=3)return jsonErr('新增尚未確認，請重新載入合約清單',503);
   return jsonOk(result);
 }catch(e){return jsonErr('未能新增合約，請確認版本未使用或重新整理。',409);}
}

