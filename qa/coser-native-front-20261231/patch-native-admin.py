from pathlib import Path
from subprocess import check_output
here=Path(__file__).parent
def read(name,sha):
 p=here/name;assert check_output(['git','hash-object',str(p)],text=True).strip()==sha;return p.read_text()
def swap(s,a,b):
 assert s.count(a)==1,(s.count(a),a[:160]);return s.replace(a,b)
s=read('admin.pinned.html','15d665198b91b285efcd578c6f668cf1936f0a83')
s=swap(s,"let todoLoadSequence=0, coserTodoUnavailable=false;","""// The five special registration forms are detail extensions of canonical native rows.
function canonicalCoserTodoId(row){
  const id=String(row?.id||row?.regId||row?.registrationId||row?.registration_id||'');
  const sid=String(row?.sessionId||row?.session_id||row?.sessionID||'');
  return sid===coserOpsSid&&/^REG-COSER-[0-9a-f]{32}-(?:solo|duo|talent|debut|photographer)$/i.test(id)?id.toLowerCase():'';
}
function isPendingCanonicalCoserTodo(row){
  if(!canonicalCoserTodoId(row)||row.todoSource==='coser')return false;
  const status=String(row.reviewStatus||row.review_status||row.status||'');
  const kind=String(row.kind||row.filter||'');
  return ['待審核','待審','報名成功','pending'].includes(status)||kind==='pending';
}
function mergeCanonicalCoserTodos(ordinary,detail){
  const nativePending=new Map(ordinary.filter(isPendingCanonicalCoserTodo).map(row=>[canonicalCoserTodoId(row),row]));
  const matched=new Set();
  const specials=detail.map(row=>{
   const receipt=String(row.receipt||''),kind=String(row.coserKind||'');
   if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(receipt)||!['solo','duo','talent','debut','photographer'].includes(kind))return row;
   const key='reg-coser-'+receipt.replaceAll('-','').toLowerCase()+'-'+kind;
   const native=nativePending.get(key);
   if(!native)return row;
   matched.add(key);
   return {...row,nativeRegistrationId:String(native.id||native.regId||native.registrationId||native.registration_id)};
  });
  // Never offer a second generic approval button while the special detail queue is absent.
  // Accepted payment/report rows remain in the original finance queue.
  return {rows:[...ordinary.filter(row=>!isPendingCanonicalCoserTodo(row)),...specials],missing:nativePending.size>matched.size};
}
function coserReviewNoticeText(notification){
 const status=notification?.status;
 return status==='accepted'?'通知已交由寄送服務。':status==='pending'?'通知待寄送。':status==='rejected'?'通知寄送未成功，請查看通知紀錄。':status==='not-applicable'?'':'通知狀態尚未確認。';
}
let todoLoadSequence=0, coserTodoUnavailable=false;""")
s=swap(s,"    coserTodoUnavailable=!!extra.failed;\n    renderTodoRows([...(Array.isArray(rows)?rows:[]),...extra.rows]);","    const merged=mergeCanonicalCoserTodos(Array.isArray(rows)?rows:[],Array.isArray(extra.rows)?extra.rows:[]);\n    coserTodoUnavailable=!!extra.failed||merged.missing;\n    renderTodoRows(merged.rows);")
s=swap(s,"    await m.saveCoserQueueReview({endpoint:API,session:()=>current,receipt:row.receipt,kind:row.coserKind,status,note:card?.querySelector('textarea')?.value});\n    toast('已更新');","    const result=await m.saveCoserQueueReview({endpoint:API,session:()=>current,receipt:row.receipt,kind:row.coserKind,status,note:card?.querySelector('textarea')?.value});\n    toast('已更新。'+coserReviewNoticeText(result?.notification),5000);")
s=swap(s,"    +'<div class=\"todo-contact-line\">收件編號 '+safe(r.receipt)+'</div>'","    +'<div class=\"todo-contact-line\">收件編號 '+safe(r.receipt)+'</div>'\n    +(r.nativeRegistrationId?'<div class=\"todo-contact-line\">原系統報名編號 '+safe(r.nativeRegistrationId)+'</div>':'')")
(here/'admin.native-candidate.html').write_text(s)
m=read('coser-staff-ui.pinned.mjs','1157fd3de1b894118ce4b39e71ba8ac387d6886c')
m=swap(m,"      await call('coserReview',{...target,expectedStatus:row.status,status:edit.value,note:note.value.trim()});revokePhotos();rows=[];\n      try{await load();notice('此項審核已更新。');}catch","""      const review=await call('coserReview',{...target,expectedStatus:row.status,status:edit.value,note:note.value.trim()});revokePhotos();rows=[];
      const delivery=review?.notification?.status;
      const msg=delivery==='accepted'?'通知已交由寄送服務。':delivery==='pending'?'通知待寄送。':delivery==='rejected'?'通知寄送未成功，請查看通知紀錄。':delivery==='not-applicable'?'':'通知狀態尚未確認。';
      try{await load();notice('此項審核已更新。'+msg);}catch""")
(here/'coser-staff-ui.native-candidate.mjs').write_text(m)
