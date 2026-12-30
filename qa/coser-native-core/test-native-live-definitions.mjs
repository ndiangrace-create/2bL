import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const [,,dirArg,actualArg]=process.argv; if(!dirArg||!actualArg)throw Error('Provide verified synthetic schema and private exact DDL dirs');
const dir=dirArg.replace(/\/$/,'')+'/',actual=actualArg.replace(/\/$/,'')+'/';
const SUBMIT_SQL=readFileSync(new URL('./submit.sql',import.meta.url),'utf8'),REVIEW_SQL=readFileSync(new URL('./review.sql',import.meta.url),'utf8'),CHECKIN_SQL=readFileSync(new URL('./checkin.sql',import.meta.url),'utf8');
const f=readFileSync(new URL('./fixture.sql',import.meta.url),'utf8');const NATIVE_TABLES=f.slice(f.indexOf('CREATE TABLE public.members'),f.indexOf('CREATE FUNCTION public.coser_priced_receive')).replace('payment_snapshot_created_at timestamptz);',"payment_snapshot_created_at timestamptz,checkin_status text default '未報到',checkin_at timestamptz);");
const db=new PGlite();
await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
await db.exec(readFileSync(dir+'five-kind-fixture.sql','utf8'));await db.exec(readFileSync(dir+'active-coser-shape.sql','utf8'));
await db.exec("ALTER TABLE public.coser_entry ADD COLUMN contest_native_reg_id text, ADD COLUMN contest_transfer_request uuid, ADD COLUMN solo_door_verified boolean DEFAULT false, ADD COLUMN door_a_verified boolean DEFAULT false, ADD COLUMN door_b_verified boolean DEFAULT false;");
await db.exec(NATIVE_TABLES);
for(const name of ['coser_receive','coser_team_once_submit_core','coser_wire_team_once_submit','coser_priced_receive','coser_review'])await db.exec(readFileSync(actual+name+'.sql','utf8'));
await db.exec(SUBMIT_SQL);await db.exec(REVIEW_SQL);await db.exec(CHECKIN_SQL);
const S='SES_46f5567c897d42a181d6',V='44444444-4444-4444-8444-444444444444',R='11111111-1111-4111-8111-111111111111',H='a'.repeat(64);
await db.query("INSERT INTO public.coser_event_config(tenant_id,session_id,accepting,start_at,end_at,contest_pricing_live,contest_solo_fee,contest_duo_fee,settings_revision) VALUES('tuibile',$1,true,now()-interval '1 day',now()+interval '1 day',true,150,300,$2)",[S,V]);
await db.query("INSERT INTO public.coser_native_settings(tenant_id,session_id,approved,public_enabled,private_until) VALUES('tuibile',$1,true,true,now()+interval '1 day')",[S]);
await db.query("INSERT INTO public.sessions VALUES('tuibile',$1,'fixture-event','P1')",[S]);
await db.query("INSERT INTO public.members VALUES('tuibile','MEM_fixture','fixture@example.test','0900000000','Fixture')");
await db.query("INSERT INTO public.payment_profiles VALUES('tuibile','P1',true,true,'{\"bank\":true}')");
const entries={};
for(const [i,k] of ['solo','duo','talent','debut','photographer'].entries()){
 const ref='55555555-5555-4555-8555-55555555555'+i;
 await db.query("INSERT INTO public.coser_event_option(tenant_id,session_id,kind,accepting,capacity,rule_version,rule_text,available_dates) VALUES('tuibile',$1,$2,true,50,'rule-v1','fixture rule','[\"2027-03-13\",\"2027-03-14\"]')",[S,k]);
 entries[k]={rule_version:'rule-v1',summary:'Fixture '+k,protected_ref:ref};
 if(k==='duo'){
  entries[k].duo_pair_hmac='b'.repeat(64);
  await db.query("INSERT INTO public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) VALUES($1,'tuibile',$2,'MEM_fixture',$3,$4,'rule-v1','{\"photoMode\":\"now\",\"externalPhotoUrl\":\"https://fixture.invalid/duo\"}','{\"synthetic\":true}',now()+interval '1 day')",[ref,S,R,H]);
 }else{
  await db.query("INSERT INTO public.coser_wire_staged_show(t,s,m,request_id,kind,hash,ref,solo_private_profile,payload,expires) VALUES('tuibile',$1,'MEM_fixture',$2,$3,$4,$5,$6,$7,now()+interval '1 day')",[S,R,k,H,ref,k==='solo'?{synthetic:true}:null,{externalPhotoUrl:'https://fixture.invalid/'+k,availability:['2027-03-13']}]);
 }
}
const submit=async(revision)=> (await db.query('SELECT public.coser_register_native_event($1,$2,$3,$4,$5,$6,$7) r',['tuibile',S,'MEM_fixture',R,H,entries,revision])).rows[0].r;
const stale=await submit('66666666-6666-4666-8666-666666666666');assert.equal(stale.code,'price-changed');
assert.equal(Number((await db.query('SELECT count(*) n FROM public.coser_receipt')).rows[0].n),0);
const saved=await submit(V);assert.equal(saved.ok,true);assert.equal(saved.registrations.length,5);assert.equal(saved.contestTotal,450);
const replay=await submit(V);assert.equal(replay.replayed,true);assert.deepEqual(replay.registrations,saved.registrations);
assert.equal(Number((await db.query('SELECT count(*) n FROM public.registrations')).rows[0].n),5);
for(const k of Object.keys(entries)){const r=(await db.query('SELECT public.coser_native_review($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r',['tuibile',S,saved.receipt,k,'pending','accepted','staff_fixture','fixture','P1',{payment_profile_id:'P1',allowed_methods:{bank:true}}])).rows[0].r;assert.equal(r.ok,true);assert.ok(r.notificationId);}
const accepted=(await db.query('SELECT review_status,payment_status,total_amount FROM public.registrations ORDER BY total_amount')).rows;
assert.deepEqual(accepted.map(x=>x.payment_status),['免收','免收','免收','未繳費','未繳費']);assert.ok(accepted.every(x=>x.review_status==='已錄取'));
const p=(await db.query('SELECT public.coser_native_photographer_checkin($1,$2,$3,true) r',['tuibile',S,saved.receipt])).rows[0].r;assert.equal(p.ok,true);
const attendance=(await db.query('SELECT checkin_status FROM public.registrations WHERE id=$1',[saved.registrations.find(x=>x.kind==='photographer').registrationId])).rows[0];assert.equal(attendance.checkin_status,'已報到');
await db.close();console.log('PASS actual live coser_receive/team_once/priced_receive/review definitions with synthetic staged five-kind receipt: native atomic mapping, price mismatch no rows, replay, all five review notices and free/paid, photographer check-in mirror');
