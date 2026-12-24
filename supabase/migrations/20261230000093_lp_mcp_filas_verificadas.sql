-- Cero movimientos significa que se verificó una lectura completa sin actividad.
DO $report$
DECLARE
  ddl text:=pg_get_functiondef('public.erp27_mcp_bank_month(text,public.lc_links,integer,integer,uuid,uuid)'::regprocedure);
  count_field text:=$old$'verifiedRows',jsonb_array_length((e).payload->'lines'),$old$;
  withdrawn_field text:=$old$'integrated',false) AS item$old$;
BEGIN
  IF cardinality(string_to_array(ddl,count_field))<>2 OR cardinality(string_to_array(ddl,withdrawn_field))<>2
    THEN RAISE EXCEPTION 'Revisa el informe de recepción antes de distinguir las filas verificadas.'; END IF;
  ddl:=replace(ddl,count_field,$new$'verifiedRows',CASE WHEN (e).payload->>'status'='verified' AND proof.valid
          THEN jsonb_array_length((e).payload->'lines') END,$new$);
  EXECUTE replace(ddl,withdrawn_field,$new$'verifiedRows',NULL,'integrated',false) AS item$new$);
END $report$;
NOTIFY pgrst,'reload schema';
