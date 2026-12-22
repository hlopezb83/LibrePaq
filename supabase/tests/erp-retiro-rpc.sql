-- Solo laboratorio. Una base limpia no contiene el archivo de la réplica.
BEGIN;
SET LOCAL search_path=public;
DO $catalog$
DECLARE
  legacy oid:=to_regnamespace('erp_legacy');
  client oid:=to_regprocedure('public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)');
  item record;
  fn oid;
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
        AND proname IN ('close_year_poliza_atomic','erp_close_year'))<>2
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=client AND NOT prosecdef AND pronargdefaults=1
        AND prorettype='jsonb'::regtype AND proowner='postgres'::regrole)
    OR NOT has_function_privilege('authenticated',client,'EXECUTE')
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','service_role','authenticator']) r
        WHERE has_function_privilege(r,client,'EXECUTE')) THEN
    RAISE EXCEPTION 'Contrato anual incorrecto';
  END IF;
  IF (legacy IS NULL) IS DISTINCT FROM (to_regprocedure('public.rls_auto_enable()') IS NULL) THEN
    RAISE EXCEPTION 'Falta el archivo de compatibilidad o el control de plataforma';
  END IF;
  IF legacy IS NOT NULL AND (
    (SELECT count(*) FROM pg_proc WHERE pronamespace=legacy)<>9
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE oid=legacy AND nspowner='postgres'::regrole
      -- pg_restore puede omitir la ACL explícita cuando coincide con el valor por defecto.
      AND coalesce(nspacl,acldefault('n',nspowner))=ARRAY['postgres=UC/postgres'::aclitem])
    OR EXISTS (SELECT FROM pg_depend d JOIN pg_proc p ON d.refobjid=p.oid
      WHERE d.refclassid='pg_proc'::regclass AND p.pronamespace=legacy)
  ) THEN RAISE EXCEPTION 'Revisar dependencias o permisos del archivo'; END IF;
  FOR item IN SELECT * FROM (VALUES
    ('accept_organization_invitation(text)','0421b95d04df47730f43cf2d348c9cd1'),
    ('close_year_poliza_atomic(text, integer, jsonb, jsonb, boolean, jsonb, jsonb)','25bd8d86d6d1bcbd57d33b6cccb2851e'),
    ('import_sat_69b_batch(jsonb)','2d0192537f29f34e016d1c801e87b66d'),
    ('is_org_member(text, text)','6328e0353f1e4c8f062542df80b98364'),
    ('role_rank(text)','0155eb2af6821a7a96b4f4eef99ef3fd'),
    ('update_poliza_atomic(text, jsonb, jsonb)','ccd493edcd08e1533e56dfbf9adf4493'),
    ('upsert_demo_fiel_credentials(text, text, text, text, text, text, text, text)','f894cb22f69a141000db75a75e85b43c'),
    ('user_can_write_company(text, boolean)','c604f92518b0f2eace8bf9e3a5f41245'),
    ('user_has_company_access(text, text)','1321d533b11a8f03d7794b309b7a50a4')
  ) AS expected(signature,digest) LOOP
    IF to_regprocedure('public.'||item.signature) IS NOT NULL THEN
      RAISE EXCEPTION 'Se reactivó %',item.signature;
    END IF;
    IF legacy IS NULL THEN CONTINUE; END IF;
    fn:=to_regprocedure('erp_legacy.'||item.signature);
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=fn AND proowner='postgres'::regrole
      AND proacl=ARRAY['postgres=X/postgres'::aclitem]
      AND md5(replace(pg_get_functiondef(oid),chr(13),''))=item.digest) THEN
      RAISE EXCEPTION 'Firma, cuerpo o permisos alterados para %',item.signature;
    END IF;
  END LOOP;
END $catalog$;

-- Ambas interfaces deben compartir identidad y candados y dejar intacto el ajuste en USD.
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000044','prueba44@example.test');
INSERT INTO public.organizations(id,name,owner_user_id) VALUES ('org44','Ensayo','81000000-0000-4000-8000-000000000044');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('comp44','81000000-0000-4000-8000-000000000044','org44','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code,initial_balance)
  VALUES ('acc44-a','comp44','401-01-001','Ventas','INGRESOS','ACREEDORA',3,'401.01',15),
         ('acc44-b','comp44','305-01-001','Resultado','CAPITAL','ACREEDORA',3,'305.01',0),
         ('acc44-c','comp44','102-01-001','Bancos','ACTIVO','DEUDORA',3,'102.01',15);
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
  VALUES ('usd44','comp44','DIARIO',1,'2026-12-31',2026,13,'Ajuste por Valuación Cambiaria USD');
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,referencia)
  VALUES ('usd44a','usd44','acc44-c','102-01-001','Bancos',5,0,'CIERRE-USD-13'),
         ('usd44b','usd44','acc44-a','401-01-001','Ventas',0,5,'CIERRE-USD-13');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"81000000-0000-4000-8000-000000000044","role":"authenticated"}';
DO $compat$
DECLARE
  movements jsonb:='[{"id":"first44","account_id":"acc44-a","cargo":20,"abono":0},
                     {"id":"second44","account_id":"acc44-b","cargo":0,"abono":20}]';
  a jsonb;
  b jsonb;
  c jsonb;
BEGIN
  a:=public.close_year_poliza_atomic('comp44',2026,'{"id":"client44","tipo":"DIARIO"}',movements,false);
  IF a->>'switchedToPeriod13' IS DISTINCT FROM 'false' OR a->>'closed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'No se conservó la respuesta del cliente anterior';
  END IF;
  b:=public.erp_close_year('comp44',2026,'{}',movements,false);
  c:=public.close_year_poliza_atomic('comp44',2026,'{}',movements);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF a->>'polizaId' IS NULL OR a->>'folio' IS NULL OR a->>'polizaId' IS DISTINCT FROM b->>'polizaId'
    OR b->>'polizaId' IS DISTINCT FROM c->>'polizaId' OR a->>'folio' IS DISTINCT FROM c->>'folio'
    OR c->>'switchedToPeriod13' IS DISTINCT FROM 'true'
    OR (SELECT count(*) FROM public.polizas WHERE company_id='comp44' AND periodo=13)<>2
    OR (SELECT sum(cargo) FROM public.poliza_movements WHERE poliza_id='usd44' AND referencia='CIERRE-USD-13')
       IS DISTINCT FROM 5::numeric THEN
    RAISE EXCEPTION 'Se duplicó el cierre o cambió el ajuste USD';
  END IF;
  RESET ROLE;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES ('comp44',2026,13,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.close_year_poliza_atomic('comp44',2026,'{}',movements,true);
    RAISE EXCEPTION 'Se ignoró el candado del periodo 13';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PERIOD_LOCKED:%' THEN RAISE; END IF; END;
END $compat$;
ROLLBACK;
