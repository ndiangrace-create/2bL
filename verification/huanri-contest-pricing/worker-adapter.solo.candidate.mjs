// Integration candidate. Deliberately not registered in the production Worker.
// Service dependencies must derive identities from existing 2BL sessions; do not read them from payload.
import {CONTEST_SESSION,parseContestApplication} from './duo-contract.mjs';
import {photoLink} from './photo-link.mjs';
import {scopedCompetitionPricing} from './pricing-rpc-binding.mjs';
const T='tuibile', kinds=['duo','solo','talent','debut','photographer'];
const err=(status,error,kind)=>({status,body:{ok:false,error,...(kind?{kind}:{})}});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const clean=(x,n)=>typeof x==='string'&&x.trim().length<=n?x.trim():'';
const failMessages={proofs:'雙人賽附件尚未確認，請先核對附件',used_stage_order:'這個上台順序已有人使用',scope:'找不到活動',closed:'這一項尚未開放或已截止',rules:'規則已更新，請重新閱讀',duplicate:'這一項已有報名，請查看原紀錄',capacity:'名額已滿，請調整後再送',retry_mismatch:'送出內容已變更，請以新編號重試',stale:'審核狀態已更改，請重新讀取',missing:'找不到這項報名',invalid:'請核對資料'};
const project=(r)=>r?.code==='price-changed'?{status:409,body:{ok:false,code:'price-changed',error:'報名費用已更新，請核對新金額後再送出'}}:r?.ok?{status:200,body:{ok:true,...(r.receipt?{receipt:r.receipt}:{}),...(r.replayed?{replayed:true}:{}),...(Number.isSafeInteger(r.contestTotal)&&r.contestTotal>=0&&r.contestTotal<=1000000?{contestTotal:r.contestTotal}:{})}}:err(409,failMessages[r?.code]??'沒有確認成功，請先查看紀錄',r?.kind);
const normalizeShow=(e,duoSelected,k,linkMode)=>{
 const performer=e?.performer;
 const character=clean(e?.character,160),social=clean(e?.social,450);
 const externalPhotoUrl=linkMode?photoLink(e?.photoUrl):'';
 if((performer!=='applicant'&&!(duoSelected&&performer==='partner'))||!character||!social||(linkMode?!externalPhotoUrl||'photoRef' in e:!uuid(e?.photoRef)))return null;
 const evidence=linkMode?{externalPhotoUrl}:{photoRef:e.photoRef};
 if(!/^@[a-z0-9_.]{1,60}$/i.test(social)&&!/^https:\/\/(?:www\.)?(?:facebook\.com|fb\.com|instagram\.com|fb\.me)\//i.test(social))return null;
 if(k==='debut')return {performer,character,social,...evidence};
 const title=clean(e.title,180),description=clean(e.description,2500),duration=Number(e.duration);
 if(!title||!description||!Number.isSafeInteger(duration)||duration<1)return null;
 return {performer,character,social,...evidence,title,description,duration,needs:clean(e.needs,1000)};
};
export function makeCoserAdapter(deps){
 const requires=['applicant','authorizeStaff','readPublicSettings','readMine','readRoster','writeOptions','verifyAssets','stageProtected','receive','review','receiptTag','pairTag','today'];
 if(requires.some(k=>typeof deps?.[k]!=='function'))throw Error('Incomplete Coser dependency bindings');
 return async function handle(action,identity,p={}){
  if(p.sessionId!==CONTEST_SESSION)return err(404,'找不到活動');
  const where={tenant:T,sessionId:CONTEST_SESSION};
  try{
   if(action==='settings'){
    const config=await deps.readPublicSettings(where);
    // Only season settings, never staff/member details. An owner-only receipt is a separate action.
    const pricing=deps.readiness?.solo===true?scopedCompetitionPricing(config):null;
    return {status:200,body:{...Object.fromEntries(kinds.map(k=>{
     const c=k==='solo'&&!pricing?{}:config?.[k]??{};
     return [k,{open:c.open===true,limit:c.limit??null,used:c.used??0,rule:clean(c.rule,50000),version:clean(c.version,100),displayName:clean(c.displayName,120),...(k==='photographer'?{availableDates:Array.isArray(c.availableDates)?c.availableDates:[]}:{})}];
    })),...(pricing?{competitionPricing:pricing}:{})}};
   }
   if(action==='duo-audit'||action==='duo-proof'){
    const staff=await deps.authorizeStaff(identity,{...where,permission:'audit-duo-proofs'});
    if(!staff?.actorId||staff.tenant!==T)return err(403,'沒有雙人賽原表核對權限');
    if(!uuid(p.receipt))return err(400,'請核對收件編號');
    if(typeof deps.readAuditedDuo!=='function')return err(503,'原表核對尚未啟用');
    // The storage layer must check membership of every requested attachment in this exact receipt
    // and record authorized access before returning any data. Never accept a raw bucket key.
    let proof=null;
    if(action==='duo-proof'){
     if(!uuid(p.proofRef)||!['idFront','idBack','signature','costume','audio'].includes(p.category))return err(400,'請核對附件');
     if(['idFront','idBack','signature'].includes(p.category)&&![1,2].includes(p.player))return err(400,'請核對選手');
     if(['costume','audio'].includes(p.category)&&p.player!=null)return err(400,'請核對附件');
     proof={ref:p.proofRef,category:p.category,player:p.player??null};
    }
    const record=await deps.readAuditedDuo({...where,receipt:p.receipt,actorId:staff.actorId,proof});
    return record==null?err(404,'找不到這份原表或附件'):{status:200,body:record,headers:{'Cache-Control':'private, no-store'}};
   }
   if(['onsite','stage','checkin'].includes(action)){
    const permission=action==='stage'?'review-registrations':'onsite-checkin';
    const staff=await deps.authorizeStaff(identity,{...where,permission});
    if(!staff?.actorId||staff.tenant!==T)return err(403,'沒有這個場次的舞台管理權限');
    const privateHeaders={'Cache-Control':'private, no-store'};
    if(action==='onsite'){
     if(typeof deps.readOnsite!=='function')return err(503,'現場名單尚未啟用');
     const data=await deps.readOnsite({...where,actor:staff.actorId});
     // Defense in depth beyond the SQL projection: do not pass contact, proof, or rejected rows to onsite.
     if(!Array.isArray(data?.entries))return err(503,'現場名單尚未確認');
     const entries=data.entries.filter(e=>e?.status==='accepted'&&kinds.includes(e.kind)&&uuid(e.receipt)).map(e=>({
      receipt:e.receipt,kind:e.kind,status:'accepted',displayName:clean(e.displayName,160),summary:clean(e.summary,1000),
      sequence:Number.isSafeInteger(e.sequence)&&e.sequence>0?e.sequence:null,
      registeredAt:clean(e.registeredAt,40),stageOrder:Number.isSafeInteger(e.stageOrder)&&e.stageOrder>0?e.stageOrder:null,checkedInAt:clean(e.checkedInAt,40)||null
     }));
     return {status:200,body:{entries},headers:privateHeaders};
    }
    if(!uuid(p.receipt)||!kinds.includes(p.kind)
      ||(action==='stage'&&p.stageOrder!==null&&(!Number.isSafeInteger(p.stageOrder)||p.stageOrder<1||p.stageOrder>10000))
      ||(action==='checkin'&&typeof p.checked!=='boolean'))return err(400,'請核對舞台管理資料');
    if(typeof deps.writeStageOrCheckin!=='function')return err(503,'舞台管理尚未啟用');
    const result=project(await deps.writeStageOrCheckin({...where,receipt:p.receipt,kind:p.kind,action,actor:staff.actorId,
      stageOrder:action==='stage'?p.stageOrder:null,checked:action==='checkin'?p.checked:null}));
    return {...result,headers:privateHeaders};
   }
   if(['admin','configure','review'].includes(action)){
    const permission=action==='configure'?'manage-session':'review-registrations';
    const staff=await deps.authorizeStaff(identity,{...where,permission});
    if(!staff?.actorId||staff.tenant!==T)return err(403,'沒有這個場次的管理權限');
    if(action==='admin')return {status:200,body:await deps.readRoster(where)}; // Binding exposes safe columns only.
    if(!kinds.includes(p.kind))return err(400,'請選報名項目');
    if(action==='configure'){
     if(typeof p.open!=='boolean'||(p.limit!==null&&(!Number.isInteger(p.limit)||p.limit<1||p.limit>10000))||(p.open&&p.limit===null))return err(400,'請確認名額及開放設定');
     return project(await deps.writeOptions({...where,kind:p.kind,open:p.open,limit:p.limit,actor:staff.actorId}));
    }
    if(!uuid(p.receipt)||!['pending','supplement','accepted','rejected','cancelled'].includes(p.status)||!['pending','supplement','accepted','rejected','cancelled'].includes(p.expectedStatus))return err(400,'請確認審核狀態');
    return project(await deps.review({...where,receipt:p.receipt,kind:p.kind,next:p.status,expected:p.expectedStatus,actor:staff.actorId,note:clean(p.note,300)}));
   }
   const member=await deps.applicant(identity,where);
   if(!member?.memberId||member.tenant!==T)return err(401,'請先登入原 2BL 會員');
   const scope={...where,memberId:member.memberId};
   if(action==='mine')return {status:200,body:await deps.readMine(scope)};
   if(action!=='submit'||!uuid(p.requestId)||!p.entries||Array.isArray(p.entries))return err(400,'請核對報名資料');
   const keys=Object.keys(p.entries).sort((a,b)=>a==='duo'?-1:b==='duo'?1:0);
   if(!keys.length||keys.some(k=>!kinds.includes(k)))return err(400,'請先勾選有效項目');
   if(keys.includes('solo')&&(deps.readiness?.solo!==true||typeof deps.compileSolo!=='function'||typeof deps.receiveTeamOnce!=='function'))
    return err(503,'單人組暫未開放','solo');
   const set={};const reviewed={};let duoInitialRefs=[],duoPerformers=[],teamOnce=false;
   for(const k of keys){
    const version=clean(p.agreements?.[k],100);
    if(!version)return err(400,'請先同意所選項目的規則',k);
    if(k==='solo'){
     let ready;
     try{ready=await deps.compileSolo({scope:{...scope,requestId:p.requestId},version,body:p.entries.solo});}
     catch(e){return err(400,e?.field&&typeof e.message==='string'?e.message:'請核對單人組資料','solo');}
     if(!ready?.privatePlayer||!ready?.safeSummary||!ready?.review)return err(400,'請核對單人組資料','solo');
     reviewed.solo={...ready,ruleVersion:version};
     set.solo={rule_version:version,summary:clean(ready.safeSummary,1000)};
    }else if(k==='duo'){
     let signedPlayers;
     if(typeof deps.compileTeamOnce==='function'){
      let ready;try{ready=await deps.compileTeamOnce({scope:{...scope,requestId:p.requestId},version,body:p.entries[k]});}
      catch{return err(400,'請由報名代表一次填完兩位選手、並確認現場核對及親簽規範',k);}
      if(!ready?.record||ready?.performers?.length!==2||ready.performers[0]?.memberId!==member.memberId||
        ready.pairSubjects?.length!==2||typeof deps.receiveTeamOnce!=='function')return err(503,'雙人隊伍收件暫未開放',k);
      reviewed[k]=ready.record;duoPerformers=ready.performers;teamOnce=true;
      signedPlayers=ready.pairSubjects.map(participant=>({participant}));
     }else if(typeof deps.compileDuo==='function'){
      let ready;
      try{ready=await deps.compileDuo({scope:{...scope,requestId:p.requestId},version,body:p.entries[k]});}
      catch{return err(400,'兩位選手尚未各自完成確認，或附件未核對',k);}
      if(!ready?.record||!Array.isArray(ready.performers)||ready.performers.length!==2||ready.performers[0]?.memberId!==scope.memberId||!ready.performers[1]?.memberId||ready.performers[1].memberId===scope.memberId)return err(400,'兩位選手尚未各自確認',k);
      reviewed[k]=ready.record;duoInitialRefs=ready.initialRefs;duoPerformers=ready.performers;
      signedPlayers=ready.performers.map(({memberId})=>({participant:memberId}));
     }else{
      const verified=await deps.verifyAssets({...scope,kind:k,requestId:p.requestId,refs:p.entries[k]?.attachmentClaims});
      if(verified?.signedPlayers?.length!==2||!verified.signedPlayers.every((x,i)=>x.index===i+1&&x.consented&&x.rulesVersion===version))return err(400,'兩位選手尚未各自確認與簽署',k);
      try{ reviewed[k]=parseContestApplication(p.entries[k],{sessionId:CONTEST_SESSION,verifiedAssets:verified.refs,today:deps.today()}); }
      catch{return err(400,'請核對雙人賽資料與附件',k)}
      duoInitialRefs=reviewed[k].players.flatMap(x=>[x.idFront,x.idBack,x.signature]);
      signedPlayers=verified.signedPlayers;
     }
     if(!teamOnce&&(!Array.isArray(duoInitialRefs)||duoInitialRefs.length!==6||duoInitialRefs.some(r=>!uuid(r))||new Set(duoInitialRefs).size!==6))return err(400,'請核對雙人賽各自的六份附件',k);
     set[k]={rule_version:version,summary:clean(reviewed[k].team+'｜'+reviewed[k].performance,1000),duo_pair_hmac:await deps.pairTag(scope,signedPlayers)};
    }else if(k==='photographer'){
     const cfg=(await deps.readPublicSettings(where))?.photographer;
     const e=p.entries[k], url=photoLink(e?.photoUrl),dates=e?.availability;
     if(!url||!Array.isArray(dates)||!dates.length||dates.length>31||new Set(dates).size!==dates.length||
       dates.some(x=>typeof x!=='string'||!cfg?.availableDates?.includes(x))||
       (e.experience!==undefined&&(typeof e.experience!=='string'||e.experience.trim().length>650)))
       return err(400,'請填寫 HTTPS 攝影作品集並選擇可出席日期',k);
     reviewed[k]={externalPhotoUrl:url,availability:[...dates].sort(),experience:clean(e.experience,650)};
     set[k]={rule_version:version,summary:'攝影師｜'+reviewed[k].availability.join('、')};
    }else{
     reviewed[k]=normalizeShow(p.entries[k],keys.includes('duo'),k,deps.readiness?.photoLinks===true);
     if(!reviewed[k])return err(400,'請核對表演者、角色、照片與社群資料',k);
     if(deps.readiness?.photoLinks!==true){
      const checked=await deps.verifyAssets({...scope,kind:k,requestId:p.requestId,refs:{photo:reviewed[k].photoRef}});
      if(!uuid(checked?.refs?.photo))return err(400,'尚未驗證出角照片',k);
      reviewed[k].photoRef=checked.refs.photo;
     }
     const stagePerson=reviewed[k].performer==='partner'?duoPerformers[1]:duoPerformers[0];
     if(reviewed[k].performer==='partner'&&!stagePerson)return err(400,'搭檔尚未確認，請由本人登入自己的帳號報名',k);
     const stageName=clean(stagePerson?.displayName,180)||clean(p.contact?.nickname,180);
     const namePrefix=stageName?stageName+'｜':'';
     set[k]={rule_version:version,summary:namePrefix+reviewed[k].character+(reviewed[k].title?'｜'+reviewed[k].title:''),...(stagePerson?.memberId?{performer_member_id:stagePerson.memberId}:{})};
    }
   }
   if(duoInitialRefs.length&&typeof deps.receiveWithDuoProofs!=='function')return err(503,'雙人賽受保護收件尚未啟用');
   const hmac=await deps.receiptTag({...scope,requestId:p.requestId,items:reviewed,agreements:Object.fromEntries(keys.map(k=>[k,set[k].rule_version]))});
   for(const k of keys){
    const ref=await deps.stageProtected({...scope,requestId:p.requestId,kind:k,hmac,record:reviewed[k]});
    if(!uuid(ref))return err(503,'收件未確認，請先查看紀錄');
    set[k].protected_ref=ref;
   }
   // Binding must transactionally own references or leave only expiring staged records.
   const binding={...scope,requestId:p.requestId,hmac,entries:set};
   // Never let a generic receipt adapter file a duo without binding all six already verified slots.
   if(teamOnce||keys.includes('solo'))return project(await deps.receiveTeamOnce({...binding,priceRevision:p.priceRevision}));
   if(duoInitialRefs.length){
    return project(await deps.receiveWithDuoProofs({...binding,initialRefs:duoInitialRefs}));
   }
   return project(await deps.receive(binding));
  }catch{return err(503,'暫時不能確認，請先查看原報名紀錄')}
 };
}
