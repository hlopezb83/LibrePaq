-- Sólo en el laboratorio. Tres situaciones en el padrón con los mismos movimientos.
BEGIN;
DO $test$
DECLARE
  titular uuid:=gen_random_uuid();
  lector uuid:=gen_random_uuid();
  externo uuid:=gen_random_uuid();
  actor uuid;
  empresa text;
  esperado numeric;
  documento public.polizas;
  fn regprocedure;
BEGIN
  fn:='public.poliza_en_saldos(public.polizas)'::regprocedure;
  IF NOT has_function_privilege('authenticated',fn,'EXECUTE')
    OR has_function_privilege('anon',fn,'EXECUTE')
    OR has_function_privilege('service_role',fn,'EXECUTE')
    OR has_function_privilege('authenticator',fn,'EXECUTE')
    OR has_function_privilege('authenticated','public.bank_registry_active(text)','EXECUTE')
    THEN RAISE EXCEPTION 'Acceso indebido al campo calculado o a su dependencia privada'; END IF;
  FOREACH fn IN ARRAY ARRAY['public.get_company_movement_summary_rpc(text,integer)'::regprocedure,
                            'public.get_company_monthly_trend_rpc(text,integer)'::regprocedure] LOOP
    IF has_function_privilege('anon',fn,'EXECUTE')
      OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
      OR NOT has_function_privilege('service_role',fn,'EXECUTE')
      THEN RAISE EXCEPTION 'Cambió el permiso de %',fn; END IF;
  END LOOP;

  FOREACH actor IN ARRAY ARRAY[titular,lector,externo] LOOP
    INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
    INSERT INTO public.user_profiles(id,email,platform_role,status)
      VALUES(actor,actor||'@example.test','NONE','ACTIVO')
      ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  END LOOP;
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES('s17-org','Prueba local',titular);
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('s17-lector','s17-org',lector,lector||'@example.test','CLIENTE_LECTURA',titular,'ACTIVO','ALL_COMPANIES');

  FOREACH empresa IN ARRAY ARRAY['s17-activo','s17-inactivo','s17-sin-padron'] LOOP
    INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
      VALUES(empresa,titular,'s17-org','Prueba local',
        CASE empresa WHEN 's17-activo' THEN 'AAA010101AAA' WHEN 's17-inactivo' THEN 'BBB010101BBB' ELSE 'CCC010101CCC' END,
        '601','64000');
    INSERT INTO public.company_member_access(id,company_id,member_id) VALUES(empresa||'-acceso',empresa,'s17-lector');
    INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
      VALUES(empresa||'-banco',empresa,'102-01-003','Banco','ACTIVO','DEUDORA',3,true,'102.01','MXN'),
            (empresa||'-venta',empresa,'401-01-001','Venta','INGRESOS','ACREEDORA',3,true,'401.01','MXN');
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
      SELECT empresa||folio,empresa,'DIARIO',folio,'2026-10-01',2026,10,'Prueba local',estado
      FROM (VALUES(1,'APROBADA'),(2,'BORRADOR'),(3,'REVISADA')) est(folio,estado);
    INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
      SELECT p.id||a.id,p.id,a.id,a.code,a.name,
        CASE WHEN a.type='ACTIVO' THEN p.folio*10.01 ELSE 0 END,
        CASE WHEN a.type='INGRESOS' THEN p.folio*10.01 ELSE 0 END
      FROM public.polizas p JOIN public.accounts a ON a.company_id=p.company_id
      WHERE p.company_id=empresa AND a.id IN (empresa||'-banco',empresa||'-venta');
  END LOOP;
  INSERT INTO public.bank_registry_settings(company_id,active) VALUES('s17-activo',true),('s17-inactivo',false);

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',lector,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  FOREACH empresa IN ARRAY ARRAY['s17-activo','s17-inactivo','s17-sin-padron'] LOOP
    esperado:=CASE WHEN empresa='s17-activo' THEN 10.01 ELSE 60.06 END;
    IF (SELECT sum(s.cargo) FROM public.get_company_movement_summary_rpc(empresa,2026) s) IS DISTINCT FROM esperado
      OR (SELECT sum(s.abono) FROM public.get_company_movement_summary_rpc(empresa,2026) s) IS DISTINCT FROM esperado
      OR (SELECT sum(s.abono) FROM public.get_company_monthly_trend_rpc(empresa,2026) s) IS DISTINCT FROM esperado
      OR (SELECT sum(m.cargo) FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
          WHERE p.company_id=empresa AND public.poliza_en_saldos(p)) IS DISTINCT FROM esperado
      OR EXISTS(SELECT FROM public.get_company_movement_summary_rpc(empresa,2025))
      OR EXISTS(SELECT FROM public.get_company_monthly_trend_rpc(empresa,2025))
      THEN RAISE EXCEPTION 'No coinciden resumen, tendencia y auxiliar de %',empresa; END IF;
  END LOOP;
  SELECT * INTO STRICT documento FROM public.polizas WHERE id='s17-activo2';
  documento.review_status:='APROBADA';
  IF public.poliza_en_saldos(documento) THEN RAISE EXCEPTION 'Se aceptó un estado inventado'; END IF;
  documento.id:='s17-inactivo1';
  IF public.poliza_en_saldos(documento) THEN RAISE EXCEPTION 'Se aceptó una empresa ajena'; END IF;
  SELECT * INTO STRICT documento FROM public.polizas WHERE id='s17-activo1';
  IF NOT public.poliza_en_saldos(documento) THEN RAISE EXCEPTION 'El lector perdió la póliza aprobada'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',externo,'role','authenticated')::text,true);
  IF public.poliza_en_saldos(documento) THEN RAISE EXCEPTION 'Se dio acceso a un extraño'; END IF;
  BEGIN
    PERFORM * FROM public.get_company_movement_summary_rpc('s17-activo',2026);
    RAISE EXCEPTION 'Resumen sin permiso';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNAUTHORIZED:%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM * FROM public.get_company_monthly_trend_rpc('s17-activo',2026);
    RAISE EXCEPTION 'Tendencia sin permiso';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNAUTHORIZED:%' THEN RAISE; END IF; END;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  IF (SELECT sum(cargo) FROM public.get_company_movement_summary_rpc('s17-activo',2026)) IS DISTINCT FROM 10.01
    OR (SELECT sum(abono) FROM public.get_company_monthly_trend_rpc('s17-activo',2026)) IS DISTINCT FROM 10.01
    THEN RAISE EXCEPTION 'La lectura interna incluyó borradores'; END IF;
  RESET ROLE;
END $test$;
ROLLBACK;
