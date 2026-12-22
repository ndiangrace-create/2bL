-- INDEPENDENT P0 candidate only. Do not install in production.
-- Use the same item labels, positive-item rule and invoice deposit exclusion as
-- reviewed main's createRegistrationFinanceRecords. No payment or invoice issuance.
-- All writes occur inside the outer transaction, including capacity and both legs.
begin;
-- Fail closed against catalog drift before exposing either RPC. This is the
-- reviewed main write contract, NOT a verified production schema.
do $preflight$
declare missing text;
begin
 select string_agg(v.rel||'.'||v.col,', ' order by v.rel,v.col) into missing
 from (values
  ('registration_items','tenant_id'),('registration_items','id'),
  ('registration_items','registration_id'),('registration_items','item_type'),
  ('registration_items','item_name'),('registration_items','quantity'),
  ('registration_items','unit_price'),('registration_items','amount'),('registration_items','note'),
  ('invoices','tenant_id'),('invoices','id'),('invoices','registration_id'),
  ('invoices','invoice_type'),('invoices','invoice_title'),('invoices','tax_id'),
  ('invoices','email'),('invoices','carrier'),('invoices','amount'),
  ('invoices','status'),('invoices','created_at'),('invoices','updated_at')
 ) v(rel,col)
 where not exists(select 1 from information_schema.columns c
   where c.table_schema='public' and c.table_name=v.rel and c.column_name=v.col);
 if missing is not null then
   raise exception 'P0 finance catalog mismatch: %',missing;
 end if;
end
$preflight$;
-- Only the two public registration guards can invoke this helper via the
-- public PostgREST API. A dedicated non-exposed schema prevents direct
-- HTTP backfill of historical registrations, even with the service JWT.
create schema p0_finance_candidate_private;
revoke all on schema p0_finance_candidate_private from public,anon,authenticated;
grant usage on schema p0_finance_candidate_private to service_role;
create function p0_finance_candidate_private.p0_write_registration_finance_candidate(
  p_tenant text,p_id text,p_finance jsonb
) returns void language plpgsql security invoker set search_path=pg_catalog,public
as $finance$
declare r public.registrations%rowtype; fee numeric; equip numeric; invoice_total numeric;
begin
  if jsonb_typeof(p_finance) is distinct from 'object'
   or (p_finance-array['fee','equipment'])<>'{}'::jsonb
   or jsonb_typeof(p_finance->'fee') is distinct from 'number'
   or jsonb_typeof(p_finance->'equipment') is distinct from 'number'
  then raise exception 'invalid finance split'; end if;
  fee:=(p_finance->>'fee')::numeric; equip:=(p_finance->>'equipment')::numeric;
  select * into strict r from public.registrations where tenant_id=p_tenant and id=p_id;
  if fee<0 or equip<0 or fee>9007199254740991 or equip>9007199254740991
   or r.deposit<0 or r.addon_amount<0
   or r.total_amount is distinct from fee+equip+r.deposit+r.addon_amount
   or r.amount is distinct from r.total_amount
   or coalesce(r.invoice_status,'') not in ('','待開立')
   or exists(select 1 from public.registration_items where tenant_id=p_tenant and registration_id=p_id)
   or exists(select 1 from public.invoices where tenant_id=p_tenant and registration_id=p_id)
  then raise exception 'finance split mismatch'; end if;
  insert into public.registration_items(tenant_id,id,registration_id,item_type,item_name,quantity,unit_price,amount,note)
  select p_tenant,'ITEM_'||gen_random_uuid()::text,p_id,v.kind,v.label,1,v.amount,v.amount,v.note
  from (values
   ('stall_fee','報名費／攤位費',fee,'tax_included'),
   ('deposit','押金',r.deposit,'exclude_from_invoice'),
   ('equipment','設備費',equip,''),
   ('addon','加購項目',r.addon_amount,'tax_included')
  ) v(kind,label,amount,note) where v.amount>0;
  invoice_total:=fee+equip+r.addon_amount;
  if invoice_total>0 and coalesce(r.invoice_status,'')<>'' then
   insert into public.invoices(tenant_id,id,registration_id,invoice_type,invoice_title,tax_id,email,carrier,amount,status,created_at,updated_at)
   values(p_tenant,'INV_'||gen_random_uuid()::text,p_id,coalesce(r.invoice_type,''),coalesce(r.invoice_title,''),coalesce(r.tax_id,''),
    coalesce(nullif(r.invoice_email,''),r.email,''),coalesce(r.invoice_carrier,''),invoice_total,r.invoice_status,now(),now());
  end if;
end
$finance$;

create function public.create_registration_finance_guard_candidate(
 p_tenant_id text,p_row jsonb,p_session_snapshot jsonb,p_finance jsonb
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $guard$
declare result jsonb;
begin
 result:=public.create_registration_quote_guard_candidate(p_tenant_id,p_row,p_session_snapshot);
 if result->'ok' is distinct from 'true'::jsonb then return result; end if;
 perform p0_finance_candidate_private.p0_write_registration_finance_candidate(p_tenant_id,p_row->>'id',p_finance);
 return result||'{"financeCommitted":true}'::jsonb;
exception when others then
 return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$guard$;

create function public.create_bundle_finance_guard_candidate(
 p_tenant_id text,p_bundle_group_id text,p_rows jsonb,p_merges jsonb,
 p_session_snapshots jsonb,p_bundle_snapshot jsonb,p_finance jsonb
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $guard$
declare result jsonb; row_data jsonb;
begin
 result:=public.create_bundle_quote_guard_candidate(p_tenant_id,p_bundle_group_id,p_rows,p_merges,p_session_snapshots,p_bundle_snapshot);
 if result->'ok' is distinct from 'true'::jsonb then return result; end if;
 if jsonb_typeof(p_finance) is distinct from 'object'
  or (select count(*) from jsonb_object_keys(p_finance))<>2
 then raise exception 'invalid bundle finance split'; end if;
 for row_data in select value from jsonb_array_elements(p_rows) loop
  perform p0_finance_candidate_private.p0_write_registration_finance_candidate(p_tenant_id,row_data->>'id',p_finance->(row_data->>'id'));
 end loop;
 return result||'{"financeCommitted":true}'::jsonb;
exception when others then
 return jsonb_build_object('ok',false,'code','transaction-rejected');
end
$guard$;

revoke all on function p0_finance_candidate_private.p0_write_registration_finance_candidate(text,text,jsonb) from public,anon,authenticated;
revoke all on function public.create_registration_finance_guard_candidate(text,jsonb,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.create_bundle_finance_guard_candidate(text,text,jsonb,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function p0_finance_candidate_private.p0_write_registration_finance_candidate(text,text,jsonb) to service_role;
grant execute on function public.create_registration_finance_guard_candidate(text,jsonb,jsonb,jsonb) to service_role;
grant execute on function public.create_bundle_finance_guard_candidate(text,text,jsonb,jsonb,jsonb,jsonb,jsonb) to service_role;
commit;
