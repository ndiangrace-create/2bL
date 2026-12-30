
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
let phase='init';process.on('uncaughtException',e=>{console.log('SAFE FAIL '+phase+' code='+(e.code||'assert')+' expected='+(typeof e.expected==='boolean'||typeof e.expected==='number'?e.expected:'redacted')+' actual='+(typeof e.actual==='boolean'||typeof e.actual==='number'?e.actual:'redacted'));process.exit(1)});
const [,,fixtureDir,actualDir]=process.argv;if(!fixtureDir||!actualDir)throw Error('Provide private exact-DDL and synthetic fixture directories');
const dir=fixtureDir.replace(/\/$/,'')+'/',actual=actualDir.replace(/\/$/,'')+'/';
const read=(f)=>readFileSync(new URL(f,import.meta.url),'utf8');
const SUBMIT_SQL=read('./submit.sql'),REVIEW_SQL=read('./review.sql'),CHECKIN_SQL=read('./checkin.sql'),PAYMENT_SQL=read('./payment.sql'),ROSTER_SQL=read('./roster.sql'),GUARDS_SQL=read('./guards.sql');
const f=read('./fixture.sql');const NATIVE_TABLES=f.slice(f.indexOf('CREATE TABLE public.members'),f.indexOf('CREATE FUNCTION public.coser_priced_receive')).replace("allowed_methods jsonb);","allowed_methods jsonb,bank_name text,bank_branch text,account_name text,bank_account text);").replace("payment_snapshot_created_at timestamptz);","payment_snapshot_created_at timestamptz,checkin_status text default '未報到',checkin_at timestamptz,payment_method text,payment_last5 text,paid_at timestamptz,payment_line_card_text text,payment_report_amount numeric,payment_reported_at timestamptz);");
const db=new PGlite();
await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
await db.exec(readFileSync(dir+'five-kind-fixture.sql','utf8'));await db.exec(readFileSync(dir+'active-coser-shape.sql','utf8'));
await db.exec("ALTER TABLE public.coser_entry ADD COLUMN contest_native_reg_id text, ADD COLUMN contest_transfer_request uuid, ADD COLUMN solo_door_verified boolean DEFAULT false, ADD COLUMN door_a_verified boolean DEFAULT false, ADD COLUMN door_b_verified boolean DEFAULT false;");
await db.exec(NATIVE_TABLES);
await db.exec("ALTER TABLE public.registrations ADD COLUMN transfer_status text,ADD COLUMN refund_amount numeric,ADD COLUMN deposit_refunded text,ADD COLUMN payment_group_id text,ADD COLUMN bundle_group_id text,ADD COLUMN equipment_json jsonb;");
await db.exec("CREATE TABLE public.payments(id text PRIMARY KEY,tenant_id text,session_id text,reg_id text,registration_id text,email text,amount numeric,method text,trade_no text,status text,payment_profile_id text,payment_profile_snapshot jsonb,created_at timestamptz,paid_at timestamptz);");
for(const name of ['coser_receive','coser_team_once_submit_core','coser_wire_team_once_submit','coser_priced_receive','coser_review','coser_report_native_transfer','coser_confirm_native_transfer','coser_read_native_charge','coser_wire_staff_roster','coser_wire_read_mine'])await db.exec(readFileSync(actual+name+'.sql','utf8'));
const S='SES_46f5567c897d42a181d6',V='44444444-4444-4444-8444-444444444444',H='a'.repeat(64);
await db.query("INSERT INTO public.coser_event_config(tenant_id,session_id,accepting,start_at,end_at,contest_pricing_live,contest_solo_fee,contest_duo_fee,settings_revision) VALUES('tuibile',$1,true,now()-interval '1 day',now()+interval '1 day',true,200,400,$2)",[S,V]);
await db.query("INSERT INTO public.coser_native_settings(tenant_id,session_id,approved,public_enabled,private_until) VALUES('tuibile',$1,true,true,now()+interval '1 day')",[S]);
await db.query("INSERT INTO public.sessions VALUES('tuibile',$1,'fixture-event','P1')",[S]);
for(const [m,e] of [['MEM_one','one@example.test'],['MEM_two','two@example.test']])await db.query("INSERT INTO public.members VALUES('tuibile',$1,$2,'0900000000','Fixture')",[m,e]);
await db.query("INSERT INTO public.payment_profiles VALUES('tuibile','P1',true,true,'{\"bank\":true}','Fixture bank','Fixture branch','Fixture account','00000')");
for(const k of ['solo','duo','talent','debut','photographer'])await db.query("INSERT INTO public.coser_event_option(tenant_id,session_id,kind,accepting,capacity,rule_version,rule_text,available_dates) VALUES('tuibile',$1,$2,true,50,'rule-v1','fixture rule','[\"2027-03-13\",\"2027-03-14\"]')",[S,k]);
const legacy='88888888-8888-4888-8888-888888888888';
await db.query("INSERT INTO public.coser_receipt(tenant_id,session_id,member_id,request_id,hmac) VALUES('tuibile',$1,'MEM_one',$2,$3)",[S,legacy,H]);
await db.exec(SUBMIT_SQL);await db.exec(REVIEW_SQL);await db.exec(CHECKIN_SQL);await db.exec(PAYMENT_SQL);await db.exec(ROSTER_SQL);await db.exec(GUARDS_SQL);
const submit=async(member,req,entries,revision=V,hash=H)=> (await db.query('SELECT public.coser_register_native_event($1,$2,$3,$4,$5,$6,$7) r',['tuibile',S,member,req,hash,entries,revision])).rows[0].r;
async function stage(member,req,kinds){
 const entries={};
 for(const k of kinds){
  const ref=randomUUID();entries[k]={rule_version:'rule-v1',summary:'Fixture '+k,protected_ref:ref};
  if(k==='duo'){
   entries[k].duo_pair_hmac=member==='MEM_one'?'b'.repeat(64):'c'.repeat(64);
   await db.query("INSERT INTO public.coser_wire_team_once(ref,tenant_id,session_id,member_id,request_id,hash,rule_version,performance,private_profile,discard_at) VALUES($1,'tuibile',$2,$3,$4,$5,'rule-v1','{\"photoMode\":\"now\",\"externalPhotoUrl\":\"https://fixture.invalid/duo\"}','{\"synthetic\":true}',now()+interval '1 day')",[ref,S,member,req,H]);
  }else{
   await db.query("INSERT INTO public.coser_wire_staged_show(t,s,m,request_id,kind,hash,ref,solo_private_profile,payload,expires) VALUES('tuibile',$1,$2,$3,$4,$5,$6,$7,$8,now()+interval '1 day')",[S,member,req,k,H,ref,k==='solo'?{synthetic:true}:null,{externalPhotoUrl:'https://fixture.invalid/'+k,availability:['2027-03-13']}]);
  }
 }
 return entries;
}
phase='legacy-and-both';assert.equal((await submit('MEM_one',legacy,{solo:{}})).code,'legacy_receipt');
assert.equal((await submit('MEM_one',randomUUID(),{solo:{},duo:{}})).ok,false);
assert.equal(Number((await db.query('SELECT count(*) n FROM public.registrations')).rows[0].n),0);
await assert.rejects(db.query("INSERT INTO public.coser_receipt(tenant_id,session_id,member_id,request_id,hmac) VALUES('tuibile',$1,'MEM_one',$2,$3)",[S,randomUUID(),H]));
phase='solo-free';const R1=randomUUID(),E1=await stage('MEM_one',R1,['solo','talent','debut','photographer']);
assert.equal((await submit('MEM_one',R1,E1,randomUUID())).code,'price-changed');
const one=await submit('MEM_one',R1,E1);assert.equal(one.ok,true);assert.equal(one.registrations.length,4);assert.equal(one.contestTotal,200);
const dup=await submit('MEM_one',R1,E1);assert.equal(dup.replayed,true);assert.deepEqual(dup.registrations,one.registrations);
phase='opposite-active';assert.equal((await submit('MEM_one',randomUUID(),{duo:{}})).code,'contest-division-conflict');
phase='duo';const R2=randomUUID(),E2=await stage('MEM_two',R2,['duo']);const two=await submit('MEM_two',R2,E2);assert.equal(two.ok,true);assert.equal(two.contestTotal,400);
assert.equal(Number((await db.query('SELECT count(*) n FROM public.registrations')).rows[0].n),5);
phase='review';
const BANK={payment_profile_id:'P1',allowed_methods:{bank:true},bank_account:{bankName:'Fixture bank',branchName:'Fixture branch',accountName:'Fixture account',accountNumber:'00000'}};
const review=async(r,k,expected,next,snapshot=BANK)=>(await db.query('SELECT public.coser_native_review($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r',['tuibile',S,r,k,expected,next,'staff_fixture','fixture','P1',snapshot])).rows[0].r;
assert.equal((await review(one.receipt,'solo','pending','accepted',{...BANK,bank_account:{...BANK.bank_account,accountNumber:'wrong'}})).ok,false);
let notice;for(const k of Object.keys(E1)){const v=await review(one.receipt,k,'pending','accepted');assert.equal(v.ok,true);assert.ok(v.notificationId);if(k==='talent')notice=v.notificationId;}
assert.equal((await review(two.receipt,'duo','pending','accepted')).ok,true);
const accepted=(await db.query('SELECT review_status,payment_status,total_amount FROM public.registrations ORDER BY total_amount')).rows;
assert.deepEqual(accepted.map(x=>x.payment_status),['免費','免費','免費','未繳費','未繳費']);
const talentId=one.registrations.find(x=>x.kind==='talent').registrationId;
const claim=(await db.query('SELECT public.coser_native_claim_notice($1,$2,$3,$4,$5) r',['tuibile',S,notice,talentId,'staff_fixture'])).rows[0].r;assert.equal(claim.ok,true);
assert.equal((await review(one.receipt,'talent','accepted','supplement')).code,'notification-in-progress');
await db.query("UPDATE public.coser_native_review_outbox SET state='accepted',provider_id='fixture-provider',finished_at=now() WHERE id=$1",[notice]);
assert.equal((await db.query('SELECT public.coser_native_claim_notice($1,$2,$3,$4,$5) r',['tuibile',S,notice,talentId,'staff_fixture'])).rows[0].r.ok,false);
phase='guards';
const duoId=two.registrations[0].registrationId;
await assert.rejects(db.query("UPDATE public.registrations SET payment_status='已繳費',paid_amount=400 WHERE id=$1",[duoId]));
await assert.rejects(db.query("UPDATE public.coser_entry SET status='rejected' WHERE receipt_id=$1",[two.receipt]));
await assert.rejects(db.query("DELETE FROM public.registrations WHERE id=$1",[duoId]));
await assert.rejects(db.query("UPDATE public.registrations SET checkin_status='已報到',checkin_at=now() WHERE id=$1",[duoId]));
phase='payment';const payReq=randomUUID();
const report=async(member,k,r)=>(await db.query('SELECT public.coser_native_report_transfer($1,$2,$3,$4,$5,$6,$7) r',['tuibile',S,r,k,member,payReq,'12345'])).rows[0].r;
assert.equal((await report('MEM_one','duo',two.receipt)).ok,false);
assert.equal((await report('MEM_two','duo',two.receipt)).ok,true);
const replay=(await report('MEM_two','duo',two.receipt));assert.equal(replay.replayed,true);
const card=(await db.query('SELECT public.coser_native_read_charge($1,$2,$3,$4,$5) r',['tuibile',S,two.receipt,'duo','MEM_two'])).rows[0].r;
assert.match(card.paymentLineCardText,/NT\$400/);assert.doesNotMatch(card.paymentLineCardText,/攤位/);
const confirm=async()=>(await db.query('SELECT public.coser_native_confirm_transfer($1,$2,$3,$4) r',['tuibile',S,duoId,'staff_fixture'])).rows[0].r;
const paid=await confirm();assert.equal(paid.ok,true);assert.ok(paid.notificationId);assert.equal((await confirm()).replayed,true);
assert.equal(Number((await db.query("SELECT count(*) n FROM public.payments WHERE registration_id=$1",[duoId])).rows[0].n),1);
assert.equal(Number((await db.query("SELECT count(*) n FROM public.coser_native_review_outbox WHERE decision='paid'")).rows[0].n),1);
phase='attendance';
assert.equal((await db.query('SELECT public.coser_native_photographer_checkin($1,$2,$3,true) r',['tuibile',S,one.receipt])).rows[0].r.ok,true);
phase='roster';
const roster=(await db.query('SELECT public.coser_native_staff_roster($1,$2,false) r',['tuibile',S])).rows[0].r;assert.equal(roster.entries.filter(x=>x.registrationId).length,5);
const mine=(await db.query("SELECT public.coser_native_read_mine($1,$2,'MEM_one') r",['tuibile',S])).rows[0].r;assert.equal(mine.entries.filter(x=>x.registrationId).length,4);
const other=(await db.query("SELECT public.coser_native_read_mine($1,$2,'outsider') r",['tuibile',S])).rows[0].r;assert.equal(other.entries.length,0);
phase='done';await db.close();console.log('PASS actual live SQL native 200 solo+free/400 duo, both rejected, same-owner alternate rejected, legacy untouched, exact fee/profile, atomic claim, bypass guards, payment card/report/confirm replay, native roster');
