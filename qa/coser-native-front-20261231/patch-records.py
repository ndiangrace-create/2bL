from pathlib import Path
from subprocess import check_output
here=Path(__file__).parent
src=here/'index.pinned.html'
assert check_output(['git','hash-object',str(src)],text=True).strip()=='865729a055b256414083e5a36bfbbcc2d5e1dd19'
s=src.read_text()
def swap(a,b):
 global s
 assert s.count(a)==1,(s.count(a),a[:160])
 s=s.replace(a,b)
swap('      <div id="myRegsList" class="m-record-list"></div>','      <section id="coserMyRecords" hidden aria-label="幻日祭報名紀錄" style="margin:0 16px 12px"></section>\n      <div id="myRegsList" class="m-record-list"></div>')
swap("function memberClearToken(){\n  memberSaveToken('');\n}","function memberClearToken(){\n  memberSaveToken('');\n  window.clearCoserMemberRecords?.();\n}")
swap("  const ph=String(phone||memberSafePhone(owner)||'').trim();\n  const current=()=>requestId===ST.__regsRequestId;","  const ph=String(phone||memberSafePhone(owner)||'').trim();\n  const current=()=>requestId===ST.__regsRequestId;\n  ST.__regsLoadedRequest=0;\n  window.clearCoserMemberRecords?.();")
swap("  if(el)el.innerHTML='<div style=\"color:#777;font-size:16px;text-align:center;padding:22px\">報名紀錄載入中…</div>';\n  try{","  if(el)el.innerHTML='<div style=\"color:#777;font-size:16px;text-align:center;padding:22px\">報名紀錄載入中…</div>';\n  if(token)void window.refreshCoserMemberRecords?.({requestId,token,owner});\n  try{")
swap("    ST.regs=regs;\n    renderMyRegs(regs);","    ST.regs=regs;\n    ST.__regsLoadedRequest=requestId;\n    renderMyRegs(regs);")
swap("function openCoserPaymentRecord(){\n return openSession('SES_46f5567c897d42a181d6',{retry:true});\n}","function openCoserPaymentRecord(){\n const token=memberSafeToken(),owner=String(getMemberEmail()||'').trim().toLowerCase();\n if(!token){memberShowLogin();return;}\n const target=$('coserMyRecords');\n if(target&&!target.hidden){target.scrollIntoView({block:'start',behavior:'smooth'});return;}\n return window.refreshCoserMemberRecords?.({requestId:ST.__regsRequestId,token,owner,focus:true});\n}")
swap("    el.innerHTML='<div style=\"background:#fff;border:1px solid #dfead8;border-radius:22px;padding:24px 18px;text-align:center;color:#777;font-size:16px;line-height:1.8;margin:0 16px\">目前沒有報名紀錄。<br>若剛完成報名，請稍候幾秒後再點一次「我的紀錄」。</div>';","    el.innerHTML=ST.__coserRecordCount>0?'':'<div style=\"background:#fff;border:1px solid #dfead8;border-radius:22px;padding:24px 18px;text-align:center;color:#777;font-size:16px;line-height:1.8;margin:0 16px\">目前沒有一般活動或攤商報名紀錄。<br>若剛完成報名，請稍候幾秒後再點一次「我的紀錄」。</div>';")
swap("  for(const r of (ST.regs||[])){\n    const g = bundleGroupOf(r);","  for(const r of (ST.regs||[])){\n    if(isCoserNativePaymentRecord(r)&&ST.__coserNativeKeys?.has(String(r.id).toLowerCase()))continue;\n    const g = bundleGroupOf(r);")
swap(" root.querySelector('[data-coser-native]').coserAgreementPresentation=presentation;\n}"," root.querySelector('[data-coser-native]').coserAgreementPresentation=presentation;\n const recordButton=document.createElement('button');recordButton.type='button';recordButton.className='btn';recordButton.textContent='已報名？前往我的紀錄及繳費';recordButton.addEventListener('click',()=>{closeRegFormModal({force:true});goMemberPage();});root.querySelector('[data-coser-native]').append(recordButton);\n}")
swap(" window.mountCoserExperienceInSession=async function(s,root,flow){",''' // The private member-record projection is independent of public registration gates.
 // Never add these special receipts to ST.regs: ordinary stalls/pay-cart stay unchanged.
 let coserMemberReadGeneration=0;
 window.clearCoserMemberRecords=function(){
  coserMemberReadGeneration++;
  ST.__coserNativeKeys=new Set();ST.__coserRecordCount=0;
  const host=document.getElementById('coserMyRecords');if(host){host.replaceChildren();host.hidden=true;}
 };
 window.refreshCoserMemberRecords=async function({requestId,token,owner,focus=false}={}){
  const host=document.getElementById('coserMyRecords');
  if(TENANT_ID!=='tuibile'||!host||!token||!owner)return;
  const generation=++coserMemberReadGeneration;
  const current=()=>generation===coserMemberReadGeneration&&requestId===ST.__regsRequestId&&token===memberSafeToken()&&owner===String(getMemberEmail()||'').trim().toLowerCase();
  const request=async(action,data)=>{
   if(!current())return {ok:false,code:'login-required'};
   const endpoint=new URL(API_BASE);endpoint.searchParams.set('action',action);
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant:'tuibile',sessionId:coserSessionId,memberToken:token,...data}),cache:'no-store'});
   return response.json();
  };
  const retry=()=>{
   if(!current())return;
   host.hidden=false;host.replaceChildren();
   const p=document.createElement('p');p.textContent='幻日祭報名紀錄暫時無法載入。原有一般活動紀錄不受影響，不需要重複報名。';
   const b=document.createElement('button');b.type='button';b.className='btn';b.textContent='重新載入幻日祭紀錄';b.addEventListener('click',()=>void window.refreshCoserMemberRecords({requestId,token,owner,focus:true}));
   host.append(p,b);
  };
  host.replaceChildren();host.hidden=true;
  let mine;try{mine=await request('coserMine',{});}catch{retry();return;}
  if(!current())return;
  if(!Array.isArray(mine?.entries)){retry();return;}
  const statuses={pending:'審核中',supplement:'待補件',needs_files:'待補件',accepted:'已錄取',waitlisted:'備取',rejected:'未錄取',cancelled:'已取消'};
  const labels={solo:'Coser 全國大賽｜單人組',duo:'Coser 全國大賽｜雙人組',talent:'Coser 達人秀',debut:'Coser 亮相秀',photographer:'官方攝影師'};
  const entries=[],seen=new Set();
  for(const row of mine.entries){
   if(!Object.hasOwn(labels,row?.kind)||!Object.hasOwn(statuses,row?.status)||typeof row.receipt!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.receipt))continue;
   const key=row.receipt.toLowerCase()+':'+row.kind;if(seen.has(key))continue;seen.add(key);entries.push(row);
  }
  ST.__coserNativeKeys=new Set(entries.filter(e=>['solo','duo'].includes(e.kind)).map(e=>'reg-coser-'+e.receipt.replaceAll('-','').toLowerCase()+'-'+e.kind));
  ST.__coserRecordCount=entries.length;
  if(ST.__regsLoadedRequest===requestId)renderMyRegs(ST.regs);
  if(!entries.length){host.hidden=true;return;}
  const title=document.createElement('h2');title.style.fontSize='18px';title.textContent='幻日祭｜我的報名紀錄';host.append(title);host.hidden=false;
  const api={contestPayment:(mode,x)=>request(mode==='report'?'coserPaymentReport':'coserPaymentRead',x)};
  for(const row of entries){
   if(!current())return;
   const card=document.createElement('article');card.setAttribute('data-coser-member-card','');card.dataset.coserKind=row.kind;card.dataset.coserReceipt=row.receipt;
   card.style.cssText='background:white;border:1px solid #dfead8;border-radius:14px;margin:0 0 10px;padding:12px;overflow-wrap:anywhere';
   const h=document.createElement('h3');h.textContent=labels[row.kind];card.append(h);
   const st=document.createElement('p');st.textContent='報名狀態：'+statuses[row.status];card.append(st);
   const receipt=document.createElement('small');receipt.textContent='收件編號：'+row.receipt;card.append(receipt);
   if(['solo','duo'].includes(row.kind)&&!['rejected','cancelled'].includes(row.status)){
    const payment=document.createElement('div');card.append(payment);
    await appendContestPayments(payment,api,{[row.kind]:row});
    if(!current())return;
    payment.querySelector('h2')?.remove();
    const summary=payment.querySelector('summary');if(summary)summary.textContent='查看繳費狀態';
   }else{
    const note=document.createElement('p');note.textContent=['solo','duo'].includes(row.kind)?'此報名狀態不開放付款。':'此項目無參賽費，請依主辦通知安排。';card.append(note);
   }
   host.append(card);
  }
  if(focus&&current())host.scrollIntoView({block:'start',behavior:'smooth'});
 };
 window.mountCoserExperienceInSession=async function(s,root,flow){''')
(here/'index.candidate.html').write_text(s)
