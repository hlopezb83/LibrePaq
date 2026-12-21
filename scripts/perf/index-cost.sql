-- Ejecutar sólo en la base desechable de scripts/perf con 3,000 CFDI sintéticos.
-- No copia políticas ni triggers. Las inserciones cronometradas se limitan a tablas temporales.
BEGIN;
CREATE TEMP TABLE docs_sample AS SELECT * FROM public.cfdi_documents WHERE company_id='perf_3000' ORDER BY id;
CREATE TEMP TABLE headers_sample AS SELECT * FROM public.polizas WHERE company_id='perf_3000' ORDER BY id;
CREATE TEMP TABLE timings (tabla text, ronda int, filas int, indices int, ms numeric);
DO $bench$
declare t timestamptz; n int; i int; trial int;
begin
for trial in 1..7 loop
 create temp table docs_local (like public.cfdi_documents including all);
 create temp table headers_local (like public.polizas including all);
 select count(*) into i from pg_index where indrelid='pg_temp.docs_local'::regclass;
 t:=clock_timestamp();
 insert into pg_temp.docs_local select * from pg_temp.docs_sample;
 get diagnostics n = row_count;
 insert into timings values('cfdi_documents',trial,n,i,round((extract(epoch from clock_timestamp()-t)*1000)::numeric,3));
 select count(*) into i from pg_index where indrelid='pg_temp.headers_local'::regclass;
 t:=clock_timestamp();
 insert into pg_temp.headers_local select * from pg_temp.headers_sample;
 get diagnostics n = row_count;
 insert into timings values('polizas',trial,n,i,round((extract(epoch from clock_timestamp()-t)*1000)::numeric,3));
 drop table pg_temp.docs_local,pg_temp.headers_local;
end loop;
end $bench$;
copy (select * from pg_temp.timings order by tabla,ronda) to stdout with (format csv);
ROLLBACK;
