import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {applySessionOgPatch,renderSessionShareOg,isSessionShareCrawler} from './patch-session-og-preview.mjs';

// Minimal excerpt of main's short redirect route; no actual network or DB.
const fixture = `async function hShortRedirect(env, code) {
  let rows;
  try { rows = await dbRpc(env, 'short_link_hit', {p_code: code}); }
  catch(e) { return shortLinkErrorPage('DB unavailable',500); }
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row || !row.session_id) return shortLinkErrorPage('missing',404);
  const ctx = await getTenantCtx(env, row.tenant_id).catch(()=>null);
  return Response.redirect(sessionShareUrl(ctx && ctx.siteUrl, row.session_id), 302);
}
async function route(request,env) {
  const shortMatch = new URL(request.url).pathname.match(/^\\/s\\/([a-z0-9]{4,16})$/i);
  if(request.method==='GET'&&shortMatch) {
    return await hShortRedirect(env, shortMatch[1].toLowerCase());
  }
  return new Response(null,{status:405});
}`;
const sample={id:'session-001',name:'手作 & 選物 "市集"',venue:'台中',description:'<b>歡迎參加</b> <script>alert(1)</script>',cover_url:'https://example.com/poster.jpg?a=1&b=2'};
const row={tenant_id:'tuibile',session_id:sample.id};
function setup({link=row,rows=[sample],dbError=false,rpcError=false}={}) {
  const calls=[];
  const ctx={URL,Response,console:{error:()=>{}},
    dbRpc:async(_env,name,args)=>{calls.push({name,args});if(rpcError)throw Error('rpc');return link?[link]:[];},
    dbGet:async(_env,name,query)=>{calls.push({name,query});if(dbError)throw Error('db');return rows;},
    getTenantCtx:async()=>({siteUrl:'https://2b-love.com/'}),
    sessionShareUrl:(site,id)=>new URL('/?page=session&ses='+encodeURIComponent(id),site||'https://2b-love.com/').href,
    shortLinkErrorPage:(message,status)=>new Response(message,{status})};
  const route=vm.runInNewContext(applySessionOgPatch(fixture)+'\nroute;',ctx);
  return {calls,request:(ua='facebookexternalhit/1.1')=>route(new Request('https://2b-love.com/s/pkmf4c',{headers:{'User-Agent':ua}}),{})};
}
test('crawler detection',()=>{for(const ua of ['facebookexternalhit/1.1','Facebot','meta-externalagent/1.1','meta-externalfetcher'])assert.equal(isSessionShareCrawler(ua),true);assert.equal(isSessionShareCrawler('Mozilla/5.0'),false);});
test('human retains 302, no extra session query',async()=>{const s=setup();const r=await s.request('Mozilla/5.0');assert.equal(r.status,302);assert.equal(r.headers.get('Location'),'https://2b-love.com/?page=session&ses=session-001');assert.equal(s.calls.length,1);});
test('Facebook receives server-rendered session OG, no internal fields',async()=>{const s=setup({rows:[{...sample,private:'DO NOT EXPOSE'}]});const r=await s.request();assert.equal(r.status,200);assert.equal(r.headers.get('Vary'),'User-Agent');assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Type'),/text\/html/);const html=await r.text();assert.match(html,/property="og:title" content="手作 &amp; 選物 &quot;市集&quot;"/);assert.match(html,/property="og:image" content="https:\/\/example.com\/poster.jpg\?a=1&amp;b=2"/);assert.match(html,/property="og:url" content="https:\/\/2b-love.com\/s\/pkmf4c"/);assert.doesNotMatch(html,/DO NOT EXPOSE|<script>/);assert.match(s.calls[1].query,/tenant_id=eq\.tuibile&id=eq\.session-001&status=in\.\(報名中,開放中\)&select=id,name,venue,description,cover_url&limit=1/);});
test('other tenant does not query preview',async()=>{const s=setup({link:{...row,tenant_id:'other'}});assert.equal((await s.request()).status,302);assert.equal(s.calls.length,1);});
test('closed or missing session preview falls back to 302',async()=>{const s=setup({rows:[]});assert.equal((await s.request()).status,302);});
test('unexpected session identity fails closed',async()=>{const s=setup({rows:[{...sample,id:'other'}]});assert.equal((await s.request()).status,302);});
test('DB lookup error preserves valid redirect',async()=>{const s=setup({dbError:true});assert.equal((await s.request()).status,302);});
test('invalid short code result remains 404',async()=>{const s=setup({link:null});assert.equal((await s.request()).status,404);});
test('RPC failure remains 500',async()=>{const s=setup({rpcError:true});assert.equal((await s.request()).status,500);});
test('invalid cover uses default; valid relative image normalized',()=>{for(const cover_url of ['','javascript:alert(1)','http://example.com/a.jpg','https://u:p@example.com/a.jpg','data:image/png;base64,a'])assert.match(renderSessionShareOg({...sample,cover_url},'abc123'),/property="og:image" content="https:\/\/2b-love.com\/logo.jpg"/);assert.match(renderSessionShareOg({...sample,cover_url:'/poster.jpg'},'abc123'),/property="og:image" content="https:\/\/2b-love.com\/poster.jpg"/);});
test('patch refuses changed, duplicate, or already-applied anchors',()=>{assert.throws(()=>applySessionOgPatch(fixture.replace('async function hShortRedirect(env, code) {','async function hShortRedirect(env, other) {')));assert.throws(()=>applySessionOgPatch(fixture+'\n'+fixture));assert.throws(()=>applySessionOgPatch(applySessionOgPatch(fixture)));});
