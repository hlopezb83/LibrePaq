-- Únicamente para un PostgreSQL de prueba vacío y desechable. Simula los permisos externos.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-4000-8000-000000000001'::uuid$$;
create table public.companies(id text primary key,user_id text,rfc text,organization_id text);
create table public.period_locks(company_id text,ejercicio int,periodo int,is_locked boolean);
create function public.has_company_role(text,text) returns boolean language sql as $$select $1='test' and ($2='CLIENTE_LECTURA' or current_setting('test.actor')='contador' or ($2='AUXILIAR' and current_setting('test.actor')='aux'))$$;
create function public.lc_customer_actor() returns boolean language sql as $$select current_setting('test.actor')<>'soporte'$$;
insert into public.companies values ('test','owner','AAA010101AAA',null);
create table public.accounts(id text,code text,company_id text,type text,is_affectable boolean,sat_group_code text);
create table public.polizas(id text,company_id text,ejercicio int,periodo int,cfdi_uuid text);
create table public.poliza_movements(id text,poliza_id text,account_id text,cargo numeric,abono numeric,referencia text,cfdi_uuid text);
insert into public.accounts values ('a','119-01-002','test','ACTIVO',true,'119.01'),('b','216-01-002','test','PASIVO',true,'216.10');
insert into public.polizas values ('pol01','test',2024,12,'UUID-01');
insert into public.poliza_movements values ('m1','pol01','a',60,0,'F01',null),('m2','pol01','b',0,60,'F01',null);

create table public.cfdi_documents(company_id text,uuid text, direction text,emisor_rfc text);
insert into public.cfdi_documents values ('test','UUID-01','RECIBIDO','AAA010101AAA');
