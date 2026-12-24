-- En el ensayo de 1,003 pólizas, leer el diario completo tardó hasta
-- 2,675 ms. Dar margen para esa consulta y mantener un único plazo para
-- todas las esperas de la recepción. No cambia el timeout HTTP del puente.
DO $budget$
DECLARE
 fn regprocedure:='public.rebuild_next_document_only(text,date,date,uuid)'::regprocedure;
 src text:=replace(pg_get_functiondef(fn),chr(13),'');
 marker text:=$old$statement_timestamp()+interval '2200 milliseconds'$old$;
BEGIN
 IF cardinality(string_to_array(src,marker))<>2 OR EXISTS(
   SELECT FROM unnest(ARRAY['authenticated','anon','authenticator','service_role']) actor
   WHERE has_function_privilege(actor,fn,'EXECUTE')
 ) THEN RAISE EXCEPTION 'Revisa la recepción del diario antes de cambiar la espera.'; END IF;
 EXECUTE replace(src,marker,$new$statement_timestamp()+interval '3200 milliseconds'$new$);
END $budget$;
NOTIFY pgrst,'reload schema';
