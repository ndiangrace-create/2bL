// Separate P0 candidate only. No network, real registration or payment.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {buildNewRegistrationCandidate} from './p0-new-registration-candidate.mjs';
import {buildBundleSubmitGuardCandidate} from './p0-bundle-submit-guard-candidate.mjs';
const root=process.env.P0_LATEST_MAIN;
const read=p=>readFile(join(root,p),'utf8');
test('latest main mobile fee DOM, independent of Coser pricing and without payment',async t=>{
 const [front,worker]=await Promise.all([read('index.html'),read('worker.js')]);
 const candidate=buildNewRegistrationCandidate({front,worker});
 // Verify that protected competition client and fee presentation functions
 // remain byte-identical; the new market price gate is isolated.
 const tail='function parseCoserPhotoUrl(raw){';
 const start=front.indexOf(tail);
 assert.ok(start>0);
 assert.equal(candidate.front.slice(candidate.front.indexOf(tail)),front.slice(start));
 const marker='function renderFengleExactQuote(';
 const end='function renderStandardRegistrationQuote(';
 const section=s=>{const i=s.indexOf(marker),j=s.indexOf(end,i+1);assert.ok(i>=0&&j>i);return s.slice(i,j)};
 assert.equal(section(candidate.front),section(front));
 const guarded=buildBundleSubmitGuardCandidate(candidate.front);
 assert.equal(guarded.slice(guarded.indexOf(tail)),front.slice(start));
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const writes=[],readOnlyPosts=[];
 const origin='https://fixture.invalid';
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()!=='GET'){
   // The reviewed homepage boot loads public photo-frame metadata through
   // a legacy POST read action. Only mock its exact harmless payload; never
   // forward it, and keep rejecting every mutation or unknown POST.
   let body;try{body=req.postDataJSON()}catch{}
   if(req.method()==='POST'&&url.origin==='https://2bl-v7.ndiangrace.workers.dev'&&url.pathname==='/'&&
      url.searchParams.size===1&&/^\d+$/.test(url.searchParams.get('_t')||'')&&
      body&&Object.keys(body).sort().join(',')==='action,tenant'&&body.action==='listActivePhotoFrames'&&body.tenant==='tuibile'){
    readOnlyPosts.push(body.action);
    return route.fulfill({json:{frames:[]},headers:{'access-control-allow-origin':'*'}});
   }
   writes.push({method:req.method(),action:typeof body?.action==='string'?body.action:'unknown'});return route.abort();
  }
  if(url.origin===origin&&url.pathname==='/')return route.fulfill({body:guarded,contentType:'text/html; charset=utf-8'});
  if(url.hostname!=='2bl-v7.ndiangrace.workers.dev')return route.abort();
  const action=url.searchParams.get('action');
  return route.fulfill({json:action==='frontBootstrap'?{events:[],sessions:[],tenant:{name:'隔離驗收'}}:action==='getBundlesPublic'?[]:{},headers:{'access-control-allow-origin':'*'}});
 });
 await page.goto(origin+'/?tenant=tuibile');
 await page.waitForFunction(()=>typeof updateFee==='function'&&typeof ST==='object');
 const quote=async(modules,open)=>page.evaluate(({modules,open})=>{
   // The actual current-main updateFee and presentation helpers populate these
   // exact DOM IDs, using a synthetic session rather than any real booking.
   for(const id of ['feeBase','feeDeposit','feeEquip','feeAddon','feeTotal','feeEquipRow','feeAddonRow','fengleExactQuote'])document.getElementById(id)?.remove();
   const el=document.createElement('section');el.id='p0-quote-fixture';
   document.getElementById(el.id)?.remove();
   el.innerHTML='<div id="feeBase"></div><div id="feeDeposit"></div><div id="feeEquipRow"><span id="feeEquip"></span></div><div id="feeAddonRow"><span id="feeAddon"></span></div><div id="feeTotal"></div><div id="fengleExactQuote"></div>';
   document.body.append(el);
   ST.currentSession={id:'SYNTHETIC',type:'市集場次',fee:750,deposit:500,dates:[{date:'2027-01-16',fee:750}],modules,equip:{桌:{open,incl:1,price:50}},addons:[{open,price:20}]};
   ST.bundleAddon=null;ST.stallCount=1;ST.equipQty={桌:2};ST.addonQty={0:2};
   updateFee();
   const val=id=>document.getElementById(id).textContent;
   return {total:val('feeTotal'),base:val('feeBase'),deposit:val('feeDeposit'),equip:val('feeEquip'),addon:val('feeAddon'),detail:val('fengleExactQuote'),equipHidden:document.getElementById('feeEquipRow').style.display==='none',addonHidden:document.getElementById('feeAddonRow').style.display==='none'};
 },{modules,open});
 for(const [modules,open,eq,ad] of [
  [{equipment:true,addons:true},'true',50,40],
  [{equipment:false,addons:true},true,0,40],
  [{equipment:true,addons:false},true,50,0],
  ['{"equipment":"false","addons":"false"}',true,0,0],
  [{equipment:true,addons:true},'false',0,0]
 ]){
  const result=await quote(modules,open);
  const money=n=>'NT$'+n.toLocaleString('zh-TW');
  assert.deepEqual([result.base,result.deposit,result.equip,result.addon,result.total],[money(750),money(500),money(eq),money(ad),money(1250+eq+ad)]);
  assert.equal(result.equipHidden,!eq);assert.equal(result.addonHidden,!ad);
  assert.ok(result.detail.includes(money(1250+eq+ad)));
 }
 assert.deepEqual(readOnlyPosts,['listActivePhotoFrames'],'Only the exact bootstrap read-only POST fixture is allowed');
 assert.deepEqual(writes,[],'No write or unknown request allowed');
});
