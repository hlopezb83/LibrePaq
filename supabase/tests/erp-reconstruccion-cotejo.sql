-- Cotejar en varias rondas, asignando a lo sumo el saldo de cada concepto.
BEGIN;
DO $checks$
DECLARE
 invoice jsonb:='{"id":"banco","day":"2026-10-31","uuid":"AZ","issuer":"SIM","items":[
   {"n":1,"base":"10.00","vat":"1.60"},{"n":2,"base":"7.00","vat":"0.00"}]}';
 f jsonb:='{"packet":"a","bankId":"cuenta","day":"2026-10-01","line":"1","valid":true,
   "document":"d1","amountMxn":"5.00","vatMxn":"0.80"}';
 fees jsonb; item jsonb; links jsonb; partial_plan jsonb; receipt jsonb; sample jsonb; role_name text; bad int:=0;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF has_table_privilege(role_name,'public.rebuild_fee_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_function_privilege(role_name,'public.rebuild_fee_match(jsonb,jsonb,jsonb,jsonb)','EXECUTE')
     OR has_function_privilege(role_name,'public.rebuild_fee_links(text,int,uuid,jsonb,jsonb)','EXECUTE')
     OR has_function_privilege(role_name,'public.exercise_fees(text,int,text,jsonb)','EXECUTE')<>(role_name='authenticated')
     THEN RAISE EXCEPTION 'Permisos de cotejo indebidos para %',role_name; END IF;
 END LOOP;
 BEGIN
   DELETE FROM public.rebuild_fee_events WHERE false;
   RAISE EXCEPTION 'Se puede borrar el historial.';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 fees:=jsonb_build_array(f,f||'{"packet":"b","line":"2","document":"d2"}',
   f||'{"packet":"c","line":"3","document":"d3","amountMxn":"7.00","vatMxn":"0.00"}',
   f||'{"packet":"d","line":"4","document":"d4","amountMxn":"6.00","vatMxn":"0.96"}');
 partial_plan:=public.rebuild_fee_match('{"invoice":"banco","items":[{"packet":"a","n":1}]}',jsonb_build_array(invoice),fees,'[]');
 IF partial_plan#>'{items,0,fee}' IS DISTINCT FROM f THEN RAISE EXCEPTION 'Comisión alterada'; END IF;
 links:=jsonb_build_array(jsonb_build_object('detail',partial_plan,'packet','primera','valid',true));
 item:='{"invoice":"banco","items":[{"packet":"b","n":1},{"packet":"c","n":2}]}';
 receipt:=public.rebuild_fee_match(item,jsonb_build_array(invoice),fees,links);
 IF jsonb_array_length(receipt->'items')<>2 OR receipt->'invoice'<>invoice THEN RAISE EXCEPTION 'Saldo del XML'; END IF;
 IF public.rebuild_fee_match('{"release":"primera"}','[]','[]',jsonb_set(links,'{0,valid}','false'))-'release'<>partial_plan
   THEN RAISE EXCEPTION 'La cancelación perdió el cotejo de origen'; END IF;
 FOR sample IN SELECT v FROM (VALUES
   ('{"items":[]}'::jsonb),('{"invoice":"otro"}'),('{"release":"primera"}'),
   ('{"items":[{"packet":"a","n":1}]}'),('{"items":[{"packet":"d","n":1}]}'),
   ('{"items":[{"packet":"b","n":1},{"packet":"b","n":1}]}'),
   ('{"items":[{"packet":"b","n":1,"base":4}]}'),('{"items":[{"packet":"b","n":3}]}'),
   ('{"items":[{"packet":"c","n":1}]}'),('{"items":[{"packet":"b","n":2}]}')
 ) cases(v) LOOP
   BEGIN
     PERFORM public.rebuild_fee_match(item||sample,jsonb_build_array(invoice),fees,links);
     RAISE EXCEPTION 'Desglose inválido %',sample;
   EXCEPTION WHEN invalid_parameter_value THEN bad:=bad+1; END;
 END LOOP;
 FOR sample IN SELECT v FROM (VALUES
   ('{"bankId":"otra"}'::jsonb),('{"valid":false}'),('{"line":"1"}'),('{"document":"d1"}'),
   ('{"vatMxn":"0.79"}'),('{"day":"2026-09-10"}')
 ) cases(v) LOOP
   BEGIN
     PERFORM public.rebuild_fee_match(item,jsonb_build_array(invoice),jsonb_set(fees,'{1}',(fees->1)||sample),links);
     RAISE EXCEPTION 'Origen inválido %',sample;
   EXCEPTION WHEN invalid_parameter_value THEN bad:=bad+1; END;
 END LOOP;
 BEGIN
   PERFORM public.rebuild_fee_match(item,jsonb_build_array(invoice||'{"issuer":"OTRO","uuid":"BZ"}'),fees,links);
   RAISE EXCEPTION 'Cambió el RFC para el mismo banco';
 EXCEPTION WHEN invalid_parameter_value THEN bad:=bad+1; END;
 RAISE NOTICE 'Dos comisiones en el mismo concepto, tasa cero en el segundo. % desgloses rechazados.',bad;
END $checks$;
ROLLBACK;
