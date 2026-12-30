from pathlib import Path
from subprocess import check_output
here=Path(__file__).parent
src=here/'index.candidate.html'
assert check_output(['git','hash-object',str(src)],text=True).strip()=='e4ebc347adf77347abbaab2815174cdd41d42ab0'
s=src.read_text()
def swap(a,b):
 global s
 assert s.count(a)==1,(s.count(a),a[:160])
 s=s.replace(a,b)
swap("  /^REG-COSER-[0-9a-f]{32}-(?:solo|duo)$/i.test(String(reg?.id||''));","  /^REG-COSER-[0-9a-f]{32}-(?:solo|duo|talent|debut|photographer)$/i.test(String(reg?.id||''));")
swap("      const group=r.id.endsWith('-solo')?'單人組':'雙人組';","      const kind=String(r.id).split('-').at(-1).toLowerCase();\n      const group={solo:'全國大賽｜單人組',duo:'全國大賽｜雙人組',talent:'Coser 達人秀',debut:'Coser 亮相秀',photographer:'官方攝影師'}[kind];")
swap("<h3>幻日祭 Coser 全國賽｜${group}</h3>","<h3>幻日祭｜${group}</h3>")
swap("      const pill=mReviewPill(r);\n      const amount=regOutstandingAmount(r);","      const pill=mReviewPill(r);\n      const accepted=String(r.status||r.reviewStatus||'')==='已錄取';\n      const contest=kind==='solo'||kind==='duo';\n      const review=String(r.status||r.reviewStatus||'待審核');\n      const amount=accepted&&contest?regOutstandingAmount(r):0;")
swap("<p>${escHtml(pill.text)}${amount>0?'｜待繳 NT$ '+amount.toLocaleString('zh-TW'):''}</p>","<p>${escHtml(review)}${accepted?(contest?'｜'+escHtml(pill.text):'｜無參賽費'):''}${amount>0?'｜待繳 NT$ '+amount.toLocaleString('zh-TW'):''}</p>")
swap("if(x.state==='reported'){line('已回報付款，等主辦核對入帳，請勿重複匯款。');return;}", """if(x.state==='reported'){
      line('已回報付款，等主辦核對入帳，請勿重複匯款。');
      const nativeId='reg-coser-'+ref.receiptId.replaceAll('-','').toLowerCase()+'-'+ref.kind;
      const native=(ST.regs||[]).find(r=>String(r.id||'').toLowerCase()===nativeId);
      const card=String(x.paymentLineCardText||native?.paymentLineCardText||'').trim();
      if(card){const b=document.createElement('button');b.type='button';b.className='btn';b.textContent='複製付款卡片';b.addEventListener('click',()=>copyPaymentCard(card,b));content.append(b);line('請將付款卡片與轉帳截圖一起傳到官方 LINE，供主辦對帳。');}
      else line('若需複製付款卡片，請重新載入我的紀錄確認。');
      return;
    }""")
swap("if(['solo','duo'].includes(row.kind)&&!['rejected','cancelled'].includes(row.status)){","if(['solo','duo'].includes(row.kind)&&row.status==='accepted'){")
swap("note.textContent=['solo','duo'].includes(row.kind)?'此報名狀態不開放付款。':'此項目無參賽費，請依主辦通知安排。';","note.textContent=['solo','duo'].includes(row.kind)?row.status==='pending'?'審核中，錄取後再繳費。':row.status==='supplement'||row.status==='needs_files'?'請先完成補件，錄取後再繳費。':'此報名狀態不開放付款。':'此項目無參賽費，請依主辦通知安排。';")
swap("ST.__coserNativeKeys=new Set(entries.filter(e=>['solo','duo'].includes(e.kind)).map(e=>","ST.__coserNativeKeys=new Set(entries.map(e=>")
swap("const ready=on?.enabled===true&&on.identity===true&&on.receive===true&&on.photoLinks===true;","const ready=on?.enabled===true&&on.identity===true&&on.receive===true&&on.photoLinks===true&&on.nativeRegistration===true;")
swap("if(ready?.enabled!==true||ready?.identity!==true||ready?.photoLinks!==true||ready?.receive!==true)return {ok:false,error:'報名暫未開放，已保留你填的資料'};","if(ready?.enabled!==true||ready?.identity!==true||ready?.photoLinks!==true||ready?.receive!==true||ready?.nativeRegistration!==true)return {ok:false,error:'統一報名系統暫未開放收件，已保留你填的資料'};")
swap("      return api('coserSubmit',{...envelope,memberToken,...input,entries});","""      // New receipt creation uses only the common native-registration action.
      // Never fall back to the retired independent submit route.
      const result=await api('registerCoserEvent',{...envelope,memberToken,...input,entries});
      if(result?.ok===true){
       const records=result.registrations;
       const prefix='reg-coser-'+String(result.receipt||'').replaceAll('-','').toLowerCase()+'-';
       const valid=uuid(result.receipt)&&Array.isArray(records)&&records.length===keys.length&&
        new Set(records.map(r=>r?.kind)).size===keys.length&&records.every(r=>keys.includes(r?.kind)&&String(r.registrationId||'').toLowerCase()===prefix+r.kind);
       if(!valid)return {ok:false,code:'commit-uncertain',error:'收件狀態暫時無法確認，請先到我的紀錄查看；請勿重複填表或更改內容送出'};
      }
      return result;""")
swap("const opened=flags.coserTeamOnce===true&&header?.readiness?.enabled===true&&header?.readiness?.teamOnce===true&&","const opened=flags.coserTeamOnce===true&&header?.readiness?.enabled===true&&header?.readiness?.nativeRegistration===true&&header?.readiness?.teamOnce===true&&")
swap("<button type=\"button\" data-add hidden>查看已報名／加報其他項目</button></div>","<button type=\"button\" data-add hidden>查看已報名／加報其他項目</button><button type=\"button\" data-native-mine hidden>前往我的紀錄</button></div>")
swap(" const add=form.querySelector('[data-add]');"," const add=form.querySelector('[data-add]');\n const mineBtn=form.querySelector('[data-native-mine]');\n mineBtn?.addEventListener('click',()=>{closeRegFormModal({force:true});goMemberPage();});")
swap("if(r?.ok&&r.receipt){clearCoserGuestDraft();sent=true;add.hidden=false;status.textContent=","if(r?.ok&&r.receipt){clearCoserGuestDraft();sent=true;add.hidden=false;mineBtn.hidden=false;status.textContent=")
(here/'index.native-candidate.html').write_text(s)
