-- Solo para el contenedor local con datos sintéticos. No exporta filas.
SET search_path=public;
SELECT format('SELECT %L,count(*),md5(coalesce(string_agg(to_jsonb(t)::text, E''\n'' order by to_jsonb(t)::text collate "C"),'''')) FROM %I.%I AS t;',schemaname||'.'||tablename,schemaname,tablename)
FROM pg_tables WHERE schemaname IN ('public','auth','storage') ORDER BY schemaname,tablename
\gexec
SELECT format('SELECT %L,last_value,is_called FROM public.%I;',sequencename,sequencename)
FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename
\gexec
