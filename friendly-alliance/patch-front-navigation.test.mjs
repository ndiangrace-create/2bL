import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {patchFrontNavigation} from './patch-front-navigation.mjs';

test('pinned homepage gains company-only map links without altering registration or tenant parsing',async()=>{
 const baseline=await readFile(process.env.REVIEWED_FRONT_FILE||new URL('../reviewed-main/index.html',import.meta.url),'utf8');
 const options=process.env.REVIEWED_FRONT_COMMIT?{reviewedCommit:process.env.REVIEWED_FRONT_COMMIT}:{};
 const html=patchFrontNavigation(baseline,options);
 const section=html.match(/  <!-- 地圖入口：與兔彼樂自有報名流程分離 -->[\s\S]*?<\/section>\n\n/)?.[0];
 const expose=html.match(/\/\/ The alliance is company-scoped[^\n]*\n[^\n]*\n/)?.[0];
 assert.ok(section&&expose);
 assert.equal(html.replace(section,'').replace(expose,''),baseline,'no other HTML or JS may change');
 assert.match(section,/id="friendlyAllianceNavigation"[^>]* hidden/);
 assert.deepEqual([...section.matchAll(/href="([^"]+)"/g)].map(m=>m[1]),['/alliance/index.html?view=all','/alliance/index.html?view=events']);
 assert.doesNotMatch(section,/target=|onclick=|<form/);
 assert.ok(html.includes('href="/alliance/apply.html"'),'existing recruitment link preserved');
 for(const tenant of ['tuibile','other','']){
  const element={hidden:true};
  runInNewContext(expose,{TENANT_ID:tenant,document:{getElementById:id=>{assert.equal(id,'friendlyAllianceNavigation');return element;}}});
  assert.equal(element.hidden,tenant!=='tuibile');
 }
 assert.throws(()=>patchFrontNavigation(baseline+'\n',options),/reviewed main/);
 assert.throws(()=>patchFrontNavigation(baseline,{reviewedCommit:'unreviewed'}),/reviewed main/);
 if(process.env.REVIEWED_FRONT_COMMIT)assert.throws(()=>patchFrontNavigation(baseline),/reviewed main/);
});
