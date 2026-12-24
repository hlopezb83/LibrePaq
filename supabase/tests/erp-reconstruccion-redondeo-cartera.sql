-- Parcialidades en USD. El saldo pendiente conserva su valor a TC de cierre.
BEGIN;
DO $test$
DECLARE a jsonb; b jsonb; bad jsonb; result jsonb; tc numeric; before_usd numeric; after_usd numeric;
        paid numeric; released numeric; residual numeric; qty int:=0;
BEGIN
 IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) p
    WHERE has_function_privilege(p,'public.rebuild_foreign_supplier_lines(jsonb)','EXECUTE')) THEN
   RAISE EXCEPTION 'La función de redondeo no se debe ejecutar desde la API'; END IF;
 a:='{"account":"proveedor","currency":"USD","before":"1.00","after":"0.67","amount":"0.33","bookRate":"19.50","bookAmount":"6.43"}';
 result:=public.rebuild_foreign_supplier_lines(jsonb_build_array(a));
 IF jsonb_array_length(result)<>2 OR result#>>'{0,currency}'<>'USD' OR (result#>>'{0,debit}')::numeric<>6.44
    OR result#>'{1,bookRounding}' IS DISTINCT FROM 'true' OR (result#>>'{1,credit}')::numeric<>0.01
    OR result#>>'{1,currency}'<>'MXN' OR result#>>'{1,account}'<>'proveedor'
    THEN RAISE EXCEPTION 'No se separó el centavo de redondeo en pesos'; END IF;
 b:=a||'{"after":"0","before":"0.33","bookAmount":"6.44"}'::jsonb;
 result:=public.rebuild_foreign_supplier_lines(jsonb_build_array(b,b));
 IF (result#>>'{0,debit}')::numeric IS DISTINCT FROM 12.87 OR (result#>>'{1,debit}')::numeric IS DISTINCT FROM 0.01
   OR (result#>>'{0,nominal}')::numeric IS DISTINCT FROM 0.66 THEN RAISE EXCEPTION 'Redondeo agrupado'; END IF;
 IF jsonb_array_length(public.rebuild_foreign_supplier_lines(jsonb_build_array(a,b)))<>1
   THEN RAISE EXCEPTION 'Ajustes compensados generaron otra partida'; END IF;
 FOR bad IN SELECT * FROM (VALUES ('[]'::jsonb),(jsonb_build_array(a||'{"bookAmount":"6.44"}'::jsonb)),
    (jsonb_build_array(a||'{"after":"0.66"}'::jsonb)), (jsonb_build_array(a||'{"currency":"MXN"}'::jsonb)),
    (jsonb_build_array(a,b||'{"bookRate":"19.51"}'::jsonb)),(jsonb_build_array(a-'account'))) q(v)
 LOOP
   BEGIN
     PERFORM public.rebuild_foreign_supplier_lines(bad);
     RAISE EXCEPTION 'Aceptó un saldo o una tasa incompatibles';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 FOREACH tc IN ARRAY ARRAY[17.12345678,18.49,19.50,20.015,21.0001] LOOP
   FOR n IN 1..200 LOOP
     before_usd:=(n+1)*0.01; paid:=n*0.01; after_usd:=before_usd-paid;
     released:=round(before_usd*tc,2)-round(after_usd*tc,2);
     result:=public.rebuild_foreign_supplier_lines(jsonb_build_array(a||jsonb_build_object(
       'bookRate',tc::text,'bookAmount',released::text,'before',before_usd::text,'after',after_usd::text,'amount',paid::text)));
     SELECT sum((l->>'debit')::numeric-(l->>'credit')::numeric) INTO residual FROM jsonb_array_elements(result) l;
     IF residual IS DISTINCT FROM released OR abs(released-round(paid*tc,2))>0.01
       OR (result#>>'{0,nominal}')::numeric IS DISTINCT FROM paid OR (result#>>'{0,rate}')::numeric IS DISTINCT FROM tc
       OR (result#>>'{0,debit}')::numeric IS DISTINCT FROM round(paid*tc,2)
       THEN RAISE EXCEPTION 'El TC o el nominal cambió durante el pago'; END IF;
     qty:=qty+1;
   END LOOP;
 END LOOP;
 RAISE NOTICE 'Parcialidades verificadas % con cinco tasas, ambos signos y compensación por auxiliar.',qty;
END $test$;
ROLLBACK;
