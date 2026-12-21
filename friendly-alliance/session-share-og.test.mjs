import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {patchShareOg,hash} from './patch-session-share-og.mjs';
import {handleSessionShareOg} from './session-share-og.mjs';

const sid='session-test',tenant_id='tuibile';
const row={id:sid,tenant_id,name:'市集 & "好日子"',status:'報名中',force_cancel:false,dates_json:[{date:'2027-01-16'}],venue:'豐樂公園',description:'<b>活動介紹</b> <script>alert(1)</script>',cover_url:'https://images.example.invalid/market.jpg'};
const req=(url='https://2b-love.com/s/a7k2mn',ua='facebookexternalhit/1.1',method='GET')=>new Request(url,{method,headers:{'User-Agent':ua}});
test('public read-only OG, escaped markup, stable short canonical and no credential reflection',async()=>{
 let calls=[];
 const run=async(request=req(),session=row)=>handleSessionShareOg({request,env:{},dbGet:async(_,table,query)=>{calls.push([table,query]);return table==='short_links'?[{tenant_id,session_id:sid}]:[session];}});
 const result=await run(req('https://2b-love.com/s/A7K2MN?token=private'));
 assert.equal(result.status,200);assert.equal(result.headers.get('vary'),'User-Agent');assert.match(result.headers.get('cache-control'),/no-store/);
 const html=await result.text();assert.match(html,/property="og:title" content="市集 &amp; &quot;好日子&quot;"/);assert.match(html,/property="og:description" content="2027-01-16｜豐樂公園/);assert.match(html,/property="og:url" content="https:\/\/2b-love.com\/s\/a7k2mn"/);assert.match(html,/property="og:image" content="https:\/\/images.example.invalid\/market.jpg"/);assert.doesNotMatch(html,/<script>|token=|private/);
 assert.equal(calls.length,2);assert.match(calls[0][1],/tenant_id=eq.tuibile&code=eq.a7k2mn/);assert.match(calls[1][1],/status=in\.\(報名中,開放中\)/);
 for(const r of [req(undefined,'Mozilla/5.0'),req('https://evil.invalid/s/a7k2mn'),req('https://2b-love.com/'),req(undefined,'Facebot','POST')])assert.equal(await run(r),null);
 assert.equal(calls.length,2);
 for(const s of [{...row,status:'停用'},{...row,force_cancel:true},{...row,tenant_id:'other'},{...row,id:'other'}]){const res=await run(req(),s);assert.equal(res.status,404);assert.doesNotMatch(await res.text(),/好日子/);}
 for(const cover_url of ['javascript:alert(1)','http://image.invalid/a','https://image.invalid/a?token=private','https://user:pass@image.invalid/a'])assert.doesNotMatch(await (await run(req(),{...row,cover_url})).text(),/property="og:image"/);
 const head=await run(req(undefined,'Facebot','HEAD'));assert.equal(head.status,200);assert.equal(await head.text(),'');
 assert.equal((await handleSessionShareOg({request:req(),env:{},dbGet:async()=>{throw Error('secret');}})).status,503);
});
test('direct frontend session share: read-only public OG and human detail redirect',async()=>{
 const id='SES_Abc-123_456',url='https://2b-love.com/s/session/'+id,calls=[];
 const run=(request,session={...row,id})=>handleSessionShareOg({request,env:{},dbGet:async(_,table,query)=>{calls.push([table,query]);return [session];}});
 const result=await run(req(url+'?tenant=other&token=secret'));
 assert.equal(result.status,200);const html=await result.text();
 assert.ok(html.includes('property="og:url" content="'+url+'"'));
 assert.ok(html.includes('https://2b-love.com/?tenant=tuibile&amp;page=session&amp;ses='+id));
 assert.doesNotMatch(html,/tenant=other|token=secret/);
 assert.equal(calls.length,1);assert.equal(calls[0][0],'sessions');
 assert.match(calls[0][1],/tenant_id=eq.tuibile&id=eq.SES_Abc-123_456&status=/);
 const human=await run(req(url+'?page=member&tenant=other&token=private','Mozilla/5.0'));
 assert.equal(human.status,302);assert.equal(human.headers.get('location'),'https://2b-love.com/?tenant=tuibile&page=session&ses='+id);
 assert.equal(human.headers.get('vary'),'User-Agent');assert.match(human.headers.get('cache-control'),/no-store/);
 for(const bad of ['https://evil.invalid/s/session/'+id,'https://2b-love.com/s/session/SES_a%26tenant=other','https://2b-love.com/s/session/SES_','https://2b-love.com/s/session/'+id+'/extra'])assert.equal(await run(req(bad)),null);
 assert.equal(await run(req(url,'Facebot','POST')),null);assert.equal(calls.length,1);
 for(const session of [{...row,id,status:'停用'},{...row,id,force_cancel:true},{...row,id,tenant_id:'other'},{...row,id:'SES_OTHER'}]){
  const res=await run(req(url),session);assert.equal(res.status,404);assert.doesNotMatch(await res.text(),/好日子/);
 }
 const head=await run(req(url,'Facebot','HEAD'));assert.equal(head.status,200);assert.equal(await head.text(),'');
});
test('actual reviewed Worker overlay: crawler only, no network or write on preview, legacy human route retained',async t=>{
 const sourcePath=process.env.OG_REVIEWED_WORKER;
 assert.ok(sourcePath,'reviewed main source required');
 const source=await readFile(sourcePath,'utf8');
 await assert.rejects(patchShareOg(source,'0'.repeat(64)),/hash mismatch/);
 const patched=await patchShareOg(source,hash(source));
 await assert.rejects(patchShareOg(patched,hash(patched)),/anchor mismatch/);
 const file=new URL('./.og-'+randomUUID()+'.mjs',pathToFileURL(sourcePath));
 await writeFile(file,patched,{flag:'wx'});t.after(()=>unlink(file));
 const {default:worker}=await import(file.href);
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 const calls=[];
 const env={SUPABASE_URL:'https://db.example.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic'};
 globalThis.fetch=async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,env.SUPABASE_URL);calls.push([u.pathname,init?.method||'GET']);
  if(u.pathname==='/rest/v1/short_links')return Response.json([{tenant_id,session_id:sid}]);
  if(u.pathname==='/rest/v1/sessions')return Response.json([u.searchParams.get('id')==='eq.SES_DIRECT' ? {...row,id:'SES_DIRECT'} : row]);
  if(u.pathname==='/rest/v1/rpc/short_link_hit')return Response.json([{tenant_id,session_id:sid}]);
  return Response.json([]);
 };
 const res=await worker.fetch(req(),env,{});assert.equal(res.status,200);assert.match(await res.text(),/og:title/);assert.deepEqual(calls,[['/rest/v1/short_links','GET'],['/rest/v1/sessions','GET']]);
 const human=await worker.fetch(req(undefined,'Mozilla/5.0'),env,{});assert.equal(human.status,302);assert.match(human.headers.get('location'),/page=session&ses=session-test/);assert.deepEqual(calls[2],['/rest/v1/rpc/short_link_hit','POST']);
 const before=calls.length;
 const direct=await worker.fetch(req('https://2b-love.com/s/session/SES_DIRECT'),env,{});
 assert.equal(direct.status,200);assert.match(await direct.text(),/og:url.*SES_DIRECT/);
 assert.deepEqual(calls.slice(before),[['/rest/v1/sessions','GET']]);
 const redirect=await worker.fetch(req('https://2b-love.com/s/session/SES_DIRECT?token=ignore','Mozilla/5.0'),env,{});
 assert.equal(redirect.status,302);assert.equal(redirect.headers.get('location'),'https://2b-love.com/?tenant=tuibile&page=session&ses=SES_DIRECT');
 assert.equal(calls.length,before+1);
});
