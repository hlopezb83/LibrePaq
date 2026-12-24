-- Sólo en el laboratorio. Los importes y documentos son inventados.
BEGIN;
DO $test$
DECLARE
 co text:='simulacion'; live jsonb; candidate jsonb; detail jsonb; rows_json jsonb; altered jsonb; who text;
BEGIN
 FOREACH who IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND
       (p.proname LIKE 'rebuild_sat_reclass_%' OR p.proname LIKE 'rebuild_mandate_%'
          OR p.proname IN ('rebuild_vat_pending_checked','rebuild_next_close_reasons_checked','rebuild_fee_sources_checked'))
       AND has_function_privilege(who,p.oid,'EXECUTE'))
     THEN RAISE EXCEPTION 'Se expuso un control interno a %',who; END IF;
 END LOOP;
 SELECT jsonb_build_object('accounts',jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'company_id',co,
   'code',n||'-01-'||suffix,'sat_group_code',n||'.01','is_affectable',true,'type','ACTIVO',
   'nature','DEUDORA','initial_balance',amt::text,'currency','MXN')),'movements','[]'::jsonb) INTO live
 FROM (VALUES(118,'001',16),(118,'008',8),(119,'001',0),(119,'008',0)) f(n,suffix,amt);
 detail:='{"treatment":"credit","doc":{"vat":"24.00","items":[{"n":1},{"n":2}]},
    "expense":"0.00","credit":"24.00","vat16":"16.00","vat8":"8.00","credit16":"16.00","credit8":"8.00"}';
 rows_json:=public.rebuild_sat_reclass_rows(co,live,detail);
 IF jsonb_array_length(rows_json) IS DISTINCT FROM 4 OR
    (SELECT sum((l->>'debit')::numeric) FROM jsonb_array_elements(rows_json) l) IS DISTINCT FROM 24 OR
    (SELECT sum((l->>'credit')::numeric) FROM jsonb_array_elements(rows_json) l) IS DISTINCT FROM 24 OR
    EXISTS(SELECT FROM jsonb_array_elements(rows_json) l
       JOIN jsonb_array_elements(live->'accounts') a ON a->'id'=l->'account'
       WHERE (l->>'nominal')::numeric<>CASE WHEN right(a->>'code',3)='008' THEN 8 ELSE 16 END
       OR ((l->>'debit')::numeric>0)<>(a->>'sat_group_code'='119.01')) THEN
    RAISE EXCEPTION 'Se alteraron tasas, sentido o importes del ajuste'; END IF;
 FOREACH altered IN ARRAY ARRAY['{"credit":"23.99"}','{"treatment":"partial"}','{"credit16":"15.99"}',
   '{"vat8":"8.01"}','{"expense":"0.01"}','{"doc":{"vat":"24.00","items":[{"other":true}]}}']::jsonb[] LOOP
   IF public.rebuild_sat_reclass_rows(co,live,detail||altered) IS NOT NULL THEN RAISE EXCEPTION 'Dictamen no compatible'; END IF;
 END LOOP;
 IF public.rebuild_sat_reclass_rows('otra',live,detail) IS NOT NULL OR
   public.rebuild_sat_reclass_rows(co,jsonb_set(live,'{accounts,0,initial_balance}','"0"'),detail) IS NOT NULL OR
   public.rebuild_sat_reclass_rows(co,jsonb_set(live,'{accounts,2,currency}','"USD"'),detail) IS NOT NULL OR
   public.rebuild_sat_reclass_options(co,2028,live)<>'[]' OR
   public.rebuild_vat_pending(co,2028,gen_random_uuid()) IS DISTINCT FROM false
   THEN RAISE EXCEPTION 'Se admitió una empresa, un saldo, un acceso o una moneda incorrectos'; END IF;
 FOREACH candidate IN ARRAY ARRAY['{"manifest":"x","orders":[],"checked":true}',
    '{"manifest":"x","orders":[{}]}','{"manifest":"x","orders":[{}],"checked":false}']::jsonb[] LOOP
   BEGIN
     PERFORM public.rebuild_mandate_capture(co,2028,candidate||jsonb_build_object('manifest',gen_random_uuid()),'{}');
     RAISE EXCEPTION 'Se aceptó captura vacía o sin confirmar';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 RAISE NOTICE 'Control interno, tasas separadas, importes, acceso, cuenta, moneda y confirmación verificados.';
END $test$;
ROLLBACK;
