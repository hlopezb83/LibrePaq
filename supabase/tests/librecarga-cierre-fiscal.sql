-- Ejercicio fiscal independiente de las conexiones del puente. Sólo datos sintéticos.
BEGIN;
CREATE FUNCTION pg_temp.check_close(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Cierre fiscal: %', label; END IF;
END $$;

CREATE FUNCTION pg_temp.reject_close(co text, yr integer, snap jsonb, payment numeric, expected text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM public.save_annual_tax_inputs_atomic(co, yr, snap, payment);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected OR (expected = 'PERIOD_LOCKED' AND SQLERRM LIKE 'PERIOD_LOCKED%') THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Cierre fiscal: se esperaba % en %', expected, yr;
END $$;

-- Fallar después de escribir ambos registros. Si el primer cambio no fue visible,
-- el error de la prueba no debe confundirse con el fallo deliberado.
CREATE FUNCTION pg_temp.fail_second_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.check_close(EXISTS (SELECT FROM public.annual_tax_snapshots
    WHERE company_id=NEW.company_id AND ejercicio=NEW.ejercicio AND cuca_inicial=899.55),
    'no se observó la modificación previa al fallo de P13');
  RAISE EXCEPTION 'Fallo inducido en P13' USING ERRCODE='P7281';
END $$;
CREATE TRIGGER qa_fail_p13 AFTER INSERT OR UPDATE ON public.tax_parameters
  FOR EACH ROW WHEN (NEW.periodo=13 AND NEW.pagos_provisionales_anteriores=899.55)
  EXECUTE FUNCTION pg_temp.fail_second_write();

DO $suite$
DECLARE
  owner_id uuid:=gen_random_uuid(); acct uuid:=gen_random_uuid(); aux uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid();
  ws text:='ws_'||left(owner_id::text,8); co text:='annual_'||ws; actor uuid;
  fn regprocedure:='public.save_annual_tax_inputs_atomic(text,integer,jsonb,numeric)'::regprocedure;
  snap jsonb:='{"inpc_cierre_anterior":130.125,"inpc_cierre_actual":135.321,"cuca_inicial":300,
    "aportaciones_capital":20,"reducciones_capital":10,"cufin_inicial":70,"dividendos_pagados":0,
    "ptu_pagada_anterior":100,"no_deducibles_manual":0}';
  personal jsonb:='{"deducciones_personales":132.02,"sueldos_605_inputs":{"interesesHipotecariosD05":1200,
    "interesesBancarios614":750,"isrRetenidoBancos614":125,"nivelColegiaturaD10":"PRIMARIA"}}';
  bad jsonb; prior_snap jsonb; prior_tax jsonb; period integer;
BEGIN
  PERFORM pg_temp.check_close(NOT has_function_privilege('anon',fn,'EXECUTE')
    AND NOT has_function_privilege('service_role',fn,'EXECUTE')
    AND has_function_privilege('authenticated',fn,'EXECUTE'), 'ACL de la RPC');
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[owner_id,acct,aux,tech]) id;
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(tech::text,tech||'@example.test','SUPERADMIN','ACTIVO')
    ON CONFLICT (id) DO UPDATE SET platform_role='SUPERADMIN',status='ACTIVO';
  IF NOT EXISTS(SELECT FROM public.organizations WHERE id=ws AND owner_user_id::text=owner_id::text) THEN
    RAISE EXCEPTION 'El alta de Auth no creó el despacho del propietario';
  END IF;
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal) VALUES
    (co,owner_id,ws,co,'XAXX010101012','605','64000'),
    (co||'_otra',owner_id,ws,co||'_otra','XAXX010101013','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by)
    VALUES(acct::text,ws,acct,acct||'@example.test','CONTADOR','ACTIVO',owner_id),
          (aux::text,ws,aux,aux||'@example.test','AUXILIAR','ACTIVO',owner_id);
  INSERT INTO public.company_member_access(id,company_id,member_id,user_id,role_override)
    VALUES(acct::text,co,acct::text,acct,'CONTADOR'),(aux::text,co,aux::text,aux,'AUXILIAR');
  INSERT INTO public.tax_parameters(company_id,ejercicio,periodo,coeficiente_utilidad,
    perdidas_fiscales_pendientes,saldo_favor_iva_anterior,tipo_cambio_dof_cierre,ptu_pagada_ejercicio)
    VALUES(co,2026,12,0.1584,1520.04,830.85,19.8437,175.25),(co,2026,0,0.3210,1,2,3,4),
          (co,2022,12,0.1234,1,2,'NaN',4),(co,2025,0,0.3456,5,6,7,8),(co||'_otra',2024,12,0.5544,1,2,3,4);

  EXECUTE 'SET LOCAL ROLE authenticated';
  FOREACH actor IN ARRAY ARRAY[aux,tech,NULL::uuid] LOOP
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    PERFORM pg_temp.reject_close(co,2026,snap,100,'42501');
  END LOOP;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',acct,'role','authenticated')::text,true);
  PERFORM pg_temp.reject_close(co||'_otra',2026,snap,100,'42501');
  FOREACH bad IN ARRAY ARRAY[snap-'cuca_inicial',snap||'{"inpc_cierre_actual":0}'::jsonb,
    snap||'{"cuca_inicial":"NaN"}'::jsonb,snap||'{"sueldos_605_inputs":[]}'::jsonb] LOOP
    PERFORM pg_temp.reject_close(co,2026,bad,100,'22023');
  END LOOP;
  PERFORM pg_temp.reject_close(co,2022,snap,248,'22023'); -- paridad inválida heredada de diciembre
  PERFORM pg_temp.reject_close(co,2026,snap||jsonb_build_object('company_id',co||'_otra'),100,'22023');
  PERFORM pg_temp.reject_close(co,2026,snap,2.571,'22023');
  PERFORM pg_temp.reject_close(co,2026,snap,-1,'22023');
  PERFORM pg_temp.reject_close(co,2026,snap,'NaN'::numeric,'22023');

  -- El fallo de P13 en el primer guardado no debe dejar un cierre huérfano.
  PERFORM pg_temp.reject_close(co,2026,snap||'{"cuca_inicial":899.55}'::jsonb,899.55,'P7281');
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_close(NOT EXISTS(SELECT FROM public.annual_tax_snapshots WHERE company_id IN (co,co||'_otra'))
    AND NOT EXISTS(SELECT FROM public.tax_parameters WHERE company_id IN (co,co||'_otra') AND periodo=13),
    'hubo escrituras parciales o en otra empresa');

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.save_annual_tax_inputs_atomic(co,2026,snap||personal,1275.89);
  PERFORM public.save_annual_tax_inputs_atomic(co,2025,snap,50);
  PERFORM public.save_annual_tax_inputs_atomic(co,2024,snap,15);
  PERFORM public.save_annual_tax_inputs_atomic(co,2023,snap);
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_close((SELECT to_jsonb(s) @> (snap||personal) FROM public.annual_tax_snapshots s
    WHERE company_id=co AND ejercicio=2026), 'resumen anual y régimen 605');
  PERFORM pg_temp.check_close(EXISTS(SELECT FROM public.tax_parameters WHERE company_id=co AND ejercicio=2026
    AND periodo=13 AND pagos_provisionales_anteriores=1275.89 AND override_pagos_anteriores
    AND coeficiente_utilidad=0.1584 AND perdidas_fiscales_pendientes=1520.04 AND saldo_favor_iva_anterior=830.85
    AND tipo_cambio_dof_cierre=19.8437 AND ptu_pagada_ejercicio=175.25),'P12 tiene prioridad sobre P0');
  PERFORM pg_temp.check_close(EXISTS(SELECT FROM public.tax_parameters WHERE company_id=co AND ejercicio=2025
    AND periodo=13 AND coeficiente_utilidad=0.3456 AND ptu_pagada_ejercicio=8),'herencia de P0');
  PERFORM pg_temp.check_close(EXISTS(SELECT FROM public.tax_parameters WHERE company_id=co AND ejercicio=2024
    AND periodo=13 AND coeficiente_utilidad=0 AND perdidas_fiscales_pendientes=0 AND saldo_favor_iva_anterior=0
    AND tipo_cambio_dof_cierre=0 AND ptu_pagada_ejercicio=0),'nuevos parámetros sin copiar datos ajenos');
  PERFORM pg_temp.check_close(NOT EXISTS(SELECT FROM public.tax_parameters WHERE company_id=co AND ejercicio=2023)
    AND EXISTS(SELECT FROM public.annual_tax_snapshots WHERE company_id=co AND ejercicio=2023),'pago omitido sin P13');

  -- Otro usuario ajustó P13 entre dos guardados. Conservar el renglón completo salvo el pago.
  UPDATE public.tax_parameters SET coeficiente_utilidad=0.4421, override_perdidas_fiscales=true,
    iva_retenido_enterado_mes_anterior=312.09 WHERE company_id=co AND ejercicio=2026 AND periodo=13;
  SELECT to_jsonb(t) INTO prior_tax FROM public.tax_parameters t WHERE company_id=co AND ejercicio=2026 AND periodo=13;
  SELECT to_jsonb(s) INTO prior_snap FROM public.annual_tax_snapshots s WHERE company_id=co AND ejercicio=2026;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.reject_close(co,2026,snap||'{"cuca_inicial":899.55}'::jsonb,899.55,'P7281');
  EXECUTE 'RESET ROLE';
  FOREACH period IN ARRAY ARRAY[12,13] LOOP
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,period,true)
      ON CONFLICT(company_id,ejercicio,periodo) DO UPDATE SET is_locked=true;
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM pg_temp.reject_close(co,2026,snap||'{"cuca_inicial":200}'::jsonb,42,'PERIOD_LOCKED');
    PERFORM pg_temp.reject_close(co,2026,snap||'{"cuca_inicial":200}'::jsonb,NULL,'PERIOD_LOCKED');
    EXECUTE 'RESET ROLE';
    UPDATE public.period_locks SET is_locked=false WHERE company_id=co AND ejercicio=2026 AND periodo=period;
  END LOOP;
  PERFORM pg_temp.check_close((SELECT to_jsonb(s)=prior_snap FROM public.annual_tax_snapshots s
    WHERE company_id=co AND ejercicio=2026) AND (SELECT to_jsonb(t)=prior_tax FROM public.tax_parameters t
    WHERE company_id=co AND ejercicio=2026 AND periodo=13),'el fallo cambió un registro anterior');

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.save_annual_tax_inputs_atomic(co,2026,snap||'{"cuca_inicial":222}'::jsonb,NULL);
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_close((SELECT to_jsonb(s) @> personal AND cuca_inicial=222 FROM public.annual_tax_snapshots s
    WHERE company_id=co AND ejercicio=2026) AND (SELECT to_jsonb(t)=prior_tax FROM public.tax_parameters t
    WHERE company_id=co AND ejercicio=2026 AND periodo=13),'conservar campos omitidos de cierre y P13');

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.save_annual_tax_inputs_atomic(co,2026,snap||'{"sueldos_605_inputs":null}'::jsonb,0);
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.check_close((SELECT sueldos_605_inputs IS NULL AND deducciones_personales=132.02
    FROM public.annual_tax_snapshots WHERE company_id=co AND ejercicio=2026) AND
    (SELECT to_jsonb(t)=prior_tax||'{"pagos_provisionales_anteriores":0}'::jsonb FROM public.tax_parameters t
    WHERE company_id=co AND ejercicio=2026 AND periodo=13),'pago cero sin sobrescribir otra captura');
END $suite$;
ROLLBACK;
