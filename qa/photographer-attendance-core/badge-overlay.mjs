import fs from 'node:fs';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {parse} from 'acorn';
const src=fs.readFileSync(process.argv[2],'utf8'),outPath=process.argv[3],sha=x=>crypto.createHash('sha256').update(x).digest('hex');
assert.equal(sha(src),'c706fb6b1a44e804c2992d1304a8b60ddebba9c9c4f88249105b540b1983916b');
const AST={ecmaVersion:'latest',sourceType:'module'},tree=parse(src,AST),FUN=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const id=n=>n?.type==='Identifier'?n.name:null,key=n=>n?.name??n?.value,prop=(n,k)=>n?.properties?.find(p=>key(p.key)===k);
const find=(n,f,p=[],out=[])=>{if(!n?.type)return out;if(f(n,p))out.push({n,p});for(const [k,v] of Object.entries(n)){if(Array.isArray(v))for(const z of v)find(z,f,[...p,n],out);else if(v?.type)find(v,f,[...p,n],out);}return out;};
const one=(xs,l)=>{if(xs.length!==1)throw Error('PHOTO_UNIQUE_'+l+'_'+xs.length);return xs[0];},txt=n=>src.slice(n.start,n.end);
const owner=(nm,h)=>{const n=one(find(tree,(n,p)=>FUN.has(n.type)&&(id(n.id)||id(p.at(-1)?.id)||key(p.at(-1)?.key))===nm),nm).n;if(h&&sha(txt(n))!==h)throw Error('PHOTO_OWNER_'+nm);return n;};
const edits=[];const add=(l,s,e,r)=>edits.push({label:l,start:s,end:e,original:src.slice(s,e),replacement:r});const ins=(l,s,r)=>add(l,s,s,r);
const append=(l,obj,code)=>{const last=obj.properties.at(-1),tail=src.slice(last.end,obj.end-1);if(!/^\s*,?\s*$/.test(tail))throw Error('PHOTO_OBJECT_TAIL');ins(l,obj.end-1,(tail.includes(',')?'':',')+code);};
const wire=owner('wireCoserStaging2','df8aa2e35d7713bf153577343b520a9ce2bc739fc9a47b1137a3d89055c4d3e4'),adapter=owner('makeCoserAdapter2','4344ad3543baa8d851268e7cb098e3953f319f695355ee4570abb969217ff594');
const wa=one(find(wire,n=>n.type==='CallExpression'&&id(n.callee)==='makeCoserAdapter2'&&prop(n.arguments[0],'blRepDuoReady')),'wire_adapter').n;
const fetch=one(find(wire,(n,p)=>FUN.has(n.type)&&key(p.at(-1)?.key)==='fetch'&&n.start<wa.start&&n.end>wa.end),'wire_fetch').n,env=id(fetch.params[1]);if(!env)throw Error('PHOTO_ENV');
const ready=one(find(fetch,(n,p)=>n.type==='VariableDeclarator'&&id(n.id)==='__blRepDuoReady'&&p.at(-1)?.type==='VariableDeclaration'),'rep_ready');
ins('photo-ready-db-gate',ready.p.at(-1).end,`\nconst __blPhotoAttendanceReady=__blRepDuoReady===true&&core?.blPhotoAttendanceNativeReady===true&&typeof core?.blPhotoAttendanceUpload==='function';\n`);
append('photo-readiness-dep',wa.arguments[0],'blPhotoAttendanceReady:__blPhotoAttendanceReady');
const ro=one(find(fetch,n=>n.type==='ObjectExpression'&&prop(n,'duoRepresentativeRegistrationEnabled')&&prop(n,'photoLinks')),'wire_readiness').n;
append('photo-public-readiness',ro,'photographerAttendanceRegistrationEnabled:__blPhotoAttendanceReady');
// Restore the original private photo storage solely for the explicit new photographer path.
const sec=one(find(tree,n=>n.type==='VariableDeclarator'&&id(n.id)==='secured2'),'native_photo_scope_guard').n;
if(sha(txt(sec))!=='0dc77fa8ef0f80f842bab2bfb4a80b009f8910d181dd1c22b15df39b833d37e3')throw Error('PHOTO_SCOPE_OWNER');
const allowed=one(find(sec,n=>n.type==='CallExpression'&&key(n.callee?.property)==='has'&&id(n.callee?.object)==='kinds8'&&key(n.arguments[0]?.property)==='kind'),'native_photo_scope_kind').n;
add('photo-scope-allow-new-kind',allowed.start,allowed.end,`(${txt(allowed)}||${txt(allowed.arguments[0])}==='photographer')`);
// Preserve the existing decoder, dimensions, and metadata-stripping JPEG encoder; supply its standard typed-array result only in runtimes without Node Buffer.
for(const encoder of ['require_encoder2','require_encoder']){
 const en=one(find(tree,(n,p)=>n.type==='ReturnStatement'&&n.argument?.type==='CallExpression'&&id(n.argument.callee?.object)==='Buffer'&&key(n.argument.callee?.property)==='from'&&id(n.argument.arguments[0])==='byteout'&&p.some(x=>x.type==='VariableDeclarator'&&id(x.id)===encoder)&&sha(txt(n))==='bd041391f2158199cff04646912aa8d734bf16e16d64839abcb4a49b7d8c5aa9'),encoder+'_byteout').n;
 add('photo-edge-jpeg-'+encoder,en.argument.start,en.argument.end,'(typeof Buffer==="undefined"?Uint8Array.from(byteout):Buffer.from(byteout))');
}
const native=owner('nativeTeamOnceBindings2','f2ae9a6baa4c9eb053d4cb6097e09575f8046e8346fc9bf1519d1d35a167b755');
const stor=one(find(native,(n,p)=>n.type==='VariableDeclarator'&&id(n.id)==='storage'&&p.at(-1)?.type==='VariableDeclaration'),'native_storage').n;
const c=one(find(native,n=>n.type==='CallExpression'&&id(n.callee)==='makeNativePhotoStorage2'),'native_storage_call').n;
const dbcall=one(find(native,n=>n.type==='CallExpression'&&n.arguments?.[1]?.value==='coser_wire_stage_show_link'),'native_stage_link').n;
const dbFn=id(dbcall.callee);assert.ok(dbFn);
const before=one(find(native,(n,p)=>n===stor&&p.at(-1)?.type==='VariableDeclaration'),'native_storage_decl').p.at(-1);
ins('photo-native-storage-readiness',before.end,`\nlet __blPhotoAttendanceNativeReady=false,__blPhotoAttendanceStorage=null;try{const z=await ${dbFn}(env,'bl_agreement_candidate_photographer_attendance_readiness',{p_t:'tuibile',p_s:options.sessionId});if(z?.ready===true&&z.tenant==='tuibile'&&z.sessionId===options.sessionId&&z.mode==='attendance-registration'){__blPhotoAttendanceStorage=await ${txt(c)};__blPhotoAttendanceNativeReady=typeof __blPhotoAttendanceStorage?.uploadPhoto==='function'&&typeof __blPhotoAttendanceStorage?.readForReviewer==='function';}}catch{}\n`);
const stage=one(find(native,n=>n.type==='Property'&&key(n.key)==='stageProtected'&&n.value?.type==='FunctionExpression'),'native_stage_fn').n.value;
const linkIf=one(find(stage,n=>n.type==='IfStatement'&&id(n.test)==='linkMode'),'native_stage_switch').n,sp=id(stage.params[0]);assert.ok(sp);
add('photo-native-stage-only',linkIf.test.start,linkIf.test.end,`(linkMode&&!(${sp}.kind==='photographer'&&${sp}.record?.photographerRegistrationMode==='attendance-registration'&&__blPhotoAttendanceNativeReady===true))`);
const nr=one(find(native,n=>n.type==='ReturnStatement'&&n.argument?.type==='ObjectExpression'&&prop(n.argument,'contestFinance')),'native_return').n.argument;
append('photo-native-upload-method',nr,'blPhotoAttendanceNativeReady:__blPhotoAttendanceNativeReady,blPhotoAttendanceUpload:__blPhotoAttendanceStorage?.uploadPhoto');
const wb=one(find(fetch,n=>n.type==='IfStatement'&&n.test?.type==='BinaryExpression'&&n.test.right?.value==='photo'&&n.consequent?.type==='BlockStatement'),'wire_photo_action').n.consequent;
const notCan=one(find(wb,n=>n.type==='UnaryExpression'&&n.operator==='!'&&id(n.argument)==='canPhoto'),'wire_photo_disabled').n;
add('photo-upload-specific-gate',notCan.start,notCan.end,"(!canPhoto&&!(p.kind==='photographer'&&__blPhotoAttendanceReady))");
const exclude=one(find(wb,n=>n.type==='BinaryExpression'&&n.operator==='==='&&n.right?.value==='photographer'&&key(n.left?.property)==='kind'),'wire_original_photo_exclusion').n;
add('photo-upload-role-only',exclude.start,exclude.end,`(${txt(exclude)}&&!__blPhotoAttendanceReady)`);
const upload=one(find(wb,n=>n.type==='CallExpression'&&key(n.callee?.property)==='uploadPhoto'&&id(n.callee?.object)==='core'),'wire_upload').n;
add('photo-verified-upload-dispatch',upload.callee.start,upload.callee.end,"(p.kind==='photographer'?core.blPhotoAttendanceUpload:core.uploadPhoto)");
const branch=one(find(adapter,n=>n.type==='IfStatement'&&n.test?.type==='BinaryExpression'&&n.test.right?.value==='photographer'&&sha(txt(n))==='986bfce774c07c90aa55d0a256205a5871f2fb75c2cbbc5faeb7014165d302c8'),'photo_branch').n;
const b=branch.consequent;assert.equal(b.type,'BlockStatement');
ins('photo-minimal-validation',b.start+1,`\nif(deps.blPhotoAttendanceReady===true){const cfg=(await deps.readPublicSettings(where))?.photographer;const e=p.entries[k],dates=e?.availability;if(!e||Object.keys(e).sort().join(',')!=='availability,photoRef,photographerRegistrationMode'||e.photographerRegistrationMode!=='attendance-registration'||typeof e.photoRef!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(e.photoRef)||!Array.isArray(dates)||!dates.length||dates.length>31||new Set(dates).size!==dates.length||dates.some(x=>typeof x!=='string'||!cfg?.availableDates?.includes(x)))return err3(400,'請選擇預計參加日期',k);reviewed2[k]={photographerRegistrationMode:'attendance-registration',availability:[...dates].sort(),photoRef:e.photoRef};set[k]={rule_version:version,summary:'攝影參加登記｜'+reviewed2[k].availability.join('、')};}else{\n`);
ins('photo-preserve-old-branch',b.end-1,'\n}\n');
for(const [nm,h] of [['safeRows2','b04ebb071ea6bf509dc4876eff9928b95472b054cedb36caa7c605054b15b80b'],['ownMine2','60fcda5f1be0d284d8472864794b51d408c7eafc2874a1358591c3e4beaeb2f3']]){
 const f=owner(nm,h),hit=one(find(f,(n,p)=>n.type==='SpreadElement'&&n.argument?.type==='CallExpression'&&/^(?:__blDuoRepProject|duoRepresentativeProjection)(?:[0-9]+)?$/.test(id(n.argument.callee)||'')&&id(n.argument.arguments[0])),'photo_projection_'+nm),row=id(hit.n.argument.arguments[0]);append('photo-project-'+nm,hit.p.at(-1),`...(${row}.kind==='photographer'&&${row}.photographerRegistrationMode==='attendance-registration'&&${row}.badgePhotoProvided===true?{photographerRegistrationMode:'attendance-registration',badgePhotoProvided:true}:{})`);
}
const exp=owner('projectFullSnapshot','a147079d28628b9701697283dea152314505283cf4fdcbbf035ab50504272aa8');
const eb=one(find(exp,n=>n.type==='IfStatement'&&n.test?.type==='BinaryExpression'&&n.test.right?.value==='photographer'&&sha(txt(n))==='dfd30a9da8fc5f50d5676d246f3c0d96c0cecea480bfa4cf87df9b427451b516'),'photo-export-branch').n;
const row=id(eb.test.left.object);if(!row)throw Error('PHOTO_EXPORT_ROW');const last=eb.consequent.body.at(-1);if(last.type!=='IfStatement')throw Error('PHOTO_EXPORT_MISSING');
const afterAvail=eb.consequent.body[0].end;
ins('photo-export-mode',afterAvail,`\nif(${row}.photographerRegistrationMode==='attendance-registration'){if(source.photographerRegistrationMode!=='attendance-registration'||Object.keys(source).sort().join(',')!=='availability,photoRef,photographerRegistrationMode'||${row}.badgePhotoProvided!==true||typeof source.photoRef!=='string'||!data.availability.length)throw Error('Invalid attendance payload');}else{\n`);
ins('photo-export-preserve-legacy',last.end,'\n}\n');
const eo=one(find(exp,n=>n.type==='ObjectExpression'&&prop(n,'receipt')&&prop(n,'kind')&&prop(n,'status')&&prop(n,'dataState')&&prop(n,'data')),'photo-export-entry').n;
append('photo-export-marker',eo,`...(${row}.kind==='photographer'&&${row}.photographerRegistrationMode==='attendance-registration'&&${row}.badgePhotoProvided===true?{photographerRegistrationMode:'attendance-registration',badgePhotoProvided:true}:{})`);
const ar=one(find(tree,n=>n.type==='FunctionDeclaration'&&/^__blAttendanceRoster(?:[0-9]+)?$/.test(n.id?.name||'')),'attendanceRoster').n,call=one(find(ar,n=>n.type==='CallExpression'&&n.callee?.property?.name==='push'&&n.arguments[0]?.type==='ObjectExpression'&&prop(n.arguments[0],'registrationId')&&prop(n.arguments[0],'attendanceRevision')),'date_roster_row').n;
const ref=prop(call.arguments[0],'registrationId').value,rx=id(ref.object);if(!rx)throw Error('PHOTO_ROSTER_ROW');append('photo-date-roster-marker',call.arguments[0],`...(${rx}.kind==='photographer'&&${rx}.photographerRegistrationMode==='attendance-registration'&&${rx}.badgePhotoProvided===true?{photographerRegistrationMode:'attendance-registration',badgePhotoProvided:true}:{})`);
edits.sort((a,b)=>a.start-b.start);let out='',pos=0,shift=0,inv=[];for(const e of edits){assert.ok(e.start>=pos);out+=src.slice(pos,e.start)+e.replacement;inv.push({...e,start:e.start+shift,end:e.start+shift+e.replacement.length});shift+=e.replacement.length-(e.end-e.start);pos=e.end;}out+=src.slice(pos);let back=out;for(const e of inv.reverse())back=back.slice(0,e.start)+e.original+back.slice(e.end);assert.equal(back,src);parse(out,AST);fs.writeFileSync(outPath,out,{mode:0o600,flag:'wx'});console.log(JSON.stringify({input:sha(src),output:sha(out),inverse:true,changes:edits.map(x=>x.label)}));
