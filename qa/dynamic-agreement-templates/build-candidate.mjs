import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';
const d=path.dirname(fileURLToPath(import.meta.url)),[target,source,out]=process.argv.slice(2);
if(!source||!out||path.resolve(source)===path.resolve(out))throw Error('distinct source/out required');
let s=fs.readFileSync(source,'utf8');
const hash=createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
function replace(a,b){if(s.split(a).length!==2)throw Error('anchor mismatch '+a.slice(0,80));s=s.replace(a,b);}
function region(a,b,body){const i=s.indexOf(a),j=s.indexOf(b,i);if(i<0||j<i||s.split(a).length!==2||s.split(b).length!==2)throw Error('region mismatch');s=s.slice(0,i)+body+'\n'+s.slice(j);}
if(target==='admin'){
 if(!['e89e5f40a673c6e09b522987969c29d68d148e16','55d0261b4f1596a07989622232d0e5becd177df0','f717737cc9614ca237a6464a76face419897260a','15d665198b91b285efcd578c6f668cf1936f0a83','13a9607e78f5d379c2e450757876d7503b09cacb'].includes(hash))throw Error('Unexpected admin base '+hash);
 region('function agreementTemplateOptionsHtml(', 'function syncAgreementTemplateSelection()',fs.readFileSync(path.join(d,'selector.js'),'utf8'));
 region('async function openAgreementSettings(){','async function saveAgreementTemplate(',fs.readFileSync(path.join(d,'admin-ui.js'),'utf8'));
 replace("    if($('fengleCooperationSettings')&&isFengleCooperationSettings", "    body.preserveAgreementSnapshot=true;const selectedAgreement=$('set_agreementTemplate')?.selectedOptions?.[0];if(selectedAgreement?.dataset.slot)body.agreementTemplateSlot=Number(selectedAgreement.dataset.slot);\n    if($('fengleCooperationSettings')&&isFengleCooperationSettings");
}else if(target==='worker'){
 if(hash!=='8e7d23a56a3a33f51d929d5e09b7bb236ca551a3')throw Error('Unexpected Worker base '+hash);
 region('// getAgreementTemplates（取得所有範本，最多3款，向下相容舊資料）','// saveAgreementTemplate（儲存指定 slot 的範本）',fs.readFileSync(path.join(d,'handlers.js'),'utf8'));
 replace("    case 'saveAgreementTemplate': return hSaveAgreementTemplate(env,b);","    case 'createAgreementTemplate': return hCreateAgreementTemplate(env,b);\n    case 'saveAgreementTemplate': return hSaveAgreementTemplate(env,b);");
 replace("  const slot = Number(b.slot_no) || 1;\n  if (slot < 1 || slot > 3) return jsonErr('slot_no 必須為 1~3');","  if(env.AGREEMENT_TEMPLATE_V2_ENABLED==='true')return jsonErr('合約版本不得覆寫，請重新整理後使用另存新版本',409);\n  const slot=Number(b.slot_no);\n  if(!Number.isSafeInteger(slot)||slot<1||slot>3)return jsonErr('slot_no 必須為 1~3');");
 const i=s.indexOf('async function hUpdateSession('),j=s.indexOf('  await dbUpdate(env,\'sessions\'',i);if(i<0||j<i)throw Error('session update anchor');
 const preservation=`  // The chooser passes stable slot and exact version. Ordinary updates MUST NOT clear agreement content.
  if(env.AGREEMENT_TEMPLATE_V2_ENABLED==='true'||b.preserveAgreementSnapshot===true){
    if(b.agreementTemplateSlot===undefined){
      for(const k of ['agreement_title','agreement_content','agreement_version','agreement_updated_at'])delete patch[k];
    }else{
      const slot=Number(b.agreementTemplateSlot),version=String(b.agreementVersion||'').trim();
      if(!Number.isSafeInteger(slot)||slot<1||!version)return jsonErr('請重新選擇合約');
      const templates=await dbGet(env,'tenant_agreement_templates',\`tenant_id=eq.\${TENANT}&slot_no=eq.\${slot}&select=title,content,version\`);
      if(templates.length!==1||templates[0].version!==version||!String(templates[0].content||'').trim())return jsonErr('所選合約版本已改變，請重新載入設定',409);
      patch.agreement_title=templates[0].title;patch.agreement_content=templates[0].content;patch.agreement_version=templates[0].version;
    }
  }
`;
 s=s.slice(0,j)+preservation+s.slice(j);
 replace("const t = (templates||[]).find(x => String(x.content||'').trim()) || null;",`const storedVersion=String(s.agreement_version??'');
      const storedTitle=String(s.agreement_title??'');
      const explicitSelection=storedVersion!==''||(storedTitle!==''&&storedTitle!=='報名合約／活動細則與攤商規範');
      let t=null;
      if(explicitSelection){
        const matched=(templates||[]).filter(x=>(storedVersion===''||x.version===storedVersion)&&(storedTitle===''||x.title===storedTitle)&&String(x.content||'').trim());
        if(matched.length!==1)return jsonErr('所選合約版本無法核實，請聯繫主辦',409);
        t=matched[0];
      }else{
        t=(templates||[]).find(x=>(x.slot_no==null||(Number(x.slot_no)>=1&&Number(x.slot_no)<=3))&&String(x.content||'').trim())||null;
      }`);
}else throw Error('target admin or worker required');
fs.writeFileSync(out,s,{flag:'wx'});console.log('created isolated candidate from',hash);

