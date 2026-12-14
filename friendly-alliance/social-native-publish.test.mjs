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

function cronFixture({destinations={threadsId:'thread-A'},platforms=['threads'],connection={},profileId='thread-A',profileFails=false,secondConnection=null,platformConnections=null,sendFails=null}={}){
 const sends=[],writes=[],profileCalls=[],tokenCalls=[];let connectionReads=0;
 const conn={id:'META',status:'connected',threads_status:'connected',selected_threads_id:'thread-A',encrypted_threads_token:'encrypted',selected_page_id:'wrong-fb',selected_instagram_id:'wrong-ig',available_accounts:[{pageId:'fb-A',encryptedPageToken:'fb-token',instagramAccounts:[{id:'ig-A'}]}],...connection};
 const due={...post,tenant_id:'tuibile',campaign_id:'CAM',platforms,destinations};
 const ctx=vm.createContext({
  SOCIAL_TENANT_ID:'tuibile',encodeURIComponent,console,
  socialStringArray:(v,allowed)=>v.filter(x=>allowed.includes(x)),safeJson:(v,f)=>v??f,nowIso:()=> '2026-12-14T00:00:00Z',
  dbRpc:async()=>secondConnection?[due,{...due,id:'POST2'}]:[due],dbGet:async(_,table)=>{if(table!=='social_meta_connections')return [];const index=connectionReads++;if(platformConnections){const entry=platformConnections[index];if(entry==='error')throw Error('PRIVATE_DB_TOKEN');if(entry===null)return [];return [{...conn,...entry}];}return [index===0?conn:{...conn,...secondConnection}];},
  dbUpdate:async(_,table,filter,data)=>{writes.push({table,filter,data});},
  socialDecryptToken:async(_,token)=>token,
  socialThreadsAccessToken:async()=>{tokenCalls.push(true);return 'threads-token';},
  socialThreadsProfile:async(token)=>{profileCalls.push(token);if(profileFails)throw Error('SECRET');return {id:profileId};},
  socialPublishPlatform:async(_,p,c,platform,token)=>{sends.push({platform,token,target:platform==='threads'?c.selected_threads_id:platform==='facebook'?c.selected_page_id:c.selected_instagram_id});if(sendFails===platform)throw Error('PRIVATE_SEND_TOKEN');return {ok:true,remoteId:'remote'};}
 });
 vm.runInContext(segment('async function cronSocialPublish(','async function routeGet('),ctx);
 return {sends,writes,profileCalls,tokenCalls,run:()=>ctx.cronSocialPublish({})};
}
test('native cron requires the scheduled Threads identity, including live token owner',async()=>{
 for(const opts of [{destinations:{}},{destinations:{threadsId:'thread-B'}},{connection:{threads_status:'disconnected'}},{profileId:'thread-B'},{profileId:null},{profileFails:true}]){
  const f=cronFixture(opts);await f.run();
  assert.equal(f.sends.length,0);assert.equal(f.writes[0].data.status,'failed');
  assert.doesNotMatch(JSON.stringify(f.writes),/SECRET|threads-token/);
  if(opts.destinations||opts.connection)assert.equal(f.tokenCalls.length,0);
 }
 const f=cronFixture();await f.run();assert.equal(f.sends.length,1);assert.equal(f.sends[0].target,'thread-A');assert.equal(f.profileCalls.length,1);assert.equal(f.writes[0].data.status,'published');
});
test('native cron rejects disconnected, missing or ambiguous Meta destinations without fallback',async()=>{
 for(const opts of [{destinations:{}},{destinations:{facebookPageId:'wrong-fb',instagramId:'wrong-ig'}},{connection:{status:'disconnected'}},{connection:{available_accounts:[{pageId:'fb-A',instagramAccounts:[{id:'ig-A'}]},{pageId:'fb-A',instagramAccounts:[{id:'ig-A'}]}]}}]){
  const f=cronFixture({platforms:['facebook','instagram'],destinations:{facebookPageId:'fb-A',instagramId:'ig-A'},...opts});await f.run();
  assert.equal(f.sends.length,0);assert.equal(f.writes[0].data.status,'failed');
 }
 const f=cronFixture({platforms:['facebook','instagram'],destinations:{facebookPageId:'fb-A',instagramId:'ig-A'}});await f.run();
 assert.equal(f.sends.length,2);assert.equal(f.sends[0].target,'fb-A');assert.equal(f.sends[1].target,'ig-A');
});

function refreshFixture({remoteFails=false,expired=false,casRows=[{id:'META'}],readRows=[{id:'META'}],writeFails=false,response={access_token:'NEW_SECRET',expires_in:3600}}={}){
 const writes=[],reads=[],remote=[];
 const ctx=vm.createContext({URL,encodeURIComponent,SOCIAL_TENANT_ID:'tuibile',
  nowIso:()=>new Date().toISOString(),socialDecryptToken:async()=> 'OLD_SECRET',socialEncryptToken:async()=> 'new-cipher',
  socialThreadsJson:async u=>{remote.push(u.pathname);if(remoteFails)throw Error('OLD_SECRET');return response;},
  dbGet:async(_,table,filter)=>{reads.push(filter);return readRows;},
  dbUpdateReturning:async(_,table,filter,data)=>{writes.push({filter,data});if(writeFails)throw Error('NEW_SECRET');return casRows;}
 });
 vm.runInContext(segment('async function socialThreadsAccessToken(','async function socialThreadsProfile('),ctx);
 const connection={id:'META',threads_status:'connected',selected_threads_id:'thread-A',encrypted_threads_token:'old.cipher',threads_token_expires_at:new Date(Date.now()+(expired?-1000:3600000)).toISOString()};
 return {writes,reads,remote,run:()=>ctx.socialThreadsAccessToken({},connection)};
}
test('Threads refresh uses conditional update and does not overwrite reauthorization or disconnect',async()=>{
 const ok=refreshFixture();assert.equal(await ok.run(),'NEW_SECRET');
 assert.match(ok.writes[0].filter,/threads_status=eq.connected&selected_threads_id=eq.thread-A&encrypted_threads_token=eq.old.cipher/);
 assert.equal(ok.writes[0].data.encrypted_threads_token,'new-cipher');
 assert.doesNotMatch(JSON.stringify(ok.writes),/OLD_SECRET|NEW_SECRET/);
 for(const opts of [{casRows:[]},{writeFails:true},{response:{access_token:'NEW_SECRET'}}]){
  const f=refreshFixture(opts);await assert.rejects(f.run(),e=>!/OLD_SECRET|NEW_SECRET/.test(e.message));
  assert.equal(f.reads.length,0);
 }
});
test('Threads refresh API failure can use old token only with current unexpired authorization',async()=>{
 const ok=refreshFixture({remoteFails:true});assert.equal(await ok.run(),'OLD_SECRET');assert.equal(ok.reads.length,1);assert.equal(ok.writes.length,0);
 for(const opts of [{readRows:[]},{expired:true}]){
  const f=refreshFixture({remoteFails:true,...opts});await assert.rejects(f.run(),e=>!/OLD_SECRET|NEW_SECRET/.test(e.message));assert.equal(f.writes.length,0);
 }
});

test('native cron re-reads authorization for each claimed post',async()=>{
 const f=cronFixture({secondConnection:{threads_status:'disconnected'}});await f.run();
 assert.equal(f.sends.length,1);assert.equal(f.writes.filter(x=>x.table==='social_posts').length,2);
 assert.equal(f.writes.filter(x=>x.table==='social_posts')[1].data.status,'failed');
});

function metaSnapshotFixture({owner=true,rows=null,casRows=[{id:'META'}],remoteFails=false,writeFails=false,accounts=null,connection={}}={}){
 const pageA={pageId:'fb-A',pageName:'A',pageToken:'REMOTE_SECRET',instagramAccounts:[{id:'ig-A',name:'A'},{id:'ig-B',name:'B'}]};
 const pageB={pageId:'fb-B',pageName:'B',pageToken:'OTHER_SECRET',instagramAccounts:[{id:'ig-C',name:'C'}]};
 const discovered=accounts??[pageA,pageB];
 const encrypted=async list=>list.map(({pageToken,...rest})=>({...rest,encryptedPageToken:'page-cipher'}));
 const writes=[],reads=[],calls=[];
 const ctx=vm.createContext({SOCIAL_TENANT_ID:'tuibile',encodeURIComponent,nowIso:()=> '2026-12-14T01:00:01Z',
  socialRequireOwner:async()=>owner,safeJson:(v,f)=>v??f,jsonErr:error=>({ok:false,error}),jsonOk:data=>data,
  dbGet:async(_,table,filter)=>{reads.push({table,filter});return rows??[{id:'META',status:'connected',encrypted_user_token:'user.cipher',updated_at:'2026-12-14T01:00:00+00:00',selected_page_id:'fb-A',selected_instagram_id:'ig-A',encrypted_page_token:'old.page.cipher',available_accounts:await encrypted(discovered),...connection}];},
  socialDecryptToken:async()=> 'USER_SECRET',socialEncryptToken:async()=> 'new-page-cipher',
  socialMetaAccounts:async()=>{calls.push(true);if(remoteFails)throw Error('USER_SECRET');return discovered;},
  socialEncryptedAccounts:async(_,list)=>encrypted(list),
  dbUpdateReturning:async(_,table,filter,data)=>{writes.push({table,filter,data});if(writeFails)throw Error('USER_SECRET');return casRows;}
 });
 vm.runInContext(segment('function socialMetaSnapshotFilter(','async function hSocialMetaDisconnect('),ctx);
 return {writes,reads,calls,refresh:()=>ctx.hSocialRefreshMetaAccounts({},{}),select:(b={pageId:'fb-A',instagramId:'ig-A'})=>ctx.hSocialSelectMetaAccounts({},b)};
}
test('Meta refresh preserves explicit destinations, clears missing ones, and never defaults',async()=>{
 const f=metaSnapshotFixture();assert.equal((await f.refresh()).ok,true);
 const w=f.writes[0];assert.equal(w.data.selected_page_id,'fb-A');assert.equal(w.data.selected_instagram_id,'ig-A');
 assert.match(w.filter,/status=eq.connected&encrypted_user_token=eq.user.cipher&updated_at=eq.2026-12-14T01%3A00%3A00%2B00%3A00/);
 assert.match(w.filter,/selected_page_id=eq.fb-A&selected_instagram_id=eq.ig-A&encrypted_page_token=eq.old.page.cipher/);
 assert.doesNotMatch(JSON.stringify(w),/USER_SECRET|REMOTE_SECRET|OTHER_SECRET/);
 for(const connection of [{selected_page_id:'missing'},{selected_page_id:null}]){
  const g=metaSnapshotFixture({connection});assert.equal((await g.refresh()).ok,true);
  assert.equal(g.writes[0].data.selected_page_id,null);assert.equal(g.writes[0].data.selected_instagram_id,null);assert.equal(g.writes[0].data.encrypted_page_token,null);
 }
 const g=metaSnapshotFixture({connection:{selected_instagram_id:null}});await g.refresh();assert.equal(g.writes[0].data.selected_instagram_id,null);assert.match(g.writes[0].filter,/selected_instagram_id=is.null/);
});
test('Meta refresh and selection fail closed on stale or ambiguous snapshots and redact errors',async()=>{
 for(const options of [{casRows:[]},{casRows:[{id:'OTHER'}]},{writeFails:true}]){
  const f=metaSnapshotFixture(options);for(const result of [await f.refresh(),await f.select()]){assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/USER_SECRET|user.cipher/);}
  assert.equal(f.writes.length,2);
 }
 for(const options of [{owner:false},{rows:[]},{connection:{updated_at:null}},{connection:{status:'disconnected'}}]){
  const f=metaSnapshotFixture(options);assert.equal((await f.refresh()).ok,false);assert.equal((await f.select()).ok,false);assert.equal(f.writes.length+f.calls.length,0);
 }
 const f=metaSnapshotFixture({remoteFails:true});const result=await f.refresh();assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/USER_SECRET/);assert.equal(f.writes.length,0);
});
test('Meta selection only accepts one explicit page and its unique Instagram account',async()=>{
 const f=metaSnapshotFixture();assert.equal((await f.select({pageId:'fb-B',instagramId:'ig-C'})).ok,true);assert.equal(f.writes[0].data.selected_page_id,'fb-B');
 assert.equal((await f.select({pageId:'fb-B',instagramId:'ig-A'})).ok,false);
 assert.equal((await f.select({pageId:'fb-B'})).ok,true);assert.equal(f.writes[1].data.selected_instagram_id,null);
 const page={pageId:'fb-A',pageName:'A',pageToken:'SECRET',instagramAccounts:[{id:'ig-A'},{id:'ig-A'}]};
 const duplicate=metaSnapshotFixture({accounts:[page,page]});assert.equal((await duplicate.select()).ok,false);assert.equal(duplicate.writes.length,0);
 const duplicateIg=metaSnapshotFixture({accounts:[page]});assert.equal((await duplicateIg.select()).ok,false);assert.equal(duplicateIg.writes.length,0);
 assert.equal((await duplicateIg.refresh()).ok,true);assert.equal(duplicateIg.writes[0].data.selected_instagram_id,null);
});

function scheduleDestinationFixture({connection={},rows=null}={}){
 const calls=[];
 const account={pageId:'fb-A',encryptedPageToken:'cipher',instagramAccounts:[{id:'ig-A'}]};
 const conn={status:'connected',available_accounts:[account],threads_status:'connected',selected_threads_id:'thread-A',selected_threads_username:'name',...connection};
 const ctx=vm.createContext({SOCIAL_TENANT_ID:'tuibile',encodeURIComponent,
  socialRequireOwner:async()=>true,socialText:(v,n)=>String(v??'').slice(0,n),
  socialStringArray:(v,allowed)=>Array.isArray(v)?v.filter(x=>!allowed||allowed.includes(x)):[],
  socialHashtags:()=>[],socialPartnerIds:()=>[],socialMentionStatus:()=>({facebook:{items:[]},instagram:{items:[]}}),
  safeJson:(v,f)=>v??f,jsonErr:error=>({ok:false,error}),jsonOk:data=>data,
  dbGet:async(_,table)=>table==='social_campaigns'?[{partner_ids:[]}]:rows??[conn],
  dbRpc:async(_,name,args)=>{calls.push({name,args});return {ok:true};}
 });
 vm.runInContext(segment('async function hSocialScheduleCampaign(','async function hSocialCalendar('),ctx);
 return {calls,run:posts=>ctx.hSocialScheduleCampaign({}, {campaignId:'CAM',posts,email:'owner@example.com'})};
}
test('schedule rejects entire batch before RPC for invalid or stale destination',async()=>{
 const good={id:'P1',platforms:['facebook'],destinations:{facebookPageId:'fb-A'}};
 for(const bad of [{platforms:['facebook'],destinations:{}},{platforms:['facebook'],destinations:{facebookPageId:'old'}},{platforms:['instagram'],destinations:{instagramId:'old'}},{platforms:['threads'],destinations:{threadsId:'old'}},{platforms:[],destinations:{}},{platforms:['facebook'],destinations:[]},null]){
  const f=scheduleDestinationFixture();
  assert.equal((await f.run([good,bad])).ok,false);assert.equal(f.calls.length,0);
 }
 for(const connection of [{available_accounts:[{pageId:'fb-A',encryptedPageToken:'x'},{pageId:'fb-A',encryptedPageToken:'y'}]},{available_accounts:[{pageId:'fb-A'}]},{available_accounts:{}}]){
  const f=scheduleDestinationFixture({connection});assert.equal((await f.run([good])).ok,false);assert.equal(f.calls.length,0);
 }
 const f=scheduleDestinationFixture({rows:[{},{}]});assert.equal((await f.run([good])).ok,false);assert.equal(f.calls.length,0);
});
test('schedule persists exact selected identities without mutating caller payload',async()=>{
 const f=scheduleDestinationFixture(),destinations={facebookPageId:'fb-A',instagramId:'ig-A',threadsId:'thread-A'};
 assert.equal((await f.run([{id:'P1',platforms:['facebook','instagram','threads'],destinations}])).ok,true);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'schedule_social_campaign');
 const saved=f.calls[0].args.p_posts[0].destinations;
 assert.equal(saved.facebookPageId,'fb-A');assert.equal(saved.instagramId,'ig-A');assert.equal(saved.threadsId,'thread-A');assert.equal(saved.threadsUsername,'name');
 assert.equal(destinations.threadsUsername,undefined);
 const legacy=scheduleDestinationFixture();assert.equal((await legacy.run([{id:'P2',platforms:['threads'],destinations:{}}])).ok,true);
 assert.equal(legacy.calls[0].args.p_posts[0].destinations.threadsId,'thread-A');
});
test('duplicate Instagram identity within a single page fails scheduling and cron',async()=>{
 const connection={available_accounts:[{pageId:'fb-A',encryptedPageToken:'cipher',instagramAccounts:[{id:'ig-A'},{id:'ig-A'}]}]};
 const f=scheduleDestinationFixture({connection});
 assert.equal((await f.run([{id:'P1',platforms:['instagram'],destinations:{instagramId:'ig-A'}}])).ok,false);assert.equal(f.calls.length,0);
 const c=cronFixture({connection,platforms:['instagram'],destinations:{instagramId:'ig-A'}});
 await c.run();assert.equal(c.sends.length,0);assert.equal(c.writes[0].data.status,'failed');
});

test('native cron re-reads authorization between platforms and never sends on revoked or unreadable connection',async()=>{
 const options={platforms:['facebook','instagram','threads'],destinations:{facebookPageId:'fb-A',instagramId:'ig-A',threadsId:'thread-A'}};
 for(const changed of [{status:'disconnected'}, {available_accounts:[]}, 'error', null]){
  const f=cronFixture({...options,platformConnections:[{},changed,{threads_status:'disconnected'}]});
  await f.run();assert.equal(f.sends.length,1);assert.equal(f.sends[0].platform,'facebook');
  const result=f.writes.find(x=>x.table==='social_posts').data;
  assert.equal(result.status,'failed');assert.equal(result.platform_status.facebook.ok,true);
  assert.equal(result.platform_status.instagram.ok,false);assert.equal(result.platform_status.threads.ok,false);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_DB_TOKEN/);
 }
 const f=cronFixture({...options,platformConnections:[{},{available_accounts:[{pageId:'fb-A',encryptedPageToken:'rotated',instagramAccounts:[{id:'ig-A'}]}]},{}]});
 await f.run();assert.equal(f.sends.length,3);assert.equal(f.sends[1].token,'rotated');assert.equal(f.writes[0].data.status,'published');
});
test('native cron isolates unexpected platform errors and redacts diagnostics',async()=>{
 const f=cronFixture({platforms:['facebook','instagram'],destinations:{facebookPageId:'fb-A',instagramId:'ig-A'},sendFails:'facebook'});
 await f.run();assert.equal(f.sends.length,2);
 const result=f.writes.find(x=>x.table==='social_posts').data;
 assert.equal(result.status,'failed');assert.equal(result.platform_status.facebook.ok,false);assert.equal(result.platform_status.instagram.ok,true);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SEND_TOKEN/);
});
