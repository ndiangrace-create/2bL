from pathlib import Path
p=Path(__file__).resolve().parent
s=(p.parent/'admin.html').read_text()
old='''          +'<button type="button" class="btn small download-btn" onclick="downloadSessionExcel(\\\''+attr(sid)+'\\\')">下載</button>' '''
# exact search using source line to avoid replacing other download controls
lines=s.splitlines(True); hit=[i for i,x in enumerate(lines) if 'onclick="downloadSessionExcel(' in x and '下載</button>' in x and x.lstrip().startswith("+'<button")]
assert len(hit)==1,hit
i=hit[0]
lines.insert(i+1, '''          +(window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED===true?'<button type="button" class="btn secondary small" data-rb-roster="'+attr(sid)+'">列印簽到表</button><button type="button" class="btn secondary small" data-rb-signed="'+attr(sid)+'">列印／下載已簽合約</button>':'')\n''')
s=''.join(lines)
# Make small isolated module namespace and avoid duplicate helper name declarations by wrapping each submodule.
def bundle(fn, exports):
 t=(p/fn).read_text()
 t='\n'.join(l for l in t.splitlines() if not l.startswith('import '))
 return t.replace('export const ','const ').replace('export function ','function ').replace('export async function ','async function ')+'\nreturn {'+','.join(exports)+'};'
script='''<script id="rbAgreementAdminCandidate">
(function(){
  // Feature stays disabled by default. Backend must explicitly authorize readiness per request.
  const roster=(()=>{'''+bundle('onsite-roster-print.mjs',['loadOnsiteRoster'])+'''})();
  const signed=(()=>{'''+bundle('compact-contract-print.mjs',['loadSignedBatch'])+'''})();
  const tools=(()=>{const {loadOnsiteRoster}=roster;const {loadSignedBatch}=signed;'''+bundle('admin-agreement-tools.mjs',['createAdminAgreementActions'])+'''})();
  let actions;
  function getActions(){
    if(!actions)actions=tools.createAdminAgreementActions({
      api:(action,payload)=>apiPost({action,...payload}),
      getTenant:()=>activeTenant(),
      getSession:id=>{const s=sessionById(id);return s?{...s,name:sessionName(s)}:null},
      getDays:s=>adminSessionDays(s),getDefaultDay:s=>adminDefaultOpsDay(s),
      notify:t=>toast(String(t||'無法列印')),
      openPanel:o=>{openPanel(o.title,o.sub,o.html+'<button id="rbRosterPrint" type="button" class="btn">列印簽到表</button>');const b=document.getElementById('rbRosterPrint');if(b)b.addEventListener('click',()=>o.onPrint());}
    });
    return actions;
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-rb-roster],[data-rb-signed]');
    if(!button||window.RB_AGREEMENT_SIGNING_ADMIN_ENABLED!==true)return;
    event.preventDefault();event.stopPropagation();
    if(button.dataset.rbRoster)getActions().openRoster(button.dataset.rbRoster);
    else if(button.dataset.rbSigned)void getActions().printSigned(button.dataset.rbSigned);
  });
})();
</script>'''
assert s.count('</body>')==1
s=s.replace('</body>',script+'\n</body>')
(p/'admin.signature-candidate.html').write_text(s)
print('candidate bytes',len(s.encode()))
