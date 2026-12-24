-- Un diario obsoleto es un conflicto en la API. Mantener 40001 como
-- código de negocio y como SQLSTATE en las llamadas directas a PostgreSQL.
-- La excepción descarta la escritura antes de emitir la respuesta HTTP.
DO $patch$
DECLARE name text; fn regprocedure; src text;
 tail text:=E'\nEND $function$';
 replacement text:=$handler$
EXCEPTION WHEN serialization_failure THEN
  IF current_setting('request.method',true)='POST'
     AND nullif(current_setting('request.path',true),'') IS NOT NULL
     AND auth.role()='authenticated' THEN
    RAISE SQLSTATE 'PGRST' USING
      MESSAGE='{"code":"40001","message":"Actualiza el diario y revisa el último acuse antes de continuar.","details":null,"hint":null}',
      DETAIL='{"status":409,"headers":{}}';
  END IF;
  RAISE;
END $function$$handler$;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOREACH name IN ARRAY ARRAY['exercise_next','exercise_next_access','exercise_fees',
   'exercise_fee_issuers','exercise_fee_vat','exercise_mixed_services'] LOOP
   fn:=('public.'||name||'(text,int,text,jsonb)')::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,tail))<>2 OR right(rtrim(src,E' \n'),length(tail))<>tail
      OR src LIKE '%EXCEPTION WHEN serialization_failure%' THEN
      RAISE EXCEPTION 'Hay que revisar los conflictos del diario en %',name;
   END IF;
   EXECUTE replace(src,tail,replacement);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
