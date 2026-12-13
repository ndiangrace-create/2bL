import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
const segment=(a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);assert.ok(start>=0&&end>start);return source.slice(start,end);};
const post={id:'POST',image_url:'https://example.com/photo.jpg',facebook_text:'核准',instagram_text:'核准',threads_text:'核准',hashtags:[],mention_status:{facebook:{items:[{state:'ready',pageId:'123'}]}}};
function fixture({remote=async()=>({id:'123',post_id:'remote'}),confirm=async(_,__,___,data)=>[data],prior=null,retryRows=null,readFails=false,platforms=['facebook','instagram']}={}){
 const requests=[],writes=[],deletes=[];
 const conn={selected_page_id:'page',selected_instagram_id:'ig',selected_threads_id:'threads'};
 const context=vm.createContext({
  URL,encodeURIComponent,SOCIAL_TENANT_ID:'tuibile',
  nowIso:()=> '2026-12-14T00:00:00Z',genId:()=> 'PUB',
  safeJson:(v,f)=>v??f,socialHashtags:()=>[],socialText:(v,n)=>String(v).slice(0,n),
  socialMetaConfig:()=>({base:'https://graph.facebook.com/v1'}),
  socialMetaJson:async(url,options)=>{requests.push({url:String(url),method:options?.method||'GET'});return remote(url,options);},
  socialThreadsJson:async(url,options)=>{requests.push({url:String(url),method:options?.method||'GET'});return remote(url,options);},
  dbGet:async(_,table,filter)=>{if(filter.includes('select=platform,status,remote_id')){if(readFails)throw Error('db unavailable');return retryRows??(prior?[prior]:[]);}return prior?[prior]:[];},
  dbInsert:async(_,__,data)=>data,
  dbUpdateReturning:async(...args)=>{writes.push({filter:args[2],data:args[3]});return confirm(...args);},
  dbDelete:async(...args)=>{deletes.push(args);},
  socialOwnedPost:async()=>({...post,status:'failed',platforms}),socialStringArray:(v,f)=>v??f,
  jsonErr:error=>({ok:false,error}),jsonOk:data=>data
 });
 vm.runInContext(segment('async function socialBeginPublishAttempt(','async function cronSocialPublish(')+segment('async function hSocialRetryPost(','function socialBase64Url('),context);
 return {requests,writes,deletes,run:platform=>context.socialPublishPlatform({},post,conn,platform,'TOKEN'),retry:()=>context.hSocialRetryPost({}, {postId:post.id})};
}
test('Facebook ambiguous or rejected tagged request never falls back to a second POST',async()=>{
 for(const fail of [async()=>{throw Error('timeout TOKEN');},async()=>{throw Error('invalid tag TOKEN');},async()=>({})]){
  const f=fixture({remote:fail});const r=await f.run('facebook');
  assert.equal(r.ok,false);assert.equal(f.requests.length,1);assert.equal(f.requests[0].method,'POST');
  assert.match(f.requests[0].url, /%40%5B123%5D/);
  assert.equal(f.writes[0].data.status,'unknown');assert.match(f.writes[0].filter,/status=eq.processing&attempt_count=eq.1/);
  assert.doesNotMatch(JSON.stringify([r,f.writes]),/TOKEN/);
 }
});
test('Facebook verification failure is not a publish failure and does not resend',async()=>{
 const f=fixture({remote:async(_,options)=>{if(options?.method==='POST')return {id:'photo',post_id:'remote'};throw Error('verification timeout');}});
 const r=await f.run('facebook');assert.equal(r.ok,true);assert.equal(r.remoteId,'remote');assert.equal(r.mentionResult.state,'submitted');
 assert.equal(f.requests.filter(x=>x.method==='POST').length,1);assert.equal(f.writes[0].data.status,'published');
});
test('Instagram and Threads final publish timeout blocks retries',async()=>{
 for(const platform of ['instagram','threads']){
  const f=fixture({remote:async(url)=>{if(url.pathname.endsWith('_publish'))throw Error('timeout TOKEN');return {id:'container'};}});
  const r=await f.run(platform);assert.equal(r.ok,false);assert.equal(f.requests.length,2);assert.equal(f.writes[0].data.status,'unknown');assert.doesNotMatch(JSON.stringify([r,f.writes]),/TOKEN/);
 }
});
test('confirmation failure records unknown and never resends',async()=>{
 const f=fixture({confirm:async()=>[]});const r=await f.run('facebook');
 assert.equal(r.ok,false);assert.equal(f.requests.filter(x=>x.method==='POST').length,1);
 assert.equal(f.writes[1].data.status,'unknown');assert.equal(f.writes[1].data.remote_id,'remote');
});
test('existing uncertain attempt blocks native send and retry route',async()=>{
 for(const status of ['unknown','processing','failed']){
  const f=fixture({prior:{status},retryRows:[{id:'PUB',platform:'facebook',status}]});
  assert.equal((await f.run('facebook')).ok,false);assert.equal((await f.retry()).ok,false);
  assert.equal(f.requests.length+f.writes.length+f.deletes.length,0);
 }
});
test('confirmed prior success is preserved and only untouched platform can retry',async()=>{
 const f=fixture({prior:{platform:'facebook',status:'published',remote_id:'prior'}});
 assert.equal((await f.run('facebook')).remoteId,'prior');assert.equal(f.requests.length,0);
 assert.equal((await f.retry()).ok,true);assert.equal(f.deletes.length,0);assert.equal(f.writes[0].data.status,'scheduled');
});

test('retry without any previous attempt is allowed; incomplete evidence fails closed',async()=>{
 const clean=fixture();assert.equal((await clean.retry()).ok,true);assert.equal(clean.deletes.length,0);
 for(const settings of [{readFails:true},{retryRows:[{platform:'facebook',status:'published',remote_id:null}]},{retryRows:[{platform:'facebook',status:'published',remote_id:'x'}],platforms:['facebook']}]){
  const f=fixture(settings);assert.equal((await f.retry()).ok,false);assert.equal(f.writes.length+f.deletes.length+f.requests.length,0);
 }
});
