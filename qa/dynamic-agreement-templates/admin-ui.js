let __dynamicTemplateRead=0;
async function openAgreementSettings(){
 const generation=++__dynamicTemplateRead;
 openPanel('合約管理','新增可重複套用的合約；既有版本與已簽文件保留。','<div class="loading">合約載入中…</div>');
 const panel=$('panelBody');
 const active=()=>generation===__dynamicTemplateRead&&$('panel').classList.contains('show')&&$('panelTitle').textContent==='合約管理';
 try{
  const rows=await api({action:'getAgreementTemplate'});
  if(!active())return;
  if(!Array.isArray(rows))throw Error('合約清單格式不符');
  const enabled=rows.some(r=>r.dynamicTemplates===true);
  panel.replaceChildren();
  const el=(tag,t,attrs={})=>{const n=document.createElement(tag);if(t!=null)n.textContent=t;for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;};
  const note=el('p',enabled?'編輯既有合約時，另存新版本；不覆寫已套用或已簽署的舊版本。':'目前伺服器尚未啟用新增功能；既有合約僅供查看。');
  panel.append(note);
  const editor=el('section',null,{class:'card'}),list=el('section',null,{'aria-label':'現有合約'}),status=el('p','',{role:'status'});
  const create=el('button','＋ 新增合約',{type:'button',class:'btn'});create.disabled=!enabled;
  panel.append(create,status,editor,list);
  let submitting=false;
  function displayEditor(base){
   if(submitting||!enabled)return;
   editor.replaceChildren(el('h3',base?'另存新版本':'新增合約'));
   const form=el('form'),fields={};
   for(const [key,label,max,current] of [
    ['label','合約名稱',100,base?.label],['title','合約標題',200,base?.title],['version','唯一版本',100,''],['content','完整合約正文',100000,base?.content]]){
     const l=el('label',label),field=el(key==='content'?'textarea':'input',null,{required:'required',maxlength:max, name:key});field.value=current||'';if(key==='content')field.rows=12;field.style.cssText='width:100%;box-sizing:border-box;display:block;margin-bottom:12px';l.append(field);form.append(l);fields[key]=field;
   }
   const save=el('button','儲存為新合約',{type:'submit',class:'btn'});form.append(save);editor.append(form);
   form.addEventListener('submit',async e=>{
     e.preventDefault();if(submitting||!active()||!form.reportValidity())return;
     const data=Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,k==='content'?f.value:f.value.trim()]));
     if(Object.values(data).some(v=>!v.trim())){status.textContent='請完整填寫名稱、標題、唯一版本及正文。';return;}
     if(rows.some(r=>String(r.version||'').trim()===data.version)){status.textContent='版本已存在，請輸入新的版本；既有合約未更動。';return;}
     submitting=true;save.disabled=create.disabled=true;status.textContent='正在儲存新合約…';
     try{
      const result=await apiPost({action:'createAgreementTemplate',...data});
      if(!active())return;
      if(result?.ok!==true||!Number.isSafeInteger(Number(result.slot_no))||Number(result.slot_no)<=3)throw Error('未收到新增合約的確認');
      const latest=await api({action:'getAgreementTemplate'});
      if(!active())return;
      if(!Array.isArray(latest)||!latest.some(r=>Number(r.slot_no)===Number(result.slot_no)&&r.version===data.version&&r.content===data.content&&r.title===data.title&&r.label===data.label))throw Error('尚未讀回新合約，請先重新開啟合約管理核對。');
      status.textContent='新增成功。請返回場次設定，重新開啟後選用新版本。';save.disabled=true;editor.replaceChildren();create.disabled=false;
      // Update local list; preserve prior cards and do not refresh unrelated settings or session fields.
      rows.splice(0,rows.length,...latest);renderList();
     }catch(e){if(active())status.textContent='未能確認新增：'+String(e.message||'請先重新開啟再核對');}
     finally{submitting=false;create.disabled=!enabled;if(save.isConnected)save.disabled=false;}
   });
   fields.label.focus();
  }
  function renderList(){
   list.replaceChildren(el('h3','現有合約'));
   for(const row of rows){
    if(!String(row.content||'').trim())continue;
    const card=el('article',null,{class:'card'});card.append(el('h4',String(row.label||row.title||'合約')),el('p','編號 '+String(row.slot_no)+'｜版本 '+String(row.version||'未指定')),el('p',String(row.title||'')));
    const body=el('details');body.append(el('summary','查看完整正文'),el('pre',String(row.content||'')));body.lastChild.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';card.append(body);
    const copy=el('button','編輯為新版本',{type:'button',class:'btn secondary small'});copy.disabled=!enabled;copy.addEventListener('click',()=>displayEditor(row));card.append(copy);list.append(card);
   }
  }
  create.addEventListener('click',()=>displayEditor(null));renderList();
 }catch(e){if(active())panel.textContent='合約載入失敗：'+String(e.message||'請重試');}
}

