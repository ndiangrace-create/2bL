import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {projectOwnSession} from './own-session-map.mjs';

// Disposable loopback-only PostgreSQL/PostgREST; never use production credentials.
const base='http://127.0.0.1:53000', container=process.env.TEST_DB_CONTAINER;
const token=role=>{
 const part=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const input=part({alg:'HS256',typ:'JWT'})+'.'+part({role,exp:Math.floor(Date.now()/1000)+600});
 return input+'.'+createHmac('sha256','isolated-postgrest-test-secret-not-production').update(input).digest('base64url');
};
const rpc=async(name,body,role='service_role')=>{
 const response=await fetch(base+'/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json',...(role?{Authorization:'Bearer '+token(role)}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 return {status:response.status,body:await response.json()};
};
const sql=input=>execFileSync('docker',['exec','-i',container,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','alliance_isolated'],{input,encoding:'utf8'});
test('real location RPC: named parameters, concurrent reviews, paginated reads, trigger and tenant privacy',async()=>{
 assert.match(container??'',/^[a-f0-9]{12,64}$/);
 const page=(after=null,limit=2,role='service_role',tenant='tuibile',range={})=>rpc('friendly_own_location_page',{p_tenant:tenant,p_after:after,p_limit:limit,...range},role);
 let ready=false;
 for(let i=0;i<30;i++){try{const r=await page();if(r.status===200){assert.deepEqual(r.body,[]);ready=true;break;}}catch{}await delay(500);}
 assert.ok(ready,'own location RPC schema cache unavailable');
 const actor='11111111-1111-4111-8111-111111111111';
 const change={verified:true,verified_venue:'場地一',verified_region:'台中',city:'臺中市',address:'Fixture only',latitude:24.1,longitude:120.6};
 const review=(id,revision=0,action='verify',input=change,role='service_role',tenant='tuibile')=>rpc('friendly_own_location_review',{p_tenant:tenant,p_actor:actor,p_session:id,p_revision:revision,p_action:action,p_change:input},role);
 const read=(id,role='service_role')=>rpc('friendly_own_location_read',{p_tenant:'tuibile',p_session:id},role);
 sql(`insert into public.sessions(id,tenant_id,name,organizer,venue,region,status,force_cancel,dates_json,private_note) values
 ('LOC-a','tuibile','A','兔彼樂','場地一','台中','報名中',false,'["2099-01-01","2099-01-03"]','PRIVATE NOTE'),
 ('LOC-b','tuibile','B','兔彼樂','場地一','台中','開放中',false,'["2099-01-03"]','PRIVATE NOTE'),
 ('LOC-c','tuibile','C','兔彼樂','場地一','台中','報名中',false,'["2099-01-03"]','PRIVATE NOTE'),
 ('LOC-other','other','Other','Other','場地一','台中','報名中',false,'["2099-01-03"]','PRIVATE NOTE');
 grant select,update on public.sessions to service_role;`);
 for(const role of [null,'anon','authenticated']){
  for(const r of [await page(null,2,role),await read('LOC-a',role),await review('LOC-a',0,'verify',change,role)])
   assert.ok([401,403,404].includes(r.status),JSON.stringify(r));
 }
 assert.equal((await page(null,101)).status,400);
 assert.equal((await page('bad cursor')).status,400);
 assert.equal((await page(null,2,'service_role','other')).status,400);
 assert.equal((await read('LOC-other')).body,null);
 assert.equal((await review('LOC-other')).body.outcome,'not_found');
 const results=await Promise.all([review('LOC-a'),review('LOC-a')]);
 assert.ok(results.every(x=>x.status===200),JSON.stringify(results));
 assert.deepEqual(results.map(x=>x.body.outcome).sort(),['saved','stale']);
 for(const id of ['LOC-b','LOC-c'])assert.deepEqual((await review(id)).body,{outcome:'saved',revision:1,enabled:true});
 const first=await page();assert.equal(first.status,200);
 assert.deepEqual(first.body.map(x=>x.session.id),['LOC-a','LOC-b']);
 assert.doesNotMatch(JSON.stringify(first.body),/PRIVATE NOTE|reviewed_by|actor_id/);
 const second=await page('LOC-b');assert.deepEqual(second.body.map(x=>x.session.id),['LOC-c']);
 assert.deepEqual((await page('LOC-c')).body,[]);
 const bounds=(from,to=from)=>({p_from:from,p_to:to});
 const dated=(from,to=from)=>page(null,2,'service_role','tuibile',bounds(from,to));
 assert.deepEqual((await dated('2099-01-01')).body.map(x=>x.session.id),['LOC-a']);
 assert.deepEqual((await dated('2099-01-02')).body,[]);
 assert.deepEqual((await dated('2099-01-03')).body.map(x=>x.session.id),['LOC-a','LOC-b']);
 assert.equal((await page(null,2,'service_role','tuibile',{p_from:'2099-01-01'})).status,400);
 assert.equal((await dated('2099-01-03','2099-01-01')).status,400);
 assert.ok([401,403,404].includes((await page(null,2,'authenticated','tuibile',bounds('2099-01-01'))).status));
 sql(`update public.sessions set dates_json='not-json' where id='LOC-b';
 update public.sessions set dates_json='[{"value":"2099-01-01"},{"key":"2099-01-03"}]' where id='LOC-c';`);
 const aliased=await dated('2099-01-01');
 assert.equal(aliased.status,200,JSON.stringify(aliased.body));
 assert.deepEqual(aliased.body.map(x=>x.session.id),['LOC-a','LOC-c']);
 assert.deepEqual(projectOwnSession({...aliased.body[1],now:new Date('2098-12-01'),range:['2099-01-01','2099-01-01']}).dates,['2099-01-01']);
 sql(`update public.sessions set dates_json='["2099-01-03"]' where id in ('LOC-b','LOC-c');`);
 assert.equal(projectOwnSession({...first.body[0],now:new Date('2098-12-01'),range:['2099-01-02','2099-01-02']}),null);
 assert.equal(projectOwnSession({...first.body[0],now:new Date('2098-12-01')}).dates.length,2);
 sql("set role service_role; update public.sessions set venue='場地二' where id='LOC-a'; update public.sessions set venue='場地一' where id='LOC-a'; reset role;");
 assert.equal((await read('LOC-a')).body.location.revision,3);
 assert.equal((await read('LOC-a')).body.location.enabled,false);
 assert.deepEqual((await page()).body.map(x=>x.session.id),['LOC-b','LOC-c']);
 assert.equal((await review('LOC-a',1)).body.outcome,'stale');
 assert.equal((await review('LOC-a',3)).body.revision,4);
 sql("begin; update public.sessions set force_cancel=true where id='LOC-a'; rollback;");
 assert.equal((await read('LOC-a')).body.location.revision,4);
 sql("update public.sessions set force_cancel=true where id='LOC-a'; update public.sessions set force_cancel=false where id='LOC-a';");
 assert.equal((await read('LOC-a')).body.location.enabled,false);
 assert.equal((await review('LOC-a',4)).body.outcome,'stale');
 assert.equal((await review('LOC-a',5)).body.revision,6);
 assert.equal((await review('LOC-b',1,'pause',{})).body.enabled,false);
 assert.deepEqual((await page()).body.map(x=>x.session.id),['LOC-a','LOC-c']);
 sql("update public.sessions set tenant_id='other' where id='LOC-c'; update public.sessions set tenant_id='tuibile' where id='LOC-c';");
 assert.deepEqual((await page()).body.map(x=>x.session.id),['LOC-a']);
 assert.equal((await read('LOC-c')).body.location.revision,3);
 assert.match(sql("select count(*) from friendly_alliance.own_session_location_log where session_id='LOC-a' and action='invalidate' and actor_id is null;"),/\b3\b/);
});
