/* 2BL member contract signing. Load only on explicitly eligible member records. */
const NS='2bl-signing';
const STATES=new Set(['unsigned','signed','paper']);
const W=600,H=200,MAX_POINTS=1200,MAX_STROKES=36;
function node(doc,name,text,attrs={}){
  const el=doc.createElement(name);
  if(text!=null)el.textContent=text;
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  return el;
}
const allowed=x=>typeof x==='string'&&x.trim().length>0;
function validRead(data,registrationId,role){
  const a=data?.agreement,d=a?.privacyDisclosure;
  return data?.ok===true&&data?.scope?.registrationId===registrationId&&(!role||data.scope.role===role)&&
    STATES.has(data.state)&&allowed(data.consentText)&&allowed(data.signer?.label)&&allowed(a?.title)&&allowed(a.content)&&allowed(a.version)&&allowed(a.revision)&&allowed(d?.title)&&allowed(d.content)&&allowed(d.version);
}
function timeLabel(value){
  if(!value)return '';
  const d=new Date(value);
  return Number.isNaN(+d)?'':new Intl.DateTimeFormat('zh-TW',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Taipei'}).format(d);
}
function makePad(doc){
  const wrap=node(doc,'div',null,{class:NS+'-pad'});
  const canvas=node(doc,'canvas',null,{width:W,height:H,'aria-label':'手寫簽名區'});
  canvas.style.cssText='display:block;width:100%;height:auto;min-height:110px;border:1px solid #667085;border-radius:10px;background:white;touch-action:none';
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('canvas-unavailable');
  let strokes=[],current=null,pointer=null,points=0,limited=false,enabled=true;
  const repaint=()=>{
    ctx.clearRect(0,0,W,H);ctx.lineWidth=3;ctx.strokeStyle='#172334';ctx.fillStyle='#172334';
    ctx.lineCap='round';ctx.lineJoin='round';
    for(const s of strokes){
      if(s.length===1){ctx.beginPath();ctx.arc(s[0][0],s[0][1],1.5,0,2*Math.PI);ctx.fill();continue;}
      ctx.beginPath();ctx.moveTo(...s[0]);for(let i=1;i<s.length;i++)ctx.lineTo(...s[i]);ctx.stroke();
    }
  };
  function point(e){
    const r=canvas.getBoundingClientRect();
    return [Math.min(W,Math.max(0,Math.round((e.clientX-r.left)*W/r.width))),
      Math.min(H,Math.max(0,Math.round((e.clientY-r.top)*H/r.height)))];
  }
  const clear=node(doc,'button','清除重簽',{type:'button'});
  const hint=node(doc,'p','請用手指、觸控筆或滑鼠，在方框內簽下自己的名字。');
  hint.style.margin='6px 0';
  const notify=()=>wrap.dispatchEvent(new Event('signaturechange'));
  canvas.addEventListener('pointerdown',e=>{
    if(!enabled||pointer!==null||e.button!==0)return;
    e.preventDefault();if(strokes.length>=MAX_STROKES||points>=MAX_POINTS){limited=true;notify();return;}
    pointer=e.pointerId;current=[point(e)];strokes.push(current);points++;
    canvas.setPointerCapture?.(e.pointerId);repaint();notify();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!enabled||pointer!==e.pointerId||!current)return;
    e.preventDefault();const p=point(e),last=current.at(-1);
    if(Math.abs(last[0]-p[0])+Math.abs(last[1]-p[1])<2)return;
    if(points>=MAX_POINTS){limited=true;notify();return;}
    current.push(p);points++;repaint();notify();
  });
  function finish(e){
    if(pointer===e.pointerId){pointer=null;current=null;notify();}
  }
  for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,finish);
  function clearPad(){strokes=[];current=null;pointer=null;points=0;limited=false;repaint();notify();}
  clear.addEventListener('click',clearPad);
  wrap.append(hint,canvas,clear);
  return {wrap,clear:clearPad,valid:()=>!limited&&pointer===null&&strokes.some(s=>s.length>=2),
    limited:()=>limited, enable:on=>{enabled=on;clear.disabled=!on;},
    data:()=>({width:W,height:H,strokes:strokes.map(s=>s.map(p=>p.slice()))})};
}
export function mountAgreementSigning({root,api,registrationId,role,signal}){
  if(!root||typeof api!=='function'||!allowed(registrationId))throw new TypeError('invalid signing mount');
  const doc=root.ownerDocument, box=node(doc,'section',null,{class:NS});
  box.style.cssText='padding:16px;max-width:100%;box-sizing:border-box;color:#172334;background:#fff;line-height:1.65';
  const title=node(doc,'h2','合約簽署');
  const status=node(doc,'p','正在取得已保存的合約版本…',{role:'status','aria-live':'polite'});
  const body=node(doc,'div');box.append(title,status,body);root.replaceChildren(box);
  let destroyed=false,inFlight=false,last=null,run=0,dispose=()=>{},syncCurrent=()=>{};
  function destroy(){if(destroyed)return;destroyed=true;run++;dispose();root.replaceChildren();signal?.removeEventListener('abort',destroy);}
  if(signal?.aborted){destroy();return {destroy};}
  signal?.addEventListener('abort',destroy,{once:true});
  const params={registrationId,...(role?{role}:{})};
  function message(text){if(!destroyed)status.textContent=text;}
  function showError(text){
    dispose();body.replaceChildren();
    const retry=node(doc,'button','重新讀取',{type:'button'});
    retry.addEventListener('click',()=>void read());body.append(retry);message(text);
  }
  function display(data){
    dispose();last=null;syncCurrent=()=>{};body.replaceChildren();
    const a=data.agreement;
    body.append(node(doc,'h3',a.title),node(doc,'p','合約版本：'+a.version));
    if(allowed(data.signer?.label))body.append(node(doc,'p','簽署身分：'+data.signer.label));
    const contract=node(doc,'div',a.content,{tabindex:'0','aria-label':'合約全文'});
    contract.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid #667085;border-radius:12px;padding:14px;max-height:46vh;overflow:auto;background:#f9fafb;line-height:1.75';
    const privacy=a.privacyDisclosure;
    const disclosure=node(doc,'div',privacy.content,{tabindex:'0','aria-label':'個資告知全文'});
    disclosure.style.cssText=contract.style.cssText;
    body.append(contract,node(doc,'h3',privacy.title),node(doc,'p','個資告知版本：'+privacy.version),disclosure);
    if(data.state!=='unsigned'){
      const when=timeLabel(data.proof?.createdAt);
      message((data.state==='signed'?'已保存電子簽名。':'已登記改用現場紙本，尚未簽署。')+(when?' 記錄時間：'+when:''));
      return;
    }
    message('請先閱讀合約及個資告知全文。電子簽名必須由目前登入的本人完成；不得替其他參加者簽署。');
    const form=node(doc,'form',null,{novalidate:'novalidate'});
    const label=node(doc,'label');label.style.cssText='display:flex;gap:10px;align-items:start;padding:14px 0';
    const agree=node(doc,'input',null,{type:'checkbox'});label.append(agree,node(doc,'span','我已閱讀並同意這份合約，也同意採用電子方式，由我本人簽名。'));
    const consentText=data.consentText;
    label.lastChild.textContent=consentText;
    const paper=node(doc,'button','改用現場紙本簽名',{type:'button'});
    const save=node(doc,'button','儲存本人電子簽名',{type:'submit'});
    const actions=node(doc,'div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:10px;margin-top:12px';
    const paperNote=node(doc,'p','不使用電子簽名也可改為現場紙本簽署。紙本選項不等於已簽署。');
    let pad=null,verificationId='',challengeId='',challenging=false;try{pad=makePad(doc);}catch{}
    const challengeAllowed=data.verificationRequired===true&&data.verificationAvailable===true;
    const verified=()=>data.verificationRequired===false||!!verificationId;
    if(pad&&(verified()||challengeAllowed)){actions.append(save);form.append(label,pad.wrap);}else message(!verified()?'需要完成本人驗證才可電子簽名。若無法驗證，可改用現場紙本。':'此設備不支援手寫簽名。可改為現場紙本簽署。');
    actions.append(paper);form.append(paperNote,actions);body.append(form);
    function sync(){
      save.disabled=inFlight||challenging||!verified()||!agree.checked||!pad?.valid();
      agree.disabled=inFlight||!verified();paper.disabled=inFlight||challenging;pad?.enable(!inFlight&&verified());
      if(pad?.limited()&&!inFlight)message('簽名筆畫超出上限，請清除重簽，或改用現場紙本。');
    }
    if(challengeAllowed&&pad){
      const area=node(doc,'section',null,{'aria-label':'本人簽署驗證'});
      const start=node(doc,'button','寄送本人簽署驗證碼',{type:'button'});
      const pinLabel=node(doc,'label','驗證碼 ');
      const pin=node(doc,'input',null,{type:'text',autocomplete:'one-time-code',inputmode:'numeric',maxlength:'6',pattern:'[0-9]{6}'});
      pinLabel.append(pin);const verify=node(doc,'button','確認驗證碼',{type:'button'});
      pinLabel.hidden=verify.hidden=true;
      area.append(node(doc,'p','線上簽署前，請驗證本人帳號。每位選手都須自己完成，不可代簽。'),start,pinLabel,verify);
      form.prepend(area);
      async function challenge(action,extra,valid){
        if(destroyed||challenging||inFlight)return;
        challenging=true;start.disabled=verify.disabled=true;sync();
        try{
          const r=await api(action,{...params,revision:a.revision,...extra},signal);
          if(!destroyed&&r?.ok===true&&valid(r))return;
          message('無法完成驗證。可稍後重試或改用現場紙本。');
        }catch{message('連線中斷，請稍後重試本人驗證。');}
        finally{challenging=false;start.disabled=verify.disabled=false;sync();}
      }
      start.addEventListener('click',()=>void challenge('agreementSigningChallengeStart',{},r=>{
        if(!allowed(r.challengeId))return false;
        challengeId=r.challengeId;pin.value='';pinLabel.hidden=verify.hidden=false;start.textContent='重新寄送驗證碼';
        message('驗證碼已送至綁定的聯絡方式。');return true;
      }));
      verify.addEventListener('click',()=>{
        const code=pin.value.trim();pin.value='';
        if(!challengeId||!/^[0-9]{6}$/.test(code)){message('請輸入有效的六位數驗證碼。');return;}
        void challenge('agreementSigningChallengeVerify',{challengeId,code},r=>{
          if(!allowed(r.verificationId))return false;
          verificationId=r.verificationId;challengeId='';area.remove();message('本人驗證完成，可以簽名。');return true;
        });
      });
    }
    function retryKey(fields){
      const value=JSON.stringify(fields);
      if(!last||last.value!==value)last={value,id:globalThis.crypto.randomUUID()};
      return last.id;
    }
    async function submit(mode){
      if(destroyed||inFlight||(mode==='electronic'&&(!verified()||!agree.checked||!pad?.valid())))return;
      const fields={...params,revision:a.revision,mode,consentElectronic:mode==='electronic',
        ...(mode==='electronic'?{signature:pad.data(),...(verificationId?{verificationId}:{})}:{})};
      const requestId=retryKey(fields);inFlight=true;sync();message('正在保存，請勿關閉視窗…');
      try{
        const result=await api('agreementSigningSubmit',{...fields,requestId},signal);
        if(destroyed)return;
        if(result?.ok===true&&['signed','paper'].includes(result.state)&&result.proof?.revision===a.revision){
          pad?.clear();await read();return;
        }
        if(['agreement-changed','stale-version','conflict','revision-mismatch','already-recorded','verification-required','verification-expired'].includes(result?.code)){
          pad?.clear();await read();
          if(!destroyed&&body.querySelector('form'))message('合約或簽署狀態已更新，請重新閱讀確認。');
          return;
        }
        message('尚未確認保存成功。請重試或重新讀取；不要代替其他人簽名。');
      }catch{message('連線中斷，尚未確認保存成功。可用同一份簽名重試。');}
      finally{inFlight=false;if(!destroyed)syncCurrent();}
    }
    form.addEventListener('submit',e=>{e.preventDefault();void submit('electronic');});
    paper.addEventListener('click',()=>void submit('paper'));
    agree.addEventListener('change',sync);pad?.wrap.addEventListener('signaturechange',sync);
    dispose=()=>{if(pad){pad.wrap.removeEventListener('signaturechange',sync);pad.clear();}last=null;};
    syncCurrent=sync;sync();
  }
  async function read(){
    if(destroyed)return;
    const n=++run;message('正在取得已保存的合約版本…');
    try{
      const got=await api('agreementSigningRead',params,signal);
      if(destroyed||n!==run)return;
      if(!validRead(got,registrationId,role)){showError('目前無法開啟此報名的簽署紀錄。請回到本人的報名紀錄，或聯絡主辦。');return;}
      display(got);
    }catch{if(!destroyed&&n===run)showError('無法讀取合約，請稍後重試。');}
  }
  void read();return {destroy};
}

