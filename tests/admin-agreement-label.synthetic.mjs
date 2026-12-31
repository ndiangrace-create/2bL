import assert from 'node:assert/strict';import fs from 'node:fs';import {execFileSync} from 'node:child_process';import {chromium} from 'playwright';
const html=fs.readFileSync('admin.html','utf8'),base=execFileSync('git',['show','2731b940:admin.html'],{encoding:'utf8'}),before='<span>三個模板可存</span>',after='<span>可新增與管理多份合約</span>';
assert.equal(base.split(before).length,2);assert.equal(html,base.replace(before,after));assert.equal(html.replace(after,before),base);
const pageSection=html.match(/<section id="page-settings" class="hidden">[\s\S]*?<\/section>/)[0].replace('class="hidden"','');
const style=html.match(/<style[^>]*>[\s\S]*?<\/style>/g).join('\n');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const width of [390,1280]){
 const p=await browser.newPage({viewport:{width,height:850}});await p.setContent('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">'+style+'</head><body>'+pageSection+'</body></html>');
 const tile=p.locator('#page-settings button[onclick="openAgreementSettings()"]');await tile.waitFor({state:'visible',timeout:5000});
 assert.equal(await tile.count(),1);assert.equal(await tile.locator('span').innerText(),'可新增與管理多份合約');
 assert.equal(await p.locator('#page-settings').getByText('三個模板可存',{exact:true}).count(),0);
 assert.equal(await tile.evaluate(e=>e.getAttribute('onclick')),'openAgreementSettings()');
 const b=await tile.boundingBox(),q=await tile.locator('span').boundingBox();assert.ok(b&&q&&q.x>=b.x-1&&q.x+q.width<=b.x+b.width+1);
 console.log(width+'px exact settings markup and CSS, corrected label visible, inverse entire admin byte-identical PASS');await p.close();
}}finally{await browser.close();}
