import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {buildSharedStaticRelease,preserved,preservedCurrent} from './build-shared-static-release.mjs';
import {reviewedAdminCommit,reviewedIntegratedMain} from './market-intel/patch-admin.mjs';

test('combined static package retains reviewed venue assets and resolves both map and admin dependency graphs',async t=>{
 const root=await mkdtemp(join(tmpdir(),'2bl-shared-static-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const mainRoot=process.env.SHARED_REVIEWED_MAIN;
 assert.ok(mainRoot,'A reviewed main checkout is required');
 const out=join(root,'release');
 const reviewedCommit=process.env.SHARED_REVIEWED_STATIC_COMMIT||reviewedAdminCommit;
 const m=await buildSharedStaticRelease({mainRoot,destination:out,reviewedCommit});
 assert.equal(m.reviewedMain,reviewedCommit);
 const unknown=join(root,'unknown');
 await assert.rejects(buildSharedStaticRelease({mainRoot,destination:unknown,reviewedCommit:'unreviewed'}),/Unreviewed static baseline/);
 await assert.rejects(readdir(unknown),{code:'ENOENT'});
 if(reviewedCommit!==reviewedAdminCommit){
  const rejectedDefault=join(root,'implicit-old');
  await assert.rejects(buildSharedStaticRelease({mainRoot,destination:rejectedDefault}),/Admin source differs/);
  await assert.rejects(readdir(rejectedDefault),{code:'ENOENT'});
  const raw=await readFile(join(mainRoot,'admin.html'),'utf8');
  const admin=await readFile(join(out,'public/admin.html'),'utf8');
  const start='let correctionError;',end="if(r?.code==='relink_available' && r.registrationId){";
  const memberBlock=x=>x.slice(x.indexOf(start),x.indexOf(end,x.indexOf(start)));
  assert.match(memberBlock(raw),/已接回/);
  assert.equal(memberBlock(admin),memberBlock(raw));
  if(reviewedCommit===reviewedIntegratedMain){
   const front=await readFile(join(mainRoot,'index.html'),'utf8');
   const packaged=await readFile(join(out,'public/index.html'),'utf8');
   for(const needle of ['function coserOverviewCardHtml(s){','function refreshCoserOverview(){','function coserTodoCountChips(s){','function openCoserPendingTodos(){','async function refreshCoserTodoCounts(){','void refreshCoserTodoCounts();','if($(\'set_form_enabled\'))modules.registrationForm=collectRegistrationFormSettings();','onSettingsSaved:refreshCoserOverview']){
    const line=raw.split('\n').find(l=>l.includes(needle));
    assert.ok(line&&admin.includes(line),needle);
   }
   // Preserve the latest main attachment reviewer as one complete, unchanged block.
   const attachmentStart='const coserTodoAttachmentRequests=new WeakMap();';
   const attachmentEnd='function renderCoserTodoRow(r){';
   const attachmentBlock=body=>{
    const start=body.indexOf(attachmentStart),end=body.indexOf(attachmentEnd,start);
    assert.ok(start>=0&&end>start,'missing Coser attachment reviewer');
    return body.slice(start,end);
   };
   assert.equal(attachmentBlock(admin),attachmentBlock(raw));
   for(const needle of ['coser-staff-ui.mjs?todo=huanri-pricing','r.contestFeeTwd','不代表已付款','查看報名資料與','coser-todo-attachment','r.availability.join','r.experience']){
    assert.ok(raw.includes(needle)&&admin.includes(needle),needle);
   }
   for(const needle of ['const dateLine=(Array.isArray(s.dates)','activityLine:dateLine+','escape(api.activityLine','function renderCoserSolo()','async function appendContestPayments(','data-contest-total','priceRevision']){
    const line=front.split('\n').find(l=>l.includes(needle));
    assert.ok(line&&packaged.includes(line),needle);
   }
  }
 }
 assert.equal(m.deployable,false);
 assert.equal(m.kind,'shared-static-candidate');
 assert.deepEqual(JSON.parse(await readFile(join(out,'manifest.json'),'utf8')),m);
 for(const p of Object.keys({...preserved,...(reviewedCommit===reviewedIntegratedMain?preservedCurrent:{})})){
  const actual=await readFile(join(out,'public',p)),original=await readFile(join(mainRoot,p));
  if(p==='alliance/apply.js'){
   assert.deepEqual(actual,await readFile(new URL('site/apply.js',import.meta.url)));
   assert.notDeepEqual(actual,original,'must not package old recruitment code');
  }else if(p==='alliance/apply.html'){
   const js=await readFile(new URL('site/apply.js',import.meta.url));
   const expected=(await readFile(new URL('site/apply.html',import.meta.url),'utf8')).replace(/src="apply\.js\?v=[a-zA-Z0-9-]+"/g,'src="apply.js?v='+createHash('sha256').update(js).digest('hex')+'"');
   assert.equal(actual.toString(),expected);
   assert.notDeepEqual(actual,original);
  }else if(p==='alliance/admin/store-import-preview.mjs'){
   assert.deepEqual(actual,await readFile(new URL('admin/store-import-preview.mjs',import.meta.url)));
   assert.notDeepEqual(actual,original,'must not ship the old intake parser');
   const {parseStoreCsv,previewStoreRows}=await import(new URL('file://'+join(out,'public',p)).href);
   const [valid,invalid]=previewStoreRows(parseStoreCsv('店名,縣市,地址,場地照片連結\n甲,臺中市,測試甲,https://example.invalid/photo\n乙,臺中市,測試乙,http://example.invalid/photo'),()=> 'fixture');
   assert.equal(valid.request.shop.venue_photo_url,'https://example.invalid/photo');
   assert.equal(invalid.request,null);
   const [unsupported]=previewStoreRows(parseStoreCsv('店名,縣市,地址,團友優惠\n甲,臺中市,測試,首月優惠'),()=> 'fixture');
   assert.equal(unsupported.request,null);
   assert.match(unsupported.issues.join('、'),/不支援的欄位：團友優惠/);
  }else if(p.endsWith('/shared.css'))assert.ok(actual.subarray(0,original.length).equals(original));
  else if(p.endsWith('/admin-host.mjs')||p.endsWith('/store-admin.mjs')){
   assert.deepEqual(actual,await readFile(new URL('admin/'+p.split('/').at(-1),import.meta.url)));
   assert.match(actual.toString(),/previewFriendlySocialDraft/);
  }else assert.deepEqual(actual,original,p);
 }
 assert.ok(m.files['public/social.html']);
 assert.match(await readFile(join(out,'public/social.html'),'utf8'),/data-social-reconcile=/);
 const keys=Object.keys(m.files);
 for(const [p,meta] of Object.entries(m.files)){
  const bytes=await readFile(join(out,p));
  assert.equal(meta.bytes,bytes.length);assert.equal(meta.sha256,createHash('sha256').update(bytes).digest('hex'));
 }
 async function walk(dir){const entries=await readdir(join(out,dir),{withFileTypes:true});return (await Promise.all(entries.map(e=>e.isDirectory()?walk(dir+'/'+e.name):dir+'/'+e.name))).flat();}
 assert.deepEqual((await walk('public')).sort(),keys.sort());
 const visited=new Set();
 async function visit(p){
  if(visited.has(p))return;visited.add(p);
  assert.ok(m.files[p],'Missing packaged dependency '+p);
  if(!/\.(?:m?js|html|css)$/.test(p)||p.includes('/vendor/'))return;
  const body=await readFile(join(out,p),'utf8');
  const refs=[...body.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|new URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map(x=>x[1]);
  // Host HTML is a legacy full page: unrelated root assets stay in the existing site.
  if(p==='public/index.html'){
   for(const x of body.matchAll(/href=['"](\/alliance\/[^'"]+)['"]/g))refs.push(x[1]);
  }else if(p==='public/admin.html'){
   for(const x of body.matchAll(/\bimport\s*\(\s*['"](\/alliance\/[^'"]+)['"]/g))refs.push(x[1]);
  }else if(p.endsWith('.html')){
   for(const x of body.matchAll(/(?:src|href)=['"]([^'"]+)['"]/g))if(!/^(?:https?:|#|\/(?!alliance\/))/.test(x[1]))refs.push(x[1]);
  }
  if(p.endsWith('.css'))for(const x of body.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g))if(!/^(?:https?:|data:|#)/.test(x[1]))refs.push(x[1]);
  for(const ref of refs){
   const u=new URL(ref,'https://example.invalid/'+p.replace(/^public\//,''));
   await visit('public'+(u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname));
  }
 }
 for(const p of ['public/index.html','public/admin.html','public/alliance/index.html','public/alliance/apply.html','public/alliance/admin/index.html'])await visit(p);
 for(const p of ['market-map-client.mjs','public-map-client.mjs','market-intel/admin-host.mjs','market-intel/admin.mjs','market-intel/event-contract.mjs','admin/vendor/roster-xlsx.worker.js'])assert.ok(visited.has('public/alliance/'+p),p);
 await assert.rejects(buildSharedStaticRelease({mainRoot,destination:out,reviewedCommit}),{code:'EEXIST'});
 const bad=join(root,'bad-main');await mkdir(bad);await cp(join(mainRoot,'alliance'),join(bad,'alliance'),{recursive:true});
 await writeFile(join(bad,'alliance/core.js'),'tampered');
 const rejected=join(root,'rejected');
 await assert.rejects(buildSharedStaticRelease({mainRoot:bad,destination:rejected,reviewedCommit}),/Reviewed main asset changed/);
 await assert.rejects(readdir(rejected),{code:'ENOENT'});
});
