function agreementTemplateOptionsHtml(templates,s){
 const currentVersion=String(s.agreementVersion||s.agreement_version||'').trim();
 const currentTitle=String(s.agreementTitle||s.agreement_title||'報名合約／活動細則與攤商規範').trim();
 let html='<option value="current" data-version="'+attr(currentVersion)+'" data-title="'+attr(currentTitle)+'" selected>目前套用｜'+safe(currentVersion||'未指定')+'</option>';
 const rows=Array.isArray(templates)?templates:[];
 for(const t of rows){
  const slot=Number(t.slot_no),version=String(t.version||'').trim(),title=String(t.title||'').trim();
  if(!Number.isSafeInteger(slot)||slot<1||!version||!title||!String(t.content||'').trim()||t.dynamicTemplates!==true||t.persisted!==true)continue;
  if(rows.filter(x=>String(x.version||'').trim()===version).length!==1)continue;
  html+='<option value="template:'+slot+'" data-slot="'+slot+'" data-version="'+attr(version)+'" data-title="'+attr(title)+'">'+safe((t.label||title)+'｜'+version)+'</option>';
 }
 return html;
}

