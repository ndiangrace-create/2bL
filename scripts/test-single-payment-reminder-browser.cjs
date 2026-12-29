const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const html = fs.readFileSync(path.join(__dirname,'../admin.html'),'utf8');
const blocks = [...html.matchAll(/<style[^>]*>[^]*?<\/style>/g)].map(m=>m[0]).join('');
function cut(a,b){
  const i=html.indexOf(a), j=html.indexOf(b,i+a.length);
  assert.ok(i>=0 && j>i,a);
  return html.slice(i,j);
}
const entrypoints=[
  cut('function actionButtons(r){','function dayOpsHtml('),
  cut('async function sendPaymentReminder(','async function openPartialDayRefundPanel('),
  cut('async function runRegAction(','async function refreshCurrentSessionOnly('),
  cut('function todoStageButtons(','\nfunction '),
].join('\n');

async function checkFlow(browser,mobile){
  const page=await browser.newPage({
    viewport:mobile?{width:390,height:844}:{width:1440,height:900},
    isMobile:mobile,hasTouch:mobile,
  });
  const errors=[], attempts=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{attempts.push(route.request().url());return route.abort()});
  try{
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">'+blocks+
       '<main><section aria-label="場次"></section><section aria-label="待辦"></section><section aria-label="不適用"></section></main>');
    await page.addScriptTag({content:`
      const AdminState={currentPage:'sessions',currentSessionId:'wrong-fallback'};
      const seen=[], notices=[], refresh=[];
      const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const attr=safe, regSessionId=r=>r.sessionId, toast=s=>notices.push(s);
      const loadTodos=async()=>refresh.push('todos'), refreshCurrentPage=async()=>refresh.push('sessions');
      let mode='success', release=null;
      async function apiPost(body){
        seen.push(body);
        if(body.action==='previewSinglePaymentReminder'){
          if(mode==='slow') await new Promise(resolve=>release=resolve);
          if(mode==='old') throw Error('不支援預覽，未寄信');
          return {previewKey:'fixture-only',to:'delivered@example.invalid',amountText:'700',subject:'<預覽主旨>',html:'<p>測試內容</p><img src="https://blocked.example.invalid/pixel"><script>top.fixtureExecuted=true;<\/script>'};
        }
        if(mode==='stale') throw Error('資料已變動，請重新預覽');
        return {alreadySent:mode==='duplicate'};
      }
    `+entrypoints+`
      document.querySelector('[aria-label="場次"]').innerHTML=actionButtons({id:'R-A',sessionId:'S-A',availableActions:['remindPayment','confirmPayment']});
      document.querySelector('[aria-label="待辦"]').innerHTML=todoStageButtons({id:'R-B',sessionId:'S-B',availableActions:['remindPaymentPending']},'paymentPending');
      document.querySelector('[aria-label="不適用"]').innerHTML=todoStageButtons({id:'R-C',sessionId:'S-C',availableActions:['confirmPayment']},'paymentPending');
    `});
    const button=area=>page.getByRole('region',{name:area}).getByRole('button',{name:'寄繳費提醒'});
    const dialog=page.getByRole('dialog',{name:'寄繳費提醒'});
    const send=dialog.getByRole('button',{name:'確認寄出'});
    assert.equal(await button('不適用').count(),0);
    assert.equal(await page.getByRole('region',{name:'待辦'}).getByRole('button',{name:'退回未繳費'}).count(),1);
    assert.equal(await button('待辦').count(),1);
    await page.evaluate(()=>{mode='slow'});
    await button('場次').click();
    await button('待辦').click(); // An unresolved preview on another card must not stack dialogs.
    assert.equal(await page.evaluate(()=>seen.length),1);
    await page.evaluate(()=>release());
    await dialog.waitFor();
    await dialog.getByText('收件人：delivered@example.invalid').waitFor();
    await dialog.getByText('應繳金額：NT$ 700').waitFor();
    await dialog.getByText('主旨：<預覽主旨>').waitFor();
    const frame=dialog.frameLocator('iframe');
    await frame.getByText('測試內容').waitFor();
    assert.equal(await dialog.locator('iframe').getAttribute('sandbox'),'');
    assert.equal(await page.evaluate(()=>!!window.fixtureExecuted),false);
    assert.ok(await dialog.evaluate(n=>n.getBoundingClientRect().width<=innerWidth));
    await dialog.getByRole('button',{name:'返回'}).click();
    await dialog.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>seen),[{action:'previewSinglePaymentReminder',regId:'R-A',sessionId:'S-A'}]);

    await page.evaluate(()=>{mode='stale';AdminState.currentPage='todos'});
    await button('待辦').click();
    await send.click();
    await dialog.getByText('資料已變動，請重新預覽').waitFor();
    await dialog.getByRole('button',{name:'返回'}).click();
    await dialog.waitFor({state:'detached'});
    await page.evaluate(()=>{mode='success'});
    await button('待辦').click();
    await send.click();
    await dialog.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>seen.slice(-2)),[
      {action:'previewSinglePaymentReminder',regId:'R-B',sessionId:'S-B'},
      {action:'sendPaymentReminder',regId:'R-B',sessionId:'S-B',previewKey:'fixture-only'},
    ]);
    assert.deepEqual(await page.evaluate(()=>refresh),['todos']);

    await page.evaluate(()=>{mode='duplicate';AdminState.currentPage='sessions'});
    await button('場次').click();
    await send.click();
    await dialog.waitFor({state:'detached'});
    assert.match(await page.evaluate(()=>notices.at(-1)),/沒有重複寄送/);

    await page.evaluate(()=>{mode='old'});
    await button('場次').click();
    await dialog.waitFor({state:'detached'});
    assert.match(await page.evaluate(()=>notices.at(-1)),/未寄信/);
    assert.equal(await page.evaluate(()=>seen.at(-1).action),'previewSinglePaymentReminder');
    assert.deepEqual(attempts,[]);
    assert.deepEqual(errors,[]);
  }finally{await page.close()}
}
async function checkMemberCopy(browser,mobile){
 const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
 try{
 const site=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 assert.ok(site.includes("let actions=memberReportedPaymentCopyButton(r);"));
 const st=site.indexOf('function memberReportedPaymentCopyButton('), en=site.indexOf('// ── URL 深連結',st);
 assert.ok(st>=0&&en>st);
 await page.setContent('<main id="member"></main>');
 await page.addScriptTag({content:`
 const toast=()=>{},$=()=>null,ST_currentPaymentCard='舊的其他卡片';
 const copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>copied.push(text)}});
 const rows={a:{id:'a',payStatus:'待確認',paymentLineCardText:'原本保存的付款卡片'},b:{id:'b',payStatus:'已繳費',paymentLineCardText:'不能顯示'},c:{id:'c',payStatus:'待確認'}};
 const findMyRegById=id=>rows[id],isPendingPayText=v=>['待確認','付款待確認'].includes(v),escHtml=String;
 `+site.slice(st,en)+`
 document.querySelector('#member').innerHTML=Object.values(rows).map(memberReportedPaymentCopyButton).join('');
 `});
 const copy=page.getByRole('button',{name:'複製付款卡片',exact:true});
 assert.equal(await copy.count(),1);await copy.click();
 assert.deepEqual(await page.evaluate(()=>copied),['原本保存的付款卡片']);
 assert.equal(await page.evaluate(()=>rows.a.payStatus),'待確認');
 }finally{await page.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined,headless:true,args:['--no-sandbox']});
  try{
    await checkFlow(browser,false);
    await checkFlow(browser,true);
    await checkMemberCopy(browser,false);
    await checkMemberCopy(browser,true);
    console.log('PASS member record clipboard: own saved card, pending-only, desktop and 390px; no payment write.');
    console.log('PASS desktop and 390px: session/todo, cancellation, strict preview contract, stale preview, confirmation, duplicate, protected preview; zero network calls.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
