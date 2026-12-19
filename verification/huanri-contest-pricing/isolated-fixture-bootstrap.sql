-- Synthetic scaffolding for the original public repository SQL on a disposable database.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table public.sessions (tenant_id text not null,id text not null,type text,status text, primary key(tenant_id,id));
create table public.registrations (tenant_id text not null,session_id text not null);
insert into public.sessions values
 ('tuibile','SES_46f5567c897d42a181d6','體驗活動','已關閉'),
 ('tuibile','SES_bf847a1e79114d31a87d','市集場次','已開放');
