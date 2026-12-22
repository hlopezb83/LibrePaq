-- Solo registros sintéticos. Fuerza también la ejecución de los disparadores diferidos.
BEGIN;
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['organization_members','organization_invitations','audit_logs','tax_parameters_history'] LOOP
    IF has_table_privilege('anon','public.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRIGGER,REFERENCES,TRUNCATE')
      OR has_table_privilege('authenticated','public.'||tbl,'INSERT,UPDATE,DELETE,TRIGGER,REFERENCES,TRUNCATE')
      OR has_table_privilege('authenticated','public.'||tbl,'SELECT') IS DISTINCT FROM
        (tbl IN ('audit_logs','tax_parameters_history')) THEN
      RAISE EXCEPTION 'Privilegios incompatibles en %',tbl;
    END IF;
  END LOOP;
END $$;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000048','cierre48@example.test');
INSERT INTO public.organizations(id,name,owner_user_id) VALUES ('org48','Ensayo','81000000-0000-4000-8000-000000000048');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('erp-contract-48','81000000-0000-4000-8000-000000000048','org48','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code,initial_balance)
 VALUES ('acc48-a','erp-contract-48','401-01-001','Ventas','INGRESOS','ACREEDORA',3,'401.01',20),
        ('acc48-b','erp-contract-48','305-01-001','Resultado','CAPITAL','ACREEDORA',3,'305.01',0),
        ('acc48-c','erp-contract-48','102-01-001','Bancos','ACTIVO','DEUDORA',3,'102.01',20);
INSERT INTO public.sat_efos_69b(rfc,nombre,situacion,fecha_publicacion)
VALUES ('ZZA010101AAA','Prueba','SENTENCIA_FAVORABLE','2026-10-18'),
       ('ZZB010101AAA','Prueba','PRESUNTO',NULL),('ZZC010101AAA','Prueba','DESVIRTUADO',NULL);
UPDATE public.sat_efos_69b SET situacion='DEFINITIVO' WHERE rfc='ZZB010101AAA';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.sat_efos_69b WHERE
        (rfc='ZZA010101AAA' AND situacion='FAVORABLE' AND status='LIMPIO' AND publicacion_dof='2026-10-18')
     OR (rfc='ZZB010101AAA' AND status='DEFINITIVO_EFOS')
     OR (rfc='ZZC010101AAA' AND status='DESVIRTUADO')) <> 3 THEN RAISE EXCEPTION 'Padrón incorrecto'; END IF;
  BEGIN
    UPDATE public.sat_efos_69b SET situacion='PRESUNTO' WHERE rfc='ZZB010101AAA';
    RAISE EXCEPTION 'Se perdió el estado concluyente';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000048","role":"authenticated"}',true);
DO $$
DECLARE
  first_result jsonb;
  second_result jsonb;
  moves jsonb := '[{"id":"move48a","accountId":"acc48-a","cargo":20,"abono":0},{"id":"move48b","accountId":"acc48-b","cargo":0,"abono":20}]';
BEGIN
  first_result:=public.erp_close_year('erp-contract-48',2026,'{}',moves,false);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  -- La aplicación envía las líneas de su mapper con nombres de columna SQL.
  moves := '[{"id":"move48c","account_id":"acc48-a","cargo":20,"abono":0},{"id":"move48d","account_id":"acc48-b","cargo":0,"abono":20}]';
  second_result:=public.erp_close_year('erp-contract-48',2026,'{}',moves,true);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  IF first_result->>'polizaId' IS DISTINCT FROM second_result->>'polizaId'
    OR first_result->>'folio' IS DISTINCT FROM second_result->>'folio' OR second_result->>'folio' IS NULL
    OR (SELECT count(*) FROM public.polizas WHERE company_id='erp-contract-48' AND periodo=13)<>1
    OR NOT EXISTS(SELECT FROM public.companies WHERE id='erp-contract-48' AND current_period=13 AND current_year=2026)
    THEN RAISE EXCEPTION 'Cierre duplicado o incompleto'; END IF;
  BEGIN
    PERFORM public.erp_close_year('erp-contract-48',2026,'{}',jsonb_set(moves,'{0,cargo}','21'),true);
    RAISE EXCEPTION 'Partida descuadrada admitida';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Partida doble%' THEN RAISE; END IF; END;
  IF (SELECT sum(cargo) FROM public.poliza_movements WHERE poliza_id=first_result->>'polizaId') IS DISTINCT FROM 20::numeric
    THEN RAISE EXCEPTION 'Se perdió la póliza original'; END IF;
END $$;
RESET ROLE;
INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES ('erp-contract-48',2026,13,true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public.erp_close_year('erp-contract-48',2026,'{}','[{"id":"move48a","accountId":"acc48-a","cargo":20,"abono":0},{"id":"move48b","accountId":"acc48-b","cargo":0,"abono":20}]',true);
    RAISE EXCEPTION 'Se admitió cierre en P13 bloqueado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PERIOD_LOCKED%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims','{"sub":"81000000-0000-4000-8000-000000000049","role":"authenticated"}',true);
  BEGIN
    PERFORM public.erp_close_year('erp-contract-48',2026,'{}','[{"id":"move48a","accountId":"acc48-a","cargo":20,"abono":0},{"id":"move48b","accountId":"acc48-b","cargo":0,"abono":20}]',true);
    RAISE EXCEPTION 'Se admitió cierre sin asignación';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
