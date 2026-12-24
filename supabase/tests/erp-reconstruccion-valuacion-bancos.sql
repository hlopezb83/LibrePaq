-- Ejercicio aislado. Un banco con utilidad y otro con pérdida.
BEGIN;
DO $test$
DECLARE live jsonb; basis jsonb; rates jsonb:='{"rate":"19.50","checked":true}';
  plan jsonb; journal jsonb; bad jsonb; changed jsonb; n int:=0; pack uuid:=gen_random_uuid();
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['authenticated','anon','authenticator','service_role']) r
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_next_fx_%'
     AND has_function_privilege(r,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Valuación expuesta'; END IF;
 SELECT jsonb_build_object('company','lab','year',2027,'movements','[]'::jsonb,'accounts',
   jsonb_agg(jsonb_build_object('company_id','lab','id',id,'code',code,'is_affectable',true,'initial_balance',amount,
    'type',category,'nature',nature,'sat_group_code',grp,'currency',currency) ORDER BY id))
 INTO live FROM (VALUES
  ('a','102-01-002','339','ACTIVO','DEUDORA','102.01','USD'),
  ('b','102-01-004','921','ACTIVO','DEUDORA','102.01','USD'),
  ('c','301-01-001','1260','CAPITAL','ACREEDORA','301.01','MXN'),
  ('d','305-01-001','0','CAPITAL','ACREEDORA','305.01','MXN'),
  ('e','305-02-001','0','CAPITAL','DEUDORA','305.02','MXN'),
  ('f','701-01-001','0','GASTOS','DEUDORA','701.01','MXN'),
  ('g','702-01-001','0','INGRESOS','ACREEDORA','702.01','MXN')
 ) f(id,code,amount,category,nature,grp,currency);
 basis:='[{"account":"a","code":"102-01-002","nominal":"18.00","bookMxn":"339"},
          {"account":"b","code":"102-01-004","nominal":"47.00","bookMxn":"921"}]';
 plan:=public.rebuild_next_fx_plan(live,basis,rates);
 IF (plan->>'gain')::numeric IS DISTINCT FROM 7.50
    OR (plan#>>'{bankFx,items,0,delta}')::numeric IS DISTINCT FROM 12
    OR (plan#>>'{bankFx,items,1,delta}')::numeric IS DISTINCT FROM -4.50
    OR jsonb_array_length(plan->'lines')<>3 OR jsonb_array_length(plan#>'{bankFx,lines}')<>4
    OR (plan#>>'{bankFx,lines,2,credit}')::numeric<>12 OR (plan#>>'{bankFx,lines,3,debit}')::numeric<>4.50
    THEN RAISE EXCEPTION 'No se conservaron ganancias y pérdidas brutas'; END IF;
 journal:=public.rebuild_next_fx_rows('lab',2027,pack,plan);
 IF EXISTS(SELECT FROM jsonb_array_elements(journal) m WHERE m ?| ARRAY['cargo_me','abono_me','moneda','tipo_cambio']
    OR m->>'poliza_id' IS DISTINCT FROM 'next:'||pack||':fx'
    OR m->'polizas' IS DISTINCT FROM '{"company_id":"lab","ejercicio":2027,"periodo":13,"origin":"VALUACION_BANCARIA"}')
    OR (SELECT count(DISTINCT m->>'source') FROM jsonb_array_elements(journal) m)<>4
    OR (SELECT sum((m->>'cargo')::numeric-(m->>'abono')::numeric) FROM jsonb_array_elements(journal) m)<>0
    THEN RAISE EXCEPTION 'Ajuste bancario inválido'; END IF;
 changed:=jsonb_set(live,'{movements}',journal);
 IF (SELECT net FROM public.rebuild_balances(changed) WHERE acc->>'id'='a')<>351
   OR (SELECT net FROM public.rebuild_balances(changed) WHERE acc->>'id'='b')<>916.50
   OR public.rebuild_next_fx_plan(live,'[]',NULL)<>public.rebuild_close_rows(live)
   OR public.rebuild_next_fx_plan(changed,jsonb_set(jsonb_set(basis,'{0,bookMxn}','"351"'),'{1,bookMxn}','"916.50"'),rates)
      #>'{bankFx,lines}' IS DISTINCT FROM '[]' THEN RAISE EXCEPTION 'Hubo doble valuación'; END IF;
 -- Prueba redondeo simétrico de una posición negativa y cancelación de un residual en MXN.
 plan:=public.rebuild_next_fx_plan(live,jsonb_set(jsonb_set(basis,'{0,nominal}','"-0.01"'),'{1,nominal}','"0"'),rates);
 IF (plan#>>'{bankFx,items,0,finalMxn}')::numeric IS DISTINCT FROM -0.20
    OR (plan#>>'{bankFx,items,1,delta}')::numeric IS DISTINCT FROM -921
    THEN RAISE EXCEPTION 'Redondeo o residual incorrecto'; END IF;
 FOR bad IN SELECT * FROM (VALUES (NULL::jsonb),('null'),('{}'),('{"rate":"19.5","checked":false}'),
    ('{"rate":"19.5","checked":true,"nominal":10}'),('{"rate":"1.00","checked":true}'),
    ('{"rate":"0","checked":true}'),('{"rate":19.50,"checked":true}'),('{"rate":"20.000000001","checked":true}')) v(i)
 LOOP
   BEGIN PERFORM public.rebuild_next_fx_plan(live,basis,bad); RAISE EXCEPTION 'Aceptó tasa sin confirmar o inválida';
   EXCEPTION WHEN invalid_parameter_value THEN n:=n+1; END;
 END LOOP;
 FOR bad IN SELECT * FROM (VALUES ('[]'::jsonb),(basis||basis),(jsonb_set(basis,'{0,bookMxn}','"340"')),
    (jsonb_set(basis,'{1,code}','"102-01-003"')),(jsonb_set(basis,'{1,account}','"c"'))) v(i)
 LOOP
   BEGIN PERFORM public.rebuild_next_fx_plan(live,bad,rates); RAISE EXCEPTION 'Aceptó un saldo ajeno';
   EXCEPTION WHEN invalid_parameter_value THEN n:=n+1; END;
 END LOOP;
 BEGIN PERFORM public.rebuild_next_fx_plan(jsonb_set(live,'{accounts,6,currency}','"USD"'),basis,rates);
   RAISE EXCEPTION 'Aceptó auxiliar de resultado ajeno';
 EXCEPTION WHEN invalid_parameter_value THEN n:=n+1; END;
 IF n<>15 THEN RAISE EXCEPTION 'Faltaron rechazos'; END IF;
 RAISE NOTICE 'Bancos USD, pérdida 4.50, utilidad 12.00, resultado 7.50, sin duplicar nominal y % rechazos.',n;
END $test$;
ROLLBACK;
