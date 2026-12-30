import assert from 'node:assert/strict';import fs from 'node:fs';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),T='tuibile',S='SES_46f5567c897d42a181d6',D1='2027-03-13',D2='2027-03-14';
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),q=(s,p=[])=>db.query(s,p);
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE TABLE coser_native_settings(tenant_id text,session_id text,approved boolean,private_until timestamptz,PRIMARY KEY(tenant_id,session_id));
CREATE TABLE members(tenant_id text,member_id text,name text,display_name text,phone text,email text,UNIQUE(tenant_id,member_id));
CREATE TABLE coser_receipt(tenant_id text,session_id text,id uuid,member_id text,request_id uuid,created_at timestamptz,PRIMARY KEY(tenant_id,session_id,id));
CREATE TABLE coser_entry(tenant_id text,session_id text,receipt_id uuid,member_id text,kind text,rule_version text,protected_ref uuid,status text,safe_summary text,stage_order int,checked_in_at timestamptz,contest_fee_revision text,contest_fee_twd int,contest_native_reg_id text,PRIMARY KEY(tenant_id,session_id,receipt_id,kind));
CREATE TABLE coser_wire_team_once(tenant_id text,session_id text,member_id text,request_id uuid,receipt_id uuid,ref uuid PRIMARY KEY,rule_version text,discard_at timestamptz,performance jsonb,private_profile jsonb);
CREATE TABLE coser_wire_staged_show(t text,s text,m text,request_id uuid,kind text,ref uuid PRIMARY KEY,expires timestamptz,payload jsonb,solo_private_profile jsonb);
CREATE TABLE registrations(id text PRIMARY KEY,tenant_id text,session_id text,coser_native_core_receipt_id uuid,coser_native_core_kind text);
CREATE TABLE coser_native_availability(tenant_id text,session_id text,registration_id text PRIMARY KEY,availability text[],assigned_date text);
`);
await db.exec(fs.readFileSync(new URL('./full-export-dates.sql',import.meta.url),'utf8'));
await q("INSERT INTO coser_native_settings VALUES($1,$2,true,'2099-01-01')",[T,S]);
const specs=[['solo',true,[D1],D1,200],['duo',true,[D1,D2],D2,400],['talent',true,[D1,D2],null,null],['debut',true,[D2],null,null],['photographer',true,[D1,D2],null,null],['duo',false,null,null,null],['photographer',false,[D1,D2],null,null],['photographer',false,null,null,null]];
for(let i=0;i<specs.length;i++){
 const [kind,native,dates,assigned,fee]=specs[i],receipt=id(i+1),member='QA'+i,req=id(i+101),ref=id(i+201),rid='REG-COSER-'+receipt.replace(/-/g,'')+'-'+kind;
 await q('INSERT INTO coser_receipt VALUES($1,$2,$3,$4,$5,now())',[T,S,receipt,member,req]);
 await q('INSERT INTO coser_entry VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,null,null,$10,$11,$12)',[T,S,receipt,member,kind,'qa',ref,'accepted','qa','qa-fee',fee,native?rid:null]);
 await q('INSERT INTO members VALUES($1,$2,$3,$4,$5,$6)',[T,member,'QA','QA','0900000000','qa@example.invalid']);
 if(kind!=='duo')await q('INSERT INTO coser_wire_staged_show VALUES($1,$2,$3,$4,$5,$6,$7,$8,null)',[T,S,member,req,kind,ref,i===7?'2000-01-01':'2099-01-01',JSON.stringify({availability:dates})]);
 if(native){await q('INSERT INTO registrations VALUES($1,$2,$3,$4,$5)',[rid,T,S,receipt,kind]);await q('INSERT INTO coser_native_availability VALUES($1,$2,$3,$4,$5)',[T,S,rid,dates,assigned]);}
}
const query=(kind='all',tenant=T,session=S)=>q('SELECT public.coser_full_export_snapshot($1,$2,$3,$4) result',[tenant,session,kind,'QA_OWNER']);
await db.exec('SET ROLE anon');await assert.rejects(query(),/permission denied/i);await db.exec('RESET ROLE; SET ROLE authenticated');await assert.rejects(query(),/permission denied/i);await db.exec('RESET ROLE; SET ROLE service_role');const res=(await query()).rows[0].result;await assert.rejects(query('all','other'),/invalid export scope/i);await db.exec('RESET ROLE');
assert.equal(res.total,8);for(let i=0;i<specs.length;i++){const [kind,native,dates,assigned,fee]=specs[i];const row=res.rows.find(r=>r.receipt===id(i+1));assert.equal(row.kind,kind);assert.deepEqual(row.availability,dates);assert.equal(row.assignedDate,assigned);assert.equal(row.contestFeeTwd,fee);}
assert.equal((await query('duo')).rows[0].result.total,2);
assert.equal((await q('SELECT count(*)::int n FROM coser_native_availability')).rows[0].n,5);
await db.close();console.log('PASS real PGlite owner-export SQL: five mapped canonical dates, legacy photographer retained availability only, expired/unknown blank, fees unchanged, service-only and exact scope; no writes by export');
